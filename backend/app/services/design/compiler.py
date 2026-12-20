"""Circular Design Compiler: inventory + room constraints -> ranked, validated designs.

Pipeline: candidate retrieval (goal) -> inventory compatibility -> safety (eligible units only)
-> dimension validation -> tool check -> spatial fit -> scoring -> selection.
All steps are deterministic; the allocation invariant is enforced on every candidate.
"""
from __future__ import annotations

import hashlib
from collections import Counter
from dataclasses import dataclass, field

from app.core.catalog import FINISHES, SUPPLIES, TOOLS
from app.schemas.design import (
    MOUNT_SURFACES, AdditionalMaterial, AllocationRow, BuildStep, DesignCandidate, DesignSpec, DimsCM, PartSpec,
    RedesignAttempt, RedesignResult, Rejection, ScoreBreakdown, SpatialConstraint,
)
from app.schemas.inventory import InventoryItem
from app.services.design.recipes import RECIPES, Built, Infeasible, Recipe, Unit, pools
from app.services.spatial.fit import evaluate_fit

WEIGHTS = {"reuse": 0.35, "purchases": 0.20, "goal_match": 0.25, "simplicity": 0.10, "fit": 0.10}
MAX_PER_RECIPE = 2


class AllocationError(ValueError):
    pass


@dataclass
class DesignContext:
    goal: str = "surprise"
    tools: set[str] = field(default_factory=lambda: {"scissors", "ruler", "pencil"})
    supplies: set[str] = field(default_factory=set)
    plan_version: int = 1


# ----------------------------------------------------------------------------- inventory -> units

# What the user still has to confirm for an item, as (reason code, instruction), from its safety flags.
TODO_FROM_FLAG = {
    "UNKNOWN_MATERIAL": ("MATERIAL_UNCONFIRMED", "Choose what it is made of."),
    "MATERIAL_UNCONFIRMED": ("MATERIAL_UNCONFIRMED", "Confirm the material."),
    "LOW_CONFIDENCE": ("MATERIAL_UNCONFIRMED", "Confirm the detection."),
    "CONDITION_UNCONFIRMED": ("CONDITION_UNCONFIRMED", "Confirm it is clean and undamaged."),
    "NEEDS_CLEANING": ("CONDITION_UNCONFIRMED", "Clean and dry it, then set its condition to clean."),
    "DAMAGED": ("CONDITION_UNCONFIRMED", "Confirm it is still structurally usable."),
    "CAN_EDGES": ("EDGES_UNCONFIRMED", "Confirm the rims are smooth or taped."),
    "SHARP_EDGES": ("EDGES_UNCONFIRMED", "Smooth or tape the sharp edges, then untick sharp edges."),
}


def item_todo(it: InventoryItem) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    for f in it.safety_flags:
        t = TODO_FROM_FLAG.get(f.code)
        if t and t not in out:
            out.append(t)
    if it.dimensions_cm is None:
        out.append(("DIMENSIONS_MISSING", "Confirm its size."))
    return out or [("ITEM_NOT_CONFIRMED", "Confirm it in the Inspect step.")]


def expand_units(inventory: list[InventoryItem]) -> tuple[list[Unit], list[Rejection]]:
    units, notes = [], []
    for it in inventory:
        if it.reuse_status == "blocked":
            if any(f.severity == "block" for f in it.safety_flags):
                why = next(f.message for f in it.safety_flags if f.severity == "block")
                notes.append(Rejection(recipe_type="*", reason_code="UNSAFE_ITEM",
                                       message=f"{it.display_name} ({it.id}) cannot be reused safely: {why}"))
            continue
        if it.reuse_status != "eligible":
            todo = item_todo(it)
            notes.append(Rejection(recipe_type="*", reason_code=todo[0][0],
                                   message=f"{it.display_name} ({it.id}) is not confirmed yet, so it was not used. "
                                           + " ".join(m for _, m in todo)))
            continue
        if it.dimensions_cm is None:
            notes.append(Rejection(recipe_type="*", reason_code="DIMENSIONS_MISSING",
                                   message=f"{it.display_name} ({it.id}) has no confirmed size, so it was not used. "
                                           "Enter its size or accept the approximate typical size."))
            continue
        for k in range(it.quantity):
            units.append(Unit(it.id, k, it.label, it.display_name, it.material.value, it.dimensions_cm,
                              frozenset(it.condition_flags)))
    return units, notes


