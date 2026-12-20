"""Grouped detections, decorative designs, finishes, placement recommendation and the room plan."""
from app.schemas.design import SpatialConstraint
from app.services.design.compiler import DesignContext, _extents, compile_designs, restyle, spec_bbox
from app.services.evaluation.scenarios import CYL, item
from app.services.safety.rules import apply_safety
from app.services.spatial.placement import EYE_LEVEL_CM, recommend
from app.services.vision.detector import RawDetection, to_items

WALL = SpatialConstraint(surface_id="wall", name="Living room wall", surface_type="wall", available_width_cm=180,
                         available_depth_cm=25, available_height_cm=150, height_from_floor_cm=80,
                         measurement_source="ar_scan")
TABLE = SpatialConstraint(surface_id="table", name="Side table", surface_type="table", available_width_cm=60,
                          available_depth_cm=40, available_height_cm=80, height_from_floor_cm=72,
                          measurement_source="ar_scan")
SHELF = SpatialConstraint(surface_id="shelf", name="Narrow shelf", surface_type="shelf", available_width_cm=12,
                          available_depth_cm=10, available_height_cm=12, height_from_floor_cm=180)

BOTTLES = item(1, "plastic_bottle", 4, CYL(6.5, 22))
GLASS_BOTTLES = item(2, "glass_bottle", 3, CYL(7.5, 30))
JARS = item(3, "glass_jar", 2, CYL(8, 12))


def _compile(inv, goal="decorate_room", constraint=None, tools=("scissors", "ruler", "pencil")):
    return compile_designs(apply_safety(inv), DesignContext(goal=goal, tools=set(tools)), constraint, 12)


def test_same_type_detections_become_one_counted_item():
    dets = [RawDetection("plastic_bottle", "q", s, [0.1 * i, 0.1, 0.1 * i + 0.08, 0.5]) for i, s in
            enumerate((0.5, 0.9, 0.7), start=1)]
    dets.append(RawDetection("metal_can", "q", 0.6, [0.6, 0.6, 0.7, 0.8]))
    items = to_items(dets)
    assert [(i.label, i.quantity) for i in items] == [("plastic_bottle", 3), ("metal_can", 1)]
    bottles = items[0]
    assert len(bottles.instance_bboxes) == 3 and bottles.confidence == 0.9
    assert bottles.bbox == bottles.instance_bboxes[0]  # the most confident instance
    assert [i.id for i in items] == ["obj_001", "obj_002"]


def test_split_off_a_different_size_through_the_api(client, project):
    pid, h = project
    client.patch(f"/api/v1/projects/{pid}/inventory", headers=h, json={"operations": [
        {"op": "add", "fields": {"label": "plastic_bottle", "quantity": 5,
                                 "dimensions_cm": {"shape": "cylinder", "diameter": 6.5, "height": 22}}}]})
    s = client.patch(f"/api/v1/projects/{pid}/inventory", headers=h, json={"operations": [
        {"op": "update", "id": "obj_001", "fields": {"quantity": 3}},
        {"op": "add", "fields": {"label": "plastic_bottle", "quantity": 2,
                                 "dimensions_cm": {"shape": "cylinder", "diameter": 9, "height": 30}}}]}).json()
    bottles = [i for i in s["inventory"] if i["label"] == "plastic_bottle"]
    assert sorted(i["quantity"] for i in bottles) == [2, 3]
    assert sum(i["quantity"] for i in bottles) == 5


def test_decorative_designs_follow_safety_and_geometry():
    cands, _ = _compile([BOTTLES, GLASS_BOTTLES, JARS], constraint=None)
    types = {c.recipe_type for c in cands}
    assert {"bottle_vases", "jar_lanterns"} <= types
    for c in cands:
        dims = spec_bbox(c.spec.parts)
        assert (dims.width, dims.depth, dims.height) == (c.spec.dimensions_cm.width, c.spec.dimensions_cm.depth,
                                                         c.spec.dimensions_cm.height)
        x0, x1, y0, z0, z1 = _extents(c.spec.parts)
        assert abs((x0 + x1) / 2) < 0.01 and abs(y0) < 0.01 and abs((z0 + z1) / 2) < 0.01
        if c.recipe_type == "wall_garden":
            assert "obj_002" not in c.consumed_item_ids  # never hang glass
        if c.recipe_type == "jar_lanterns":
            assert any(a.key == "led_tealight" for a in c.additional_materials)


def test_wall_garden_only_on_walls_and_lying_bottles_measure_correctly():
    cands, rej = _compile([BOTTLES], constraint=WALL)
    garden = next(c for c in cands if c.recipe_type == "wall_garden")
    assert garden.mount == "wall"
    pot = next(p for p in garden.spec.parts if p.role == "hanging_pot")
    assert pot.rotation_deg[2] == 90.0
    assert garden.spec.dimensions_cm.width >= 22  # bottle lies along x
    cands_desk, rej_desk = _compile([BOTTLES], constraint=TABLE)
    assert all(c.recipe_type != "wall_garden" for c in cands_desk)
    assert any(r.reason_code == "MOUNT_MISMATCH" and r.recipe_type == "wall_garden" for r in rej_desk)


