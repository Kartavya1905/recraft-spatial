"""Unit tests: safety, allocation, recipes, compiler, spatial fit, redesign, recycling."""
import pytest

from app.schemas.design import SpatialConstraint
from app.schemas.inventory import Dimensions, InventoryItem
from app.services.design.compiler import (
    AllocationError, DesignContext, build_allocation, compile_designs, expand_units, redesign, spec_bbox,
)
from app.services.design.recipes import RECIPES, Built, Infeasible, pools
from app.services.evaluation.scenarios import (
    BASE, BOX, CYL, DESK, SHELF, TINY, can, evaluation_summary, item, validate_design,
)
from app.services.recycling.policies import build_waste_plan, load_jurisdictions
from app.services.safety.rules import apply_safety, assess_item
from app.services.spatial.fit import evaluate_fit


# --- safety ----------------------------------------------------------------------------------

@pytest.mark.parametrize("label", ["battery", "electronic_device", "aerosol_can", "chemical_container",
                                   "broken_glass", "medical_item", "food_waste"])
def test_hazards_always_blocked(label):
    status, flags = assess_item(item(1, label))
    assert status == "blocked"
    assert any(f.severity == "block" for f in flags)


@pytest.mark.parametrize("flag", ["mold", "chemical_residue", "pressurized", "leaking"])
def test_condition_flags_block(flag):
    assert assess_item(item(1, "cardboard_box", flags=(flag,)))[0] == "blocked"


def test_damaged_glass_blocked_and_clean_jar_eligible():
    assert assess_item(item(1, "glass_jar", cond="damaged"))[0] == "blocked"
    assert assess_item(item(1, "glass_jar"))[0] == "eligible"


def test_detected_material_needs_confirmation_even_when_clean():
    # Measured on TACO: OWLv2 labels many glass bottles "plastic bottle". Glass must never reach a cutting step
    # on the model's word alone.
    detected = item(1, "plastic_bottle", conf=0.9, confirmed=False)
    status, flags = assess_item(detected)
    assert status == "requires_confirmation"
    assert any(f.code == "MATERIAL_UNCONFIRMED" for f in flags)
    confirmed = detected.model_copy(update={"provenance": detected.provenance.model_copy(
        update={"label": "user_confirmed", "material": "user_confirmed"})})
    assert assess_item(confirmed)[0] == "eligible"


def test_uncertain_items_require_confirmation():
    assert assess_item(item(1, "plastic_bottle", cond="unknown"))[0] == "requires_confirmation"
    assert assess_item(item(1, "plastic_bottle", conf=0.1, confirmed=False))[0] == "requires_confirmation"
    assert assess_item(item(1, "other", dims=BOX(5, 5, 5)))[0] == "blocked"  # no recipe + unknown material
    assert assess_item(item(1, "metal_can", flags=()))[0] == "requires_confirmation"  # rim not confirmed
    assert assess_item(can(1))[0] == "eligible"


def test_safety_cannot_be_overridden_by_client_status():
    forged = item(1, "battery").model_copy(update={"reuse_status": "eligible"})
    assert apply_safety([forged])[0].reuse_status == "blocked"


# --- schema validation --------------------------------------------------------------------------

def test_bbox_and_dimension_validation():
    with pytest.raises(ValueError):
        InventoryItem(id="obj_001", label="x", display_name="x", material="plastic", source="user_added",
                      bbox=[0.5, 0.5, 0.2, 0.9])
    with pytest.raises(ValueError):
        Dimensions(shape="cylinder", height=10)
    with pytest.raises(ValueError):
        Dimensions(shape="box", width=500, depth=10, height=10)


# --- recipes & allocation -----------------------------------------------------------------------

