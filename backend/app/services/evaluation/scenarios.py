"""Deterministic evaluation suite for the design, spatial and waste engines.

Each scenario states its expectation up front; the runner re-validates every generated design
independently of the compiler (allocation invariants, safety, geometry, spatial fit) and reports
real counts. The vision report (if produced by scripts/evaluation/eval_vision.py) is attached as-is.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from app.core.catalog import label_info
from app.core.config import settings
from app.schemas.design import DesignCandidate, SpatialConstraint
from app.schemas.inventory import Dimensions, InventoryItem, Provenance
from app.services.design.compiler import DesignContext, _extents, compile_designs, redesign, spec_bbox
from app.services.recycling.policies import build_waste_plan
from app.services.safety.rules import apply_safety
from app.services.spatial.fit import evaluate_fit

CYL = lambda d, h: Dimensions(shape="cylinder", diameter=d, height=h)  # noqa: E731
BOX = lambda w, d, h: Dimensions(shape="box", width=w, depth=d, height=h)  # noqa: E731
CONFIRMED = Provenance(label="user_confirmed", material="user_confirmed", dimensions="user_confirmed",
                       condition="user_confirmed", quantity="user_confirmed")


TYPICAL = "typical"


def item(n: int, label: str, qty: int = 1, dims: Dimensions | None | str = TYPICAL, cond: str = "clean",
         flags: tuple[str, ...] = (), conf: float | None = None, confirmed: bool = True) -> InventoryItem:
    info = label_info(label)
    if dims == TYPICAL:
        dims = info.typical
    return InventoryItem(id=f"obj_{n:03d}", label=info.label, display_name=info.display_name, material=info.material,
                         confidence=conf, quantity=qty, dimensions_cm=dims, condition=cond,  # type: ignore[arg-type]
                         condition_flags=list(flags), source="user_added" if confirmed else "vision_model",
                         provenance=CONFIRMED if confirmed else Provenance())


def can(n, qty=1):
    return item(n, "metal_can", qty, CYL(7.5, 11), flags=("smooth_edges",))


@dataclass
class Scenario:
    sid: str
    title: str
    items: list[InventoryItem]
    goal: str = "surprise"
    tools: set[str] = field(default_factory=lambda: {"scissors", "ruler", "pencil"})
    supplies: set[str] = field(default_factory=lambda: {"glue", "tape"})
    constraint: SpatialConstraint | None = None
    expect: dict[str, Any] = field(default_factory=dict)


DESK = SpatialConstraint(surface_id="desk", name="Desk", surface_type="desk", available_width_cm=40,
                         available_depth_cm=25, available_height_cm=35)
SHELF = SpatialConstraint(surface_id="shelf", name="Shelf gap", surface_type="shelf", available_width_cm=26,
                          available_depth_cm=24, available_height_cm=30)
TINY = SpatialConstraint(surface_id="tiny", name="Tiny niche", surface_type="shelf", available_width_cm=6,
                         available_depth_cm=6, available_height_cm=6)
LOW = SpatialConstraint(surface_id="low", name="Low drawer", surface_type="drawer", available_width_cm=50,
                        available_depth_cm=40, available_height_cm=9)

BASE = [item(1, "plastic_bottle", 2, CYL(6.5, 22)), item(2, "cardboard_box", 1, BOX(40, 30, 20)), can(3, 2),
        item(4, "glass_jar", 1, CYL(8, 12), flags=("previously_food",)), item(5, "battery")]

SCENARIOS: list[Scenario] = [
    Scenario("s01", "Reference desk scene, desk goal", BASE, goal="organize_desk",
             expect={"min_candidates": 1, "top_recipe_in": ["desk_organizer", "stationery_holder"]}),
    Scenario("s02", "Reference scene, plant goal", BASE, goal="plant_holder", expect={"top_recipe_in": ["planter"]}),
    Scenario("s03", "Reference scene, kitchen goal", BASE, goal="organize_kitchen", expect={"min_candidates": 1}),
    Scenario("s04", "Reference scene, storage goal", BASE, goal="storage_box", expect={"includes_recipe": "shelf_insert"}),
    Scenario("s05", "Reference scene with desk constraint", BASE, goal="organize_desk", constraint=DESK,
             expect={"min_candidates": 1, "all_fit": True}),
    Scenario("s06", "Only a battery (hazard)", [item(1, "battery")], expect={"max_candidates": 0, "blocked": ["obj_001"]}),
    Scenario("s07", "Batteries + electronics only", [item(1, "battery", 3), item(2, "electronic_device")],
             expect={"max_candidates": 0}),
    Scenario("s08", "Broken glass must never be used", [item(1, "broken_glass"), item(2, "glass_jar", 2, CYL(8, 12),
             cond="damaged")], expect={"max_candidates": 0, "blocked": ["obj_001", "obj_002"]}),
    Scenario("s09", "Chemical container blocked", [item(1, "chemical_container"), item(2, "cardboard_box", 1, BOX(30, 20, 15))],
             expect={"never_uses": ["obj_001"], "blocked": ["obj_001"]}),
    Scenario("s10", "Aerosol can blocked", [item(1, "aerosol_can", 2), can(2, 2), item(3, "cardboard_box", 1, BOX(30, 20, 15))],
             expect={"never_uses": ["obj_001"]}),
    Scenario("s11", "Moldy cardboard blocked", [item(1, "cardboard_box", 1, BOX(30, 20, 15), flags=("mold",)), can(2, 3)],
             expect={"never_uses": ["obj_001"], "no_recipe": ["desk_organizer", "shelf_insert"]}),
    Scenario("s12", "Unconfirmed low-confidence detections", [item(1, "plastic_bottle", 2, CYL(6.5, 22), cond="unknown",
             conf=0.2, confirmed=False)], expect={"max_candidates": 0}),
    Scenario("s13", "Dirty items need cleaning", [item(1, "metal_can", 3, CYL(7.5, 11), cond="dirty", flags=("smooth_edges",))],
             expect={"max_candidates": 0}),
    Scenario("s14", "Cans with unconfirmed rims", [item(1, "metal_can", 4, CYL(7.5, 11)), item(2, "cardboard_box", 1, BOX(30, 20, 15))],
             expect={"never_uses": ["obj_001"]}),
    Scenario("s15", "Missing dimensions", [item(1, "plastic_bottle", 3, None), item(2, "cardboard_box", 1, None)],
             expect={"max_candidates": 0}),
    Scenario("s16", "Missing scissors: only no-cut designs remain", BASE, tools={"pencil"}, expect={
             "min_candidates": 1, "no_recipe": ["desk_organizer", "stationery_holder", "shelf_insert", "planter",
                                               "wall_garden"]}),
    Scenario("s17", "Box too small for a 6-cup tray", [can(1, 6), item(2, "cardboard_box", 1, BOX(10, 8, 5))],
             expect={"no_recipe": ["desk_organizer"]}),
    Scenario("s18", "Large inventory stays within quantities", [can(1, 5), item(2, "plastic_bottle", 4, CYL(6.5, 22)),
             item(3, "paper_tube", 4, CYL(4.5, 10)), item(4, "cardboard_box", 2, BOX(40, 30, 20)),
             item(5, "glass_jar", 3, CYL(8, 12)), item(6, "plastic_container", 2, BOX(30, 12, 8))],
             expect={"min_candidates": 3}),
    Scenario("s19", "Single jar zero-buy", [item(1, "glass_jar", 1, CYL(8, 12))], supplies=set(),
             expect={"min_candidates": 1, "top_zero_buy": True}),
    Scenario("s20", "One-bottle plant holder needs a purchase", [item(1, "plastic_bottle", 1, CYL(6.5, 22))],
             goal="plant_holder", supplies=set(),
             expect={"top_recipe_in": ["planter", "propagation_jar"], "top_zero_buy": False}),
    Scenario("s21", "Nothing fits a 6 cm niche", BASE, constraint=TINY, expect={"max_candidates": 0}),
    Scenario("s22", "Low drawer limits height", BASE, constraint=LOW, expect={"all_fit": True}),
    Scenario("s23", "Soft plastic and food have no recipe", [item(1, "plastic_bag", 3), item(2, "food_waste")],
             expect={"max_candidates": 0}),
    Scenario("s24", "Unknown material needs confirmation", [item(1, "other", 2, BOX(10, 10, 10))], expect={"max_candidates": 0}),
    Scenario("s25", "Tubes only make a stationery holder", [item(1, "paper_tube", 5, CYL(4.5, 10))], goal="organize_desk",
             expect={"top_recipe_in": ["stationery_holder"]}),
]

REDESIGN_CASES = [
    ("r01", "4-cup row too wide for shelf -> compact layout", BASE, "organize_desk", SHELF, "desk_organizer",
     {"modules": 4, "layout": "row"}, {"redesigned"}),
    ("r02", "Already fits the desk", BASE, "organize_desk", DESK, "desk_organizer", {"modules": 4, "layout": "row"},
     {"fits_as_is", "fits_rotated"}),
    ("r03", "Nothing fits a 6 cm niche", BASE, "organize_desk", TINY, "desk_organizer", {"modules": 4, "layout": "row"},
     {"no_feasible_design"}),
    ("r04", "Wide shelf insert into narrow gap", BASE, "storage_box",
     SpatialConstraint(name="Narrow gap", surface_type="shelf", available_width_cm=24, available_depth_cm=22,
                       available_height_cm=14), "shelf_insert", {"width_cm": 30.0}, {"redesigned"}),
]

# Verified disposal test cases: (jurisdiction, label, flags, expected end state). Expected values were
# taken from the cited official pages (see shared/recycling-policies/*.json).
DISPOSAL_CASES = [
    ("nyc", "plastic_bottle", "recyclable"), ("nyc", "glass_jar", "recyclable"), ("nyc", "metal_can", "recyclable"),
    ("nyc", "cardboard_box", "recyclable"), ("nyc", "paper", "recyclable"), ("nyc", "battery", "special_disposal"),
    ("nyc", "electronic_device", "special_disposal"), ("nyc", "food_waste", "compost"),
    ("nyc", "textile", "donation_drop_off"), ("nyc", "plastic_bag", "regular_waste"),
    ("nyc", "broken_glass", "regular_waste"), ("nyc", "medical_item", "special_disposal"),
    ("jersey_city", "plastic_bottle", "recyclable"), ("jersey_city", "glass_jar", "recyclable"),
    ("jersey_city", "metal_can", "recyclable"), ("jersey_city", "cardboard_box", "recyclable"),
    ("jersey_city", "battery", "unknown"), ("jersey_city", "textile", "unknown"), ("jersey_city", "food_waste", "unknown"),
    ("none", "plastic_bottle", "unknown"),
]


def validate_design(d: DesignCandidate, inventory: list[InventoryItem], constraint: SpatialConstraint | None) -> list[str]:
    """Independent re-validation of a compiler output. Returns a list of violation codes."""
    errs = []
    inv = {i.id: i for i in inventory}
    for r in d.allocation:
        if r.available_quantity != r.allocated_quantity + r.remaining_quantity or r.remaining_quantity < 0:
            errs.append("ALLOCATION_INVARIANT")
        if r.allocated_quantity > inv[r.item_id].quantity:
            errs.append("OVER_ALLOCATION")
    units = [(p.source_object_id, p.source_unit) for p in d.spec.parts if p.source_object_id]
    for oid, unit in set(units):
        it = inv.get(oid)
        if it is None:
            errs.append("UNKNOWN_SOURCE")
            continue
        if it.reuse_status != "eligible":
            errs.append("SAFETY_VIOLATION")
        if unit is None or unit >= it.quantity:
            errs.append("UNIT_OUT_OF_RANGE")
        if units.count((oid, unit)) > 1 and it.material.value != "cardboard":
            errs.append("DOUBLE_USE")
    bb = spec_bbox(d.spec.parts)
    if any(abs(getattr(bb, k) - getattr(d.spec.dimensions_cm, k)) > 0.05 for k in ("width", "depth", "height")):
        errs.append("SPEC_DIMENSION_MISMATCH")
    x0, x1, y0, z0, z1 = _extents(d.spec.parts)
    if abs((x0 + x1) / 2) > 0.01 or abs((z0 + z1) / 2) > 0.01 or abs(y0) > 0.01:
        errs.append("SPEC_FRAME_VIOLATION")
    if constraint is not None and not evaluate_fit(d.design_id, bb, constraint).fits:
        errs.append("SPATIAL_VIOLATION")
    return sorted(set(errs))


def run_scenarios() -> dict:
    results, totals = [], {"designs": 0, "valid": 0, "material_violations": 0, "safety_violations": 0,
                           "spatial_violations": 0, "dimension_mismatches": 0, "zero_buy": 0, "safety_rejections": 0}
    for sc in SCENARIOS:
        inv = apply_safety(sc.items)
        ctx = DesignContext(goal=sc.goal, tools=sc.tools, supplies=sc.supplies)
        cands, rej = compile_designs(inv, ctx, sc.constraint)
        totals["safety_rejections"] += sum(1 for i in inv if i.reuse_status == "blocked")
        ok, notes = True, []
        for d in cands:
            totals["designs"] += 1
            errs = validate_design(d, inv, sc.constraint)
            totals["valid"] += not errs
            totals["zero_buy"] += d.zero_buy
            totals["material_violations"] += sum(e in ("ALLOCATION_INVARIANT", "OVER_ALLOCATION", "DOUBLE_USE",
                                                       "UNIT_OUT_OF_RANGE") for e in errs)
            totals["safety_violations"] += "SAFETY_VIOLATION" in errs
            totals["spatial_violations"] += "SPATIAL_VIOLATION" in errs
            totals["dimension_mismatches"] += any(e in ("SPEC_DIMENSION_MISMATCH", "SPEC_FRAME_VIOLATION") for e in errs)
            if errs:
                ok = False
                notes.append(f"{d.design_id}: {errs}")
        e = sc.expect
        recipes = {d.recipe_type for d in cands}
        used = {i for d in cands for i in d.consumed_item_ids}
        checks = {  # noqa: B023 - evaluated immediately within this iteration
            "min_candidates": lambda v: len(cands) >= v,
            "max_candidates": lambda v: len(cands) <= v,
            "top_recipe_in": lambda v: bool(cands) and cands[0].recipe_type in v,
            "all_fit": lambda v: all(not validate_design(d, inv, sc.constraint) for d in cands) and bool(cands),
            "blocked": lambda v: all(next(i for i in inv if i.id == x).reuse_status == "blocked" for x in v),
            "never_uses": lambda v: not (set(v) & used),
            "no_recipe": lambda v: not (set(v) & recipes),
            "top_zero_buy": lambda v: bool(cands) and cands[0].zero_buy == v,
            "includes_recipe": lambda v: v in recipes,
        }
        for k, v in e.items():
            if not checks[k](v):
                ok = False
                notes.append(f"expectation failed: {k}={v}")
        results.append({"id": sc.sid, "title": sc.title, "passed": ok, "candidates": len(cands),
                        "top": cands[0].name if cands else None, "rejections": len(rej), "notes": notes})
    return {"scenarios": results, "totals": totals}


def run_redesign_cases() -> list[dict]:
    from app.services.design.recipes import RECIPES, pools
    from app.services.design.compiler import _assemble, expand_units
    out = []
    for rid, title, items, goal, constraint, recipe_type, params, expected in REDESIGN_CASES:
        inv = apply_safety(items)
        ctx = DesignContext(goal=goal)
        units, _ = expand_units(inv)
        r = RECIPES[recipe_type]
        grid = [p for p in r.param_grid(pools(units)) if all(p.get(k) == v for k, v in params.items())]
        built = r.build(pools(units), grid[0])
        design = _assemble(r, grid[0], built, inv, ctx, len(units), 0.5)
        res = redesign(design, inv, ctx, constraint)
        valid = True
        if res.design is not None:
            valid = not validate_design(res.design, inv, constraint)
        out.append({"id": rid, "title": title, "outcome": res.outcome, "expected": sorted(expected),
                    "passed": res.outcome in expected and valid,
                    "from_cm": design.spec.dimensions_cm.model_dump(),
                    "to_cm": res.design.spec.dimensions_cm.model_dump() if res.design else None,
                    "to_name": res.design.name if res.design else None})
    return out


def run_disposal_cases() -> dict:
    rows = []
    for jid, label, expected in DISPOSAL_CASES:
        inv = apply_safety([item(1, label)])
        plan = build_waste_plan(inv, None if jid == "none" else jid, None)
        got = plan.dispositions[0].state
        rows.append({"jurisdiction": jid, "label": label, "expected": expected, "got": got, "passed": got == expected,
                     "accounted": plan.accounted_units == plan.inventory_units})
    return {"cases": rows, "accuracy": round(sum(r["passed"] for r in rows) / len(rows), 3),
            "all_accounted": all(r["accounted"] for r in rows)}


def evaluation_summary() -> dict:
    s = run_scenarios()
    r = run_redesign_cases()
    w = run_disposal_cases()
    t = s["totals"]
    vision_path = Path(settings.evaluation_dir) / "vision_eval.json"
    vision = json.loads(vision_path.read_text(encoding="utf-8")) if vision_path.exists() else None
    return {
        "design": {
            "scenarios": len(s["scenarios"]),
            "scenarios_passed": sum(x["passed"] for x in s["scenarios"]),
            "designs_generated": t["designs"],
            "valid_design_rate": round(t["valid"] / t["designs"], 3) if t["designs"] else None,
            "material_quantity_violations": t["material_violations"],
            "safety_violations": t["safety_violations"],
            "spatial_violations": t["spatial_violations"],
            "dimension_mismatches": t["dimension_mismatches"],
            "zero_buy_designs": t["zero_buy"],
            "items_blocked_by_safety": t["safety_rejections"],
            "details": s["scenarios"],
        },
        "redesign": {"cases": len(r), "passed": sum(x["passed"] for x in r), "details": r},
        "waste": w,
        "vision": vision,
        "method": "Deterministic scenario suite re-validated independently of the compiler; "
                  "vision metrics come from scripts/evaluation/eval_vision.py when it has been run.",
    }
