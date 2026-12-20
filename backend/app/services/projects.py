"""Project application service: load/save the aggregate and orchestrate domain services."""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

from app.core import db
from app.core.catalog import GOALS, SUPPLIES, TOOLS, label_info
from app.core.config import settings
from app.schemas.design import DesignCandidate, SpatialConstraint
from app.schemas.inventory import InventoryItem, Provenance
from app.schemas.project import ContextUpdate, ProjectState, now
from app.services.design.compiler import DesignContext
from app.services.design.recipes import RECIPES, pools
from app.services.inventory.service import mark_plan_changed
from app.services.recycling.policies import load_jurisdictions
from app.services.safety.rules import apply_safety


class NotFound(Exception):
    pass


class BadRequest(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def create_project() -> tuple[ProjectState, str]:
    pid, token = db.new_ids()
    ts = now()
    state = ProjectState(project_id=pid, created_at=ts, updated_at=ts)
    db.create_row(pid, token, state.model_dump_json())
    return state, token


def load(pid: str, token: str | None) -> ProjectState:
    row = db.load_row(pid, token)
    if row is None:
        raise NotFound()
    return ProjectState.model_validate_json(row.state)


def save(state: ProjectState) -> ProjectState:
    state.updated_at = now()
    db.save_row(state.project_id, state.model_dump_json())
    return state


def context(state: ProjectState) -> DesignContext:
    return DesignContext(goal=state.goal, tools=set(state.tools), supplies=set(state.supplies),
                         plan_version=state.plan_version)


def update_context(state: ProjectState, upd: ContextUpdate) -> ProjectState:
    changed_plan = False
    if upd.goal is not None:
        if upd.goal not in GOALS:
            raise BadRequest("UNKNOWN_GOAL", "Unknown design goal.")
        changed_plan |= upd.goal != state.goal
        state.goal = upd.goal
    if upd.tools is not None:
        bad = [t for t in upd.tools if t not in TOOLS]
        if bad:
            raise BadRequest("UNKNOWN_TOOL", f"Unknown tools: {bad}")
        changed_plan |= set(upd.tools) != set(state.tools)
        state.tools = sorted(set(upd.tools))
    if upd.supplies is not None:
        allowed = set(SUPPLIES) | {"plant_cutting"}
        bad = [t for t in upd.supplies if t not in allowed]
        if bad:
            raise BadRequest("UNKNOWN_SUPPLY", f"Unknown supplies: {bad}")
        changed_plan |= set(upd.supplies) != set(state.supplies)
        state.supplies = sorted(set(upd.supplies))
    if upd.jurisdiction_id is not None:
        if upd.jurisdiction_id and upd.jurisdiction_id not in load_jurisdictions():
            raise BadRequest("UNKNOWN_JURISDICTION", "No verified rules for that municipality.")
        state.jurisdiction_id = upd.jurisdiction_id or None
    if upd.surfaces is not None:
        surfaces = []
        taken = {s.surface_id for s in upd.surfaces if s.surface_id}
        n = 0
        for s in upd.surfaces:
            sid = s.surface_id
            while not sid:
                n += 1
                sid = f"surface_{n}" if f"surface_{n}" not in taken else None
            taken.add(sid)
            surfaces.append(s.model_copy(update={"surface_id": sid}))
        ids = [s.surface_id for s in surfaces]
        if len(ids) != len(set(ids)):
            raise BadRequest("DUPLICATE_SURFACE", "Surface ids must be unique.")
        state.surfaces = surfaces
    if upd.room_scan is not None:
        state.room_scan = upd.room_scan.model_copy(update={"created_at": upd.room_scan.created_at or now()})
    if changed_plan:
        mark_plan_changed(state)
    return state


def surface(state: ProjectState, surface_id: str | None, constraint: SpatialConstraint | None) -> SpatialConstraint:
    if constraint is not None:
        return constraint
    for s in state.surfaces:
        if s.surface_id == surface_id:
            return s
    raise BadRequest("SURFACE_NOT_FOUND", "Add the surface dimensions first.")


def get_design(state: ProjectState, did: str) -> DesignCandidate:
    d = state.designs.get(did)
    if d is None:
        raise NotFound()
    return d


def store_designs(state: ProjectState, designs: list[DesignCandidate]) -> None:
    # Keep the store bounded: drop stale, unselected designs first.
    for k in [k for k, v in state.designs.items() if v.status == "stale" and k != state.selected_design_id]:
        del state.designs[k]
        if k in state.design_order:
            state.design_order.remove(k)
    for d in designs:
        state.designs[d.design_id] = d
        if d.design_id not in state.design_order:
            state.design_order.append(d.design_id)
    while len(state.design_order) > 40:
        old = state.design_order.pop(0)
        if old != state.selected_design_id:
            state.designs.pop(old, None)


def reuse_ideas(state: ProjectState, design: DesignCandidate | None) -> dict[str, list[str]]:
    """For still-eligible leftovers, which other supported recipes could consume them."""
    from app.services.design.compiler import expand_units
    used = {r.item_id: r.allocated_quantity for r in design.allocation} if design else {}
    out: dict[str, list[str]] = {}
    units, _ = expand_units(state.inventory)
    p = pools(units)
    membership = {
        "cups": ["desk_organizer", "stationery_holder"], "jars": ["jar_storage"], "boxes": ["desk_organizer", "shelf_insert"],
        "pots": ["planter"], "trays": ["planter"], "vases": ["bottle_vases"], "hang": ["wall_garden"],
        "lanterns": ["jar_lanterns"],
    }
    for pool, members in p.items():
        for u in members:
            it = next(i for i in state.inventory if i.id == u.item_id)
            if it.quantity - used.get(it.id, 0) <= 0:
                continue
            # The desk organizer's base tray is a cardboard box: say so when the inventory has none.
            names = [RECIPES[r].name + (" (needs a cardboard box)" if r == "desk_organizer" and not p.get("boxes") else "")
                     for r in membership.get(pool, []) if not design or r != design.recipe_type]
            out.setdefault(it.id, [])
            for n in names:
                if n not in out[it.id]:
                    out[it.id].append(n)
    return {k: v for k, v in out.items() if v}


# ----------------------------------------------------------------------------- demo scenarios

@lru_cache
def demo_scenarios() -> dict[str, dict]:
    out = {}
    for f in sorted((Path(settings.demo_dir) / "scenarios").glob("*.json")):
        data = json.loads(f.read_text(encoding="utf-8"))
        out[data["scenario_id"]] = data
    return out


def load_demo(state: ProjectState, scenario_id: str) -> ProjectState:
    sc = demo_scenarios().get(scenario_id)
    if sc is None:
        raise BadRequest("UNKNOWN_SCENARIO", "Unknown demo scenario.")
    items = []
    for raw in sc["items"]:
        info = label_info(raw["label"])
        oid = f"obj_{state.next_object_seq:03d}"
        state.next_object_seq += 1
        items.append(InventoryItem(
            id=oid, label=info.label, display_name=raw.get("display_name", info.display_name), material=info.material,
            confidence=raw.get("confidence"), bbox=raw.get("bbox"), quantity=raw.get("quantity", 1),
            dimensions_cm=raw.get("dimensions_cm"), condition=raw.get("condition", "unknown"),
            condition_flags=raw.get("condition_flags", []), source="demo_fixture",
            provenance=Provenance(**raw.get("provenance", {})),
        ))
    state.inventory = apply_safety(items)
    state.uses_demo_data = True
    for k in ("goal", "tools", "supplies", "jurisdiction_id"):
        if k in sc.get("context", {}):
            setattr(state, k, sc["context"][k])
    if "surfaces" in sc.get("context", {}):
        state.surfaces = [SpatialConstraint.model_validate(s) for s in sc["context"]["surfaces"]]
    mark_plan_changed(state)
    return state