# ----------------------------------------------------------------------------- geometry & allocation

def half_extents(p: PartSpec) -> tuple[float, float, float]:
    """Half sizes (x, y, z) of a part, honouring 90° rotations (e.g. a bottle lying on its side)."""
    if p.geometry_type == "box":
        hx, hy, hz = p.dimensions_cm["width"] / 2, p.dimensions_cm["height"] / 2, p.dimensions_cm["depth"] / 2
    else:
        hx = hz = p.dimensions_cm["diameter"] / 2
        hy = p.dimensions_cm["height"] / 2
    rx, ry, rz = (round(a) % 180 for a in p.rotation_deg)
    if rx == 90:
        hy, hz = hz, hy
    if ry == 90:
        hx, hz = hz, hx
    if rz == 90:
        hx, hy = hy, hx
    return hx, hy, hz


def spec_bbox(parts: list[PartSpec]) -> DimsCM:
    xs, ys, zs = [], [], []
    for p in parts:
        x, y, z = p.position_cm
        hw, hh, hd = half_extents(p)
        xs += [x - hw, x + hw]
        ys += [y - hh, y + hh]
        zs += [z - hd, z + hd]
    return DimsCM(width=round(max(xs) - min(xs), 2), depth=round(max(zs) - min(zs), 2),
                  height=round(max(ys) - min(ys), 2))


def _extents(parts: list[PartSpec]) -> tuple[float, float, float, float, float]:
    xs, ys, zs = [], [], []
    for p in parts:
        x, y, z = p.position_cm
        hw, hh, hd = half_extents(p)
        xs += [x - hw, x + hw]
        ys.append(y - hh)
        zs += [z - hd, z + hd]
    return min(xs), max(xs), min(ys), min(zs), max(zs)


def recentre(parts: list[PartSpec]) -> list[PartSpec]:
    """Enforce the DesignSpec frame: footprint centred on x/z = 0 and the lowest point at y = 0."""
    x0, x1, y0, z0, z1 = _extents(parts)
    cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
    if abs(cx) < 1e-9 and abs(cz) < 1e-9 and abs(y0) < 1e-9:
        return parts
    return [p.model_copy(update={"position_cm": (round(p.position_cm[0] - cx, 3), round(p.position_cm[1] - y0, 3),
                                                 round(p.position_cm[2] - cz, 3))}) for p in parts]


def build_allocation(inventory: list[InventoryItem], built: Built) -> list[AllocationRow]:
    """Explicit allocation table. Raises AllocationError if any invariant is violated."""
    keys = [u.key for u in built.units]
    if len(keys) != len(set(keys)):
        raise AllocationError("A physical unit was assigned to two roles.")
    # A non-cardboard unit is one physical object: it may back only one part.
    part_use = Counter((p.source_object_id, p.source_unit) for p in built.parts if p.source_object_id)
    by_key = {u.key: u for u in built.units}
    for (oid, unit), n in part_use.items():
        u = by_key.get((oid, unit))  # type: ignore[arg-type]
        if u is None:
            raise AllocationError(f"Part references {oid}#{unit}, which is not allocated.")
        if n > 1 and u.material != "cardboard":
            raise AllocationError(f"{oid}#{unit} is used by {n} parts but is a single object.")
    used = Counter(u.item_id for u in built.units)
    rows = []
    for it in inventory:
        alloc = used.get(it.id, 0)
        if alloc > it.quantity:
            raise AllocationError(f"{it.id}: allocated {alloc} > available {it.quantity}.")
        parts = [p.part_id for p in built.parts if p.source_object_id == it.id]
        rows.append(AllocationRow(item_id=it.id, display_name=it.display_name, available_quantity=it.quantity,
                                  allocated_quantity=alloc, remaining_quantity=it.quantity - alloc,
                                  used_by_parts=parts))
    unknown = set(used) - {it.id for it in inventory}
    if unknown:
        raise AllocationError(f"Allocated items not in inventory: {sorted(unknown)}")
    for r in rows:
        assert r.available_quantity == r.allocated_quantity + r.remaining_quantity
    return rows


# ----------------------------------------------------------------------------- candidate assembly

def _design_id(recipe: str, params: dict, built: Built, plan_version: int) -> str:
    raw = f"{recipe}|{sorted(params.items())}|{sorted(u.key for u in built.units)}|{plan_version}"
    return "design_" + hashlib.sha1(raw.encode(), usedforsecurity=False).hexdigest()[:10]