def test_tray_requires_enough_cardboard():
    inv = apply_safety([can(1, 6), item(2, "cardboard_box", dims=BOX(10, 8, 5))])
    units, _ = expand_units(inv)
    with pytest.raises(Infeasible) as e:
        RECIPES["desk_organizer"].build(pools(units), {"modules": 6, "layout": "row", "cup_pool": "mixed"})
    assert e.value.code in ("CARDBOARD_AREA", "PANEL_TOO_LARGE")


def test_allocation_invariant_and_double_use_detection():
    inv = apply_safety(BASE)
    units, _ = expand_units(inv)
    built = RECIPES["desk_organizer"].build(pools(units), {"modules": 4, "layout": "row", "cup_pool": "mixed"})
    rows = build_allocation(inv, built)
    for r in rows:
        assert r.available_quantity == r.allocated_quantity + r.remaining_quantity
        assert r.remaining_quantity >= 0
    # forge a double use of the same can unit
    dup = Built(parts=built.parts, units=built.units + [built.units[1]], steps=built.steps, tools=built.tools,
                supplies=built.supplies)
    with pytest.raises(AllocationError):
        build_allocation(inv, dup)
    can_part = next(p for p in built.parts if p.role == "cup")
    twice = Built(parts=built.parts + [can_part.model_copy(update={"part_id": "part_999"})], units=built.units,
                  steps=built.steps, tools=built.tools, supplies=built.supplies)
    with pytest.raises(AllocationError):
        build_allocation(inv, twice)


def test_over_allocation_rejected():
    inv = apply_safety([can(1, 1), item(2, "cardboard_box", dims=BOX(40, 30, 20))])
    units, _ = expand_units(inv)
    with pytest.raises(Infeasible):
        RECIPES["desk_organizer"].build(pools(units), {"modules": 3, "layout": "row", "cup_pool": "mixed"})


def test_desk_organizer_dimensions_are_exact():
    inv = apply_safety(BASE)
    units, _ = expand_units(inv)
    built = RECIPES["desk_organizer"].build(pools(units), {"modules": 4, "layout": "row", "cup_pool": "mixed"})
    bb = spec_bbox(built.parts)
    # 4 cups of max diameter 7.5 + 3 gaps of 1 + 2 margins of 1 + 2 walls of 0.5 = 36.0
    assert bb.width == pytest.approx(36.0)
    assert bb.depth == pytest.approx(10.5)
    assert bb.height == pytest.approx(11.5)  # 0.5 base + 11 cm can


# --- compiler -----------------------------------------------------------------------------------

def test_compiler_never_uses_unsafe_or_unconfirmed_items():
    inv = apply_safety(BASE + [item(6, "metal_can", 3, CYL(7.5, 11))])  # rims unconfirmed
    cands, _ = compile_designs(inv, DesignContext(goal="organize_desk"))
    assert cands
    for c in cands:
        assert "obj_005" not in c.consumed_item_ids  # battery
        assert "obj_006" not in c.consumed_item_ids
        assert validate_design(c, inv, None) == []


def test_missing_supplies_are_labelled_not_zero_buy():
    inv = apply_safety([item(1, "plastic_bottle", dims=CYL(6.5, 22))])
    cands, _ = compile_designs(inv, DesignContext(goal="plant_holder", supplies=set()))
    top = next(c for c in cands if c.recipe_type == "planter")
    assert not top.zero_buy
    assert {a.key for a in top.additional_materials if not a.owned} >= {"potting_soil", "plant_cutting"}


def test_rejections_explain_missing_materials():
    inv = apply_safety([item(1, "glass_jar", dims=CYL(8, 12))])
    _, rej = compile_designs(inv, DesignContext())
    codes = {r.recipe_type: r.reason_code for r in rej}
    assert codes["desk_organizer"] == "NO_COMPATIBLE_MATERIALS"


def test_spatial_constraint_filters_candidates():
    inv = apply_safety(BASE)
    cands, _ = compile_designs(inv, DesignContext(goal="organize_desk"), SHELF)
    assert cands and all(evaluate_fit(c.design_id, c.spec.dimensions_cm, SHELF).fits for c in cands)
    none, rej = compile_designs(inv, DesignContext(), TINY)
    assert none == [] and any(r.reason_code == "SPATIAL_FIT" for r in rej)


