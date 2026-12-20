"""Regression: one photographed plastic bottle must reach a real design once the user confirms it.

The bottle is injected exactly as the vision pipeline stores it (model-predicted label and material,
unknown condition, no size), then confirmed through the same inventory PATCH the Inspect step sends.
"""
from app.services import projects as svc
from app.services.design.compiler import spec_bbox
from app.services.evaluation.scenarios import item
from app.services.safety.rules import apply_safety

API = "/api/v1/projects"
TYPICAL = {"shape": "cylinder", "diameter": 6.5, "height": 22.0}
# The one-tap confirmation the Inspect step sends: material + clean/undamaged + size.
CONFIRM_ALL = {"confirm": True, "condition": "clean", "dimensions_cm": TYPICAL}


def detected_bottle(pid, h):
    """Store one bottle the way /analyze does: model-predicted, condition unknown, no size."""
    state = svc.load(pid, h["X-Project-Token"])
    state.inventory = apply_safety([item(1, "plastic_bottle", dims=None, cond="unknown", conf=0.77, confirmed=False)])
    svc.save(state)
    return state.inventory[0]


def patch(client, pid, h, fields):
    r = client.patch(f"{API}/{pid}/inventory", json={"operations": [{"op": "update", "id": "obj_001", "fields": fields}]},
                     headers=h)
    assert r.status_code == 200, r.text
    return r.json()["inventory"][0]


def generate(client, pid, h, **body):
    r = client.post(f"{API}/{pid}/designs/generate", json=body, headers=h)
    assert r.status_code == 200, r.text
    return r.json()


def test_detected_bottle_starts_locked(client, project):
    pid, h = project
    it = detected_bottle(pid, h)
    assert it.reuse_status == "requires_confirmation"
    assert {f.code for f in it.safety_flags} >= {"MATERIAL_UNCONFIRMED", "CONDITION_UNCONFIRMED"}


def test_one_confirmed_bottle_generates_feasible_designs_without_a_room(client, project):
    pid, h = project
    detected_bottle(pid, h)
    it = patch(client, pid, h, CONFIRM_ALL)
    assert it["reuse_status"] == "eligible"
    assert client.get(f"{API}/{pid}", headers=h).json()["surfaces"] == []  # no room capture needed
    g = generate(client, pid, h)
    assert len(g["candidates"]) >= 1
    kinds = {c["recipe_type"] for c in g["candidates"]}
    assert "bottle_vases" in kinds  # zero-cut option always exists for a clean whole bottle
    for c in g["candidates"]:
        row = next(a for a in c["allocation"] if a["item_id"] == "obj_001")
        assert row["allocated_quantity"] == 1 and row["remaining_quantity"] == 0
    # Stored and retrievable, so the Design step can reload them.
    stored = client.get(f"{API}/{pid}", headers=h).json()["designs"]
    assert all(c["design_id"] in stored for c in g["candidates"])


def test_partial_confirmation_cannot_bypass_safety_and_says_why(client, project):
    pid, h = project
    detected_bottle(pid, h)
    # "Confirm detection" + size, but the condition is still unchecked.
    it = patch(client, pid, h, {"confirm": True, "dimensions_cm": TYPICAL})
    assert it["reuse_status"] == "requires_confirmation"
    g = generate(client, pid, h)
    assert g["candidates"] == []
    codes = [r["reason_code"] for r in g["rejections"]]
    assert codes[0] == "NO_USABLE_ITEMS"
    note = next(r for r in g["rejections"] if "obj_001" in r["message"])
    assert note["reason_code"] == "CONDITION_UNCONFIRMED" and "clean and undamaged" in note["message"]
    # A client cannot mark it eligible itself.
    r = client.patch(f"{API}/{pid}/inventory", headers=h,
                     json={"operations": [{"op": "update", "id": "obj_001", "fields": {"reuse_status": "eligible"}}]})
    assert r.status_code == 422
    assert generate(client, pid, h)["candidates"] == []


def test_missing_dimensions_produce_an_actionable_reason(client, project):
    pid, h = project
    detected_bottle(pid, h)
    patch(client, pid, h, {"confirm": True, "condition": "clean"})
    g = generate(client, pid, h)
    assert g["candidates"] == []
    note = next(r for r in g["rejections"] if r["reason_code"] == "DIMENSIONS_MISSING")
    assert "obj_001" in note["message"] and "size" in note["message"]