def _assemble(recipe: Recipe, params: dict, built: Built, inventory: list[InventoryItem], ctx: DesignContext,
              eligible_units: int, fit_component: float) -> DesignCandidate:
    did = _design_id(recipe.type, params, built, ctx.plan_version)
    parts = recentre(built.parts)
    dims = spec_bbox(parts)
    spec = DesignSpec(design_id=did, recipe_type=recipe.type, dimensions_cm=dims, parts=parts)
    allocation = build_allocation(inventory, built)
    additional = [AdditionalMaterial(key=k, name=SUPPLIES.get(k, k), owned=k in ctx.supplies, reason=r)
                  for k, r in built.supplies.items()]
    additional += [AdditionalMaterial(key=k, name=r, owned=k in ctx.supplies, reason="Required to complete the build")
                   for k, r in built.extra_needed.items()]
    missing = sum(1 for a in additional if not a.owned)
    reuse = len(built.units) / max(1, eligible_units)
    s = {
        "reuse": round(min(1.0, reuse), 3),
        "purchases": round(1 - min(1.0, missing / 3), 3),
        "goal_match": recipe.goals.get(ctx.goal, 0.5),
        "simplicity": round(max(0.0, min(1.0, 1 - (len(built.steps) - 3) / 8)), 3),
        "fit": fit_component,
    }
    total = round(100 * sum(WEIGHTS[k] * v for k, v in s.items()), 1)
    return DesignCandidate(
        design_id=did, recipe_type=recipe.type, recipe_name=recipe.name, name=built.name,
        description=built.description, params=params, plan_version=ctx.plan_version, spec=spec,
        allocation=allocation, consumed_item_ids=sorted({u.item_id for u in built.units}),
        additional_materials=additional, tools_required=built.tools, safety_notes=built.safety_notes,
        steps=built.steps, expected_use=recipe.expected_use, score=ScoreBreakdown(**s, total=total),
        zero_buy=missing == 0, mount=recipe.mount, finish=str(params.get("finish", "natural")),  # type: ignore[arg-type]
    )


FINISH_ROLES = {"cup", "pot", "vase", "lantern", "hanging_pot", "jar", "module"}


def apply_finish(built: Built, finish: str) -> Built:
    """Decorate a built design: paint or twine-wrap its visible containers. Adds a supply and build steps."""
    if finish == "natural" or finish not in FINISHES:
        return built
    spec = FINISHES[finish]
    targets = [p for p in built.parts if p.role in FINISH_ROLES and p.geometry_type == "cylinder"]
    if not targets:
        return built
    parts = list(built.parts)
    steps = [s for s in built.steps]
    last = steps.pop() if steps and steps[-1].text.lower().startswith(("let the glue", "hang each", "fill with")) else None
    if spec["color"]:
        color = str(spec["color"])
        parts = [p.model_copy(update={"material": "paint", "color_hex": color}) if p in targets else p for p in parts]
        steps.append(BuildStep(n=0, text=f"Paint the outside of each container with 2 thin coats of acrylic "
                                         f"({str(spec['name']).lower().replace('painted ', '')}); let each coat dry.",
                               caution="Paint outside surfaces only, in a ventilated room."))
        note = "Painted pieces are decorative: do not use them for food or drink."
    else:  # twine wrap: a band over the lower 40% of each container (adds about 3 mm to the diameter)
        bands = []
        for p in targets:
            d, h = p.dimensions_cm["diameter"], p.dimensions_cm["height"]
            hx, hy, hz = half_extents(p)
            x, y, z = p.position_cm
            lying = round(p.rotation_deg[2]) % 180 == 90
            band_h = round(h * 0.4, 2)
            pos = (round(x - hx + band_h / 2, 3), y, z) if lying else (x, round(y - hy + band_h / 2, 3), z)
            bands.append(PartSpec(part_id="tmp", name=f"Twine wrap ({p.name})", role="twine", source_object_id=None,
                                  geometry_type="cylinder", dimensions_cm={"diameter": round(d + 0.3, 2), "height": band_h},
                                  position_cm=pos, rotation_deg=p.rotation_deg, material="twine"))
        parts += bands
        steps.append(BuildStep(n=0, text="Glue the end of the twine near the base and wrap it tightly up the lower "
                                         "40% of each container; glue the other end."))
        note = None
    if last:
        steps.append(last)
    steps = [st.model_copy(update={"n": i + 1}) for i, st in enumerate(steps)]
    pf_parts = [p.model_copy(update={"part_id": f"part_{i + 1:02d}"}) for i, p in enumerate(parts)]
    supplies = dict(built.supplies)
    supply = spec["supply"]
    if supply:
        supplies[str(supply)] = f"{spec['name']} finish"
    if supply == "twine":
        supplies.setdefault("glue", "Fixes the twine ends")
    return Built(parts=pf_parts, units=built.units, steps=steps, tools=built.tools, supplies=supplies,
                 extra_needed=built.extra_needed, safety_notes=built.safety_notes + ([note] if note else []),
                 name=f"{built.name} · {str(spec['name']).lower()}", description=built.description)