# --- spatial ------------------------------------------------------------------------------------

def test_fit_rotation_and_violations():
    from app.schemas.design import DimsCM
    c = SpatialConstraint(name="s", surface_type="desk", available_width_cm=15, available_depth_cm=40,
                          available_height_cm=30)
    ev = evaluate_fit("d", DimsCM(width=36, depth=10.5, height=11.5), c)
    assert ev.fits and ev.rotation_deg == 90
    ev2 = evaluate_fit("d", DimsCM(width=36, depth=30, height=40), c)
    assert not ev2.fits
    dims = {v.dimension for v in ev2.violations}
    assert "height" in dims


def test_redesign_genuinely_changes_construction():
    inv = apply_safety(BASE)
    ctx = DesignContext(goal="organize_desk")
    units, _ = expand_units(inv)
    r = RECIPES["desk_organizer"]
    from app.services.design.compiler import _assemble
    built = r.build(pools(units), {"modules": 4, "layout": "row", "cup_pool": "mixed"})
    d = _assemble(r, {"modules": 4, "layout": "row", "cup_pool": "mixed"}, built, inv, ctx, len(units), 0.5)
    assert not evaluate_fit(d.design_id, d.spec.dimensions_cm, SHELF).fits
    res = redesign(d, inv, ctx, SHELF)
    assert res.outcome == "redesigned"
    new = res.design
    assert new.design_id != d.design_id and new.parent_design_id == d.design_id
    assert new.spec.dimensions_cm.width < d.spec.dimensions_cm.width  # construction changed, not scaled
    assert evaluate_fit(new.design_id, new.spec.dimensions_cm, SHELF).fits
    assert validate_design(new, inv, SHELF) == []
    assert redesign(d, inv, ctx, DESK).outcome in ("fits_as_is", "fits_rotated")
    assert redesign(d, inv, ctx, TINY).outcome == "no_feasible_design"


# --- recycling ----------------------------------------------------------------------------------

def test_policies_have_sources():
    js = load_jurisdictions()
    assert {"nyc", "jersey_city"} <= set(js)
    for j in js.values():
        for r in j.rules:
            assert r.source_url.startswith("https://www.nyc.gov/") or r.source_url.startswith("https://www.jerseycitynj.gov/")


def test_every_unit_has_an_end_state_and_missing_rules_are_unknown():
    inv = apply_safety(BASE)
    cands, _ = compile_designs(inv, DesignContext(goal="organize_desk"))
    plan = build_waste_plan(inv, "nyc", cands[0])
    assert plan.accounted_units == plan.inventory_units
    battery = next(d for d in plan.dispositions if d.item_id == "obj_005")
    assert battery.state == "special_disposal" and battery.guidance and battery.guidance.source_url
    jc = build_waste_plan(apply_safety([item(1, "battery")]), "jersey_city", None)
    assert jc.dispositions[0].state == "unknown"
    assert "Local guidance unavailable" in jc.dispositions[0].summary


def test_not_recyclable_is_not_assumed_trash():
    plan = build_waste_plan(apply_safety([item(1, "textile")]), "nyc", None)
    assert plan.dispositions[0].state == "donation_drop_off"


# --- evaluation suite ---------------------------------------------------------------------------

def test_evaluation_suite_all_green():
    s = evaluation_summary()
    d = s["design"]
    assert d["scenarios"] >= 25 and d["scenarios_passed"] == d["scenarios"]
    assert d["valid_design_rate"] == 1.0
    assert d["material_quantity_violations"] == 0 and d["safety_violations"] == 0
    assert s["redesign"]["passed"] == s["redesign"]["cases"]
    assert s["waste"]["accuracy"] == 1.0 and s["waste"]["all_accounted"]