def test_restyle_keeps_units_and_adds_finish():
    cands, _ = _compile([GLASS_BOTTLES])
    vase = next(c for c in cands if c.recipe_type == "bottle_vases" and c.finish != "twine")
    ctx = DesignContext(goal="decorate_room")
    inv = apply_safety([GLASS_BOTTLES])
    painted = restyle(vase, inv, ctx, "paint_navy")
    assert painted.origin == "restyle" and painted.parent_design_id == vase.design_id
    assert painted.consumed_item_ids == vase.consumed_item_ids
    assert any(p.material == "paint" and p.color_hex == "#2c3e5c" for p in painted.spec.parts)
    assert any(a.key == "paint" for a in painted.additional_materials) and not painted.zero_buy
    assert any("food" in n for n in painted.safety_notes)
    twine = restyle(vase, inv, ctx, "twine")
    assert any(p.role == "twine" for p in twine.spec.parts)
    assert twine.spec.dimensions_cm.width - vase.spec.dimensions_cm.width <= 0.31
    assert painted.spec.dimensions_cm == vase.spec.dimensions_cm


def test_placement_prefers_eye_level_wall_and_rejects_mismatches():
    cands, _ = _compile([BOTTLES])
    garden = next(c for c in cands if c.recipe_type == "wall_garden")
    recs = recommend(garden, [TABLE, WALL, SHELF])
    best = recs[0]
    assert best.surface_id == "wall" and best.fits and best.anchor is not None
    assert abs(best.anchor.mount_height_cm - EYE_LEVEL_CM) <= 10
    table = next(r for r in recs if r.surface_id == "table")
    assert not table.compatible and table.score == 0

    vases, _ = _compile([GLASS_BOTTLES])
    vase = next(c for c in vases if c.recipe_type == "bottle_vases")
    recs = recommend(vase, [SHELF, WALL, TABLE])
    assert recs[0].surface_id == "table" and recs[0].fits
    assert any("viewing height" in r for r in recs[0].reasons)
    assert recs[0].anchor.offset_z_cm <= 0  # glass pushed back from the edge
    shelf = next(r for r in recs if r.surface_id == "shelf")
    assert not shelf.fits and "Redesign" in shelf.reasons[0]


def test_room_plan_api_pairs_designs_with_spots(client, project):
    pid, h = project
    client.post(f"/api/v1/projects/{pid}/demo-scenario", json={"scenario_id": "desk_scene"}, headers=h)
    r = client.post(f"/api/v1/projects/{pid}/room-plan", json={}, headers=h)
    assert r.status_code == 200
    scan = {"method": "webxr_planes", "coverage_deg": 330, "planes_detected": 5}
    s = client.put(f"/api/v1/projects/{pid}/context", headers=h, json={
        "surfaces": [WALL.model_dump(), TABLE.model_dump()], "room_scan": scan}).json()
    assert s["room_scan"]["method"] == "webxr_planes" and s["room_scan"]["created_at"]
    plan = client.post(f"/api/v1/projects/{pid}/room-plan", json={}, headers=h).json()
    assert plan["goal"] == "decorate_room" and plan["surfaces_considered"] == 2 and plan["entries"]
    for e in plan["entries"]:
        if e["best"]:
            assert e["best"]["fits"]
            if e["design"]["mount"] == "wall":
                assert e["best"]["surface_type"] == "wall"
            else:
                assert e["best"]["surface_type"] != "wall"
    kinds = [e["design"]["recipe_type"] for e in plan["entries"]]
    assert len(set(kinds[:3])) == min(3, len(set(kinds)))  # variety before repeats
    top = plan["entries"][0]["design"]
    rec = client.post(f"/api/v1/projects/{pid}/designs/{top['design_id']}/recommend-placement", headers=h).json()
    assert rec and rec[0]["surface_id"] in ("wall", "table")
    res = client.post(f"/api/v1/projects/{pid}/designs/{top['design_id']}/restyle", json={"finish": "paint_sage"},
                      headers=h)
    assert res.status_code == 200 and res.json()["finish"] == "paint_sage"
    bad = client.post(f"/api/v1/projects/{pid}/designs/{top['design_id']}/restyle", json={"finish": "glitter"},
                      headers=h)
    assert bad.status_code == 422
    # The plan's goal is kept on the project, so a restyle scores the same way the plan did.
    assert client.get(f"/api/v1/projects/{pid}", headers=h).json()["goal"] == "decorate_room"
    back = client.post(f"/api/v1/projects/{pid}/designs/{res.json()['design_id']}/restyle",
                       json={"finish": "natural"}, headers=h).json()
    assert back["score"]["total"] == top["score"]["total"]


def test_room_plan_needs_surfaces(client, project):
    pid, h = project
    client.put(f"/api/v1/projects/{pid}/context", headers=h, json={"surfaces": []})
    r = client.post(f"/api/v1/projects/{pid}/room-plan", json={}, headers=h)
    assert r.status_code == 422 and r.json()["error"]["code"] == "NO_SURFACES"


def test_reuse_ideas_say_when_a_box_is_missing():
    from app.schemas.project import ProjectState
    from app.services.projects import reuse_ideas
    cans = item(4, "metal_can", 6, CYL(7.5, 11), flags=("smooth_edges",))
    state = ProjectState(project_id="p", created_at="2026-12-20T00:00:00Z", updated_at="2026-12-20T00:00:00Z",
                         inventory=apply_safety([cans]))
    ideas = reuse_ideas(state, None)[cans.id]
    assert "Cardboard desk organizer (needs a cardboard box)" in ideas
    assert "Modular stationery holder" in ideas