def _try(recipe: Recipe, params: dict, unit_pools: dict[str, list[Unit]], ctx: DesignContext):
    built = recipe.build(unit_pools, params)
    if params.get("finish"):
        built = apply_finish(built, str(params["finish"]))
    missing_tools = [t for t in built.tools if t not in ctx.tools]
    if missing_tools:
        raise Infeasible("MISSING_TOOL", f"Requires {', '.join(TOOLS.get(t, t) for t in missing_tools)}.")
    return built


def compile_designs(inventory: list[InventoryItem], ctx: DesignContext, constraint: SpatialConstraint | None = None,
                    max_candidates: int = 6, recipe_types: list[str] | None = None
                    ) -> tuple[list[DesignCandidate], list[Rejection]]:
    units, notes = expand_units(inventory)
    if not units:
        # Nothing is ready: say what to confirm instead of listing every recipe as "no materials".
        msg = ("No item is ready to use yet. Confirm at least one item in the Inspect step (material, clean and "
               "undamaged, size)." if inventory else "Your inventory is empty. Add or photograph an item first.")
        return [], [Rejection(recipe_type="*", reason_code="NO_USABLE_ITEMS", message=msg), *notes]
    unit_pools = pools(units)
    candidates: list[DesignCandidate] = []
    rejections: list[Rejection] = list(notes)
    for recipe in RECIPES.values():
        if recipe_types and recipe.type not in recipe_types:
            continue
        if constraint is not None and constraint.surface_type not in MOUNT_SURFACES[recipe.mount]:
            rejections.append(Rejection(recipe_type=recipe.type, reason_code="MOUNT_MISMATCH",
                                        message=f"{recipe.name}: {'hangs on a wall' if recipe.mount == 'wall' else 'stands on a surface'}, "
                                                f"so it cannot go on {constraint.name} ({constraint.surface_type})."))
            continue
        grid = recipe.param_grid(unit_pools)
        if not grid:
            rejections.append(Rejection(recipe_type=recipe.type, reason_code="NO_COMPATIBLE_MATERIALS",
                                        message=f"{recipe.name}: no eligible materials of the required type "
                                                f"(needs: {recipe.summary.lower()})"))
            continue
        reasons: Counter[tuple[str, str]] = Counter()
        found = []
        for params in grid:
            try:
                built = _try(recipe, params, unit_pools, ctx)
            except Infeasible as e:
                reasons[(e.code, e.message)] += 1
                continue
            fit_c = 0.5
            if constraint is not None:
                ev = evaluate_fit("probe", spec_bbox(built.parts), constraint, recipe.type,
                                  allow_rotation=recipe.mount != "wall")
                if not ev.fits:
                    v = ev.violations[0]
                    reasons[("SPATIAL_FIT", f"Too large for {constraint.name}: {v.dimension} needs "
                                            f"{v.required_cm} cm, {v.available_cm} cm available.")] += 1
                    continue
                fit_c = 1.0
            found.append(_assemble(recipe, params, built, inventory, ctx, len(units), fit_c))
        if not found:
            (code, msg), _ = reasons.most_common(1)[0]
            rejections.append(Rejection(recipe_type=recipe.type, reason_code=code, message=f"{recipe.name}: {msg}"))
            continue
        found.sort(key=lambda c: (-c.score.total, c.design_id))
        candidates.extend(found[:MAX_PER_RECIPE])
    candidates.sort(key=lambda c: (-c.score.total, c.design_id))
    return candidates[:max_candidates], rejections


# ----------------------------------------------------------------------------- adaptive redesign