def test_one_bottle_is_never_allocated_twice(client, project):
    pid, h = project
    detected_bottle(pid, h)
    patch(client, pid, h, CONFIRM_ALL)
    for c in generate(client, pid, h)["candidates"]:
        backed = [p for p in c["spec"]["parts"] if p["source_object_id"] == "obj_001"]
        assert len(backed) == 1, c["name"]  # one physical bottle backs exactly one part
        assert sum(a["allocated_quantity"] for a in c["allocation"]) == 1


def test_generated_geometry_matches_the_design_spec(client, project):
    from app.schemas.design import PartSpec
    pid, h = project
    detected_bottle(pid, h)
    patch(client, pid, h, CONFIRM_ALL)
    for c in generate(client, pid, h)["candidates"]:
        parts = [PartSpec(**p) for p in c["spec"]["parts"]]
        bb = spec_bbox(parts)
        assert c["spec"]["dimensions_cm"] == bb.model_dump(), c["name"]
        bottle = next(p for p in parts if p.source_object_id == "obj_001")
        assert bottle.dimensions_cm["diameter"] == 6.5
        assert bottle.dimensions_cm["height"] <= 22.0  # never taller than the real bottle
        if c["recipe_type"] == "bottle_vases":
            assert bottle.dimensions_cm["height"] == 22.0 and c["tools_required"] == []  # whole, uncut


def test_no_tools_still_leaves_a_zero_cut_design(client, project):
    pid, h = project
    detected_bottle(pid, h)
    patch(client, pid, h, CONFIRM_ALL)
    client.put(f"{API}/{pid}/context", json={"tools": []}, headers=h)
    g = generate(client, pid, h)
    assert g["candidates"] and {c["recipe_type"] for c in g["candidates"]} == {"bottle_vases"}
    assert any(r["reason_code"] == "MISSING_TOOL" for r in g["rejections"])


def test_room_aware_design_uses_a_surface_that_fits(client, project):
    pid, h = project
    detected_bottle(pid, h)
    patch(client, pid, h, CONFIRM_ALL)
    table = {"name": "Side table", "surface_type": "table", "available_width_cm": 60, "available_depth_cm": 35,
             "available_height_cm": 50}
    niche = {"name": "Tiny niche", "surface_type": "shelf", "available_width_cm": 5, "available_depth_cm": 5,
             "available_height_cm": 5}
    s = client.put(f"{API}/{pid}/context", json={"surfaces": [table, niche]}, headers=h).json()
    plan = client.post(f"{API}/{pid}/room-plan", json={}, headers=h).json()
    assert plan["entries"] and all(e["best"] for e in plan["entries"])
    table_id = next(x["surface_id"] for x in s["surfaces"] if x["name"] == "Side table")
    assert all(e["best"]["surface_id"] == table_id for e in plan["entries"])
    niche_id = next(x["surface_id"] for x in s["surfaces"] if x["name"] == "Tiny niche")
    g = generate(client, pid, h, surface_id=niche_id)
    assert g["candidates"] == [] and any(r["reason_code"] == "SPATIAL_FIT" for r in g["rejections"])


def test_unsafe_bottle_is_rejected_with_the_reason(client, project):
    pid, h = project
    detected_bottle(pid, h)
    it = patch(client, pid, h, {**CONFIRM_ALL, "condition_flags": ["chemical_residue"]})
    assert it["reuse_status"] == "blocked"
    g = generate(client, pid, h)
    assert g["candidates"] == []
    assert any(r["reason_code"] == "UNSAFE_ITEM" and "chemical residue" in r["message"] for r in g["rejections"])


def test_multi_object_designs_still_work(client, project):
    pid, h = project
    client.post(f"{API}/{pid}/demo-scenario", json={"scenario_id": "desk_scene"}, headers=h)
    g = generate(client, pid, h)
    multi = [c for c in g["candidates"] if sum(a["allocated_quantity"] for a in c["allocation"]) > 1]
    assert multi and {"desk_organizer", "stationery_holder"} & {c["recipe_type"] for c in multi}