def redesign(design: DesignCandidate, inventory: list[InventoryItem], ctx: DesignContext,
             constraint: SpatialConstraint) -> RedesignResult:
    recipe = RECIPES[design.recipe_type]
    original = evaluate_fit(design.design_id, design.spec.dimensions_cm, constraint, recipe.type,
                            recipe.preferred_surfaces, allow_rotation=recipe.mount != "wall")
    if original.fits and original.rotation_deg == 0:
        return RedesignResult(outcome="fits_as_is", message="The design already fits this surface.",
                              original_evaluation=original, design=None, evaluation=None, attempts=[])
    if original.fits:
        return RedesignResult(outcome="fits_rotated", message="The design fits when rotated 90°; no rebuild needed.",
                              original_evaluation=original, design=None, evaluation=None, attempts=[])

    units, _ = expand_units(inventory)
    unit_pools = pools(units)
    attempts: list[RedesignAttempt] = []
    order = [recipe] + sorted((r for r in RECIPES.values() if r.type != recipe.type),
                              key=lambda r: -r.goals.get(ctx.goal, 0.5))
    order = [r for r in order if constraint.surface_type in MOUNT_SURFACES[r.mount]]
    for r in order:
        feasible: list[DesignCandidate] = []
        for params in r.param_grid(unit_pools):
            try:
                built = _try(r, params, unit_pools, ctx)
            except Infeasible as e:
                attempts.append(RedesignAttempt(recipe_type=r.type, params=params, dimensions_cm=None,
                                                outcome=f"infeasible: {e.message}"))
                continue
            dims = spec_bbox(built.parts)
            ev = evaluate_fit("probe", dims, constraint, r.type, allow_rotation=r.mount != "wall")
            if not ev.fits:
                v = ev.violations[0]
                attempts.append(RedesignAttempt(recipe_type=r.type, params=params, dimensions_cm=dims,
                                                outcome=f"too large: {v.dimension} +{v.excess_cm} cm"))
                continue
            attempts.append(RedesignAttempt(recipe_type=r.type, params=params, dimensions_cm=dims, outcome="fits"))
            feasible.append(_assemble(r, params, built, inventory, ctx, len(units), 1.0))
        if feasible:
            feasible.sort(key=lambda c: (-c.score.total, c.design_id))
            best = feasible[0].model_copy(update={"origin": "redesign", "parent_design_id": design.design_id})
            ev = evaluate_fit(best.design_id, best.spec.dimensions_cm, constraint, r.type, r.preferred_surfaces,
                              allow_rotation=r.mount != "wall")
            same = r.type == recipe.type
            msg = (f"Redesigned as '{best.name}' ({best.spec.dimensions_cm.width:.1f}×"
                   f"{best.spec.dimensions_cm.depth:.1f}×{best.spec.dimensions_cm.height:.1f} cm) using only "
                   f"your materials" + ("." if same else f" - switched from {recipe.name} to {r.name}."))
            return RedesignResult(outcome="redesigned", message=msg, original_evaluation=original, design=best,
                                  evaluation=ev, attempts=_trim(attempts))
    return RedesignResult(outcome="no_feasible_design",
                          message="No design built from your current materials fits this surface. "
                                  "Try a larger surface or add materials.",
                          original_evaluation=original, design=None, evaluation=None, attempts=_trim(attempts))


def _trim(attempts: list[RedesignAttempt], limit: int = 25) -> list[RedesignAttempt]:
    fits = [a for a in attempts if a.outcome == "fits"]
    rest = [a for a in attempts if a.outcome != "fits"]
    return (rest[:limit - min(len(fits), 5)] + fits[:5])[:limit]


# ----------------------------------------------------------------------------- restyle (decorate)

class RestyleError(ValueError):
    pass


def restyle(design: DesignCandidate, inventory: list[InventoryItem], ctx: DesignContext,
            finish: str) -> DesignCandidate:
    """Rebuild the same design (same recipe, layout and units) with a different decorative finish."""
    if finish not in FINISHES:
        raise RestyleError(f"Unknown finish '{finish}'.")
    recipe = RECIPES[design.recipe_type]
    params = {**design.params, "finish": finish}
    units, _ = expand_units(inventory)
    try:
        built = _try(recipe, params, pools(units), ctx)
    except Infeasible as e:
        raise RestyleError(e.message) from None
    cand = _assemble(recipe, params, built, inventory, ctx, len(units), design.score.fit)
    return cand.model_copy(update={"origin": "restyle", "parent_design_id": design.design_id})
