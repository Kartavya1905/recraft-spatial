"""Live-AR spatial constraints: provenance, provisional fits, validation, and the redesign loop."""
import math

import pytest
from pydantic import ValidationError

from app.schemas.design import DimsCM, SpatialConstraint
from app.services.spatial.fit import evaluate_fit, unverified_dimensions


def ar_top(**kw):
    base = dict(name="Table top (live AR)", surface_type="table", available_width_cm=60, available_depth_cm=35,
                available_height_cm=60, clearance_cm=1, measurement_source="ar_scan", height_from_floor_cm=75,
                scan_position_m=(0.1, 0.75, -1.0), scan_yaw_deg=0,
                dimension_sources={"width": "measured", "depth": "measured", "height": "estimated", "elevation": "measured"})
    base.update(kw)
    return SpatialConstraint(**base)


def test_estimated_dimensions_make_the_fit_provisional():
    ev = evaluate_fit("d", DimsCM(width=30, depth=20, height=25), ar_top())
    assert ev.fits and ev.provisional
    assert ev.unverified == ["free height"]
    assert any("provisional" in w for w in ev.warnings)


def test_measured_or_confirmed_dimensions_are_not_provisional():
    c = ar_top(dimension_sources={"width": "measured", "depth": "measured", "height": "user_confirmed"})
    ev = evaluate_fit("d", DimsCM(width=30, depth=20, height=25), c)
    assert ev.fits and not ev.provisional and ev.unverified == []
    # no provenance at all (typed by hand): unchanged behaviour
    plain = SpatialConstraint(surface_type="table", available_width_cm=60, available_depth_cm=35, available_height_cm=60)
    assert not evaluate_fit("d", DimsCM(width=30, depth=20, height=25), plain).provisional


def test_wall_stick_out_is_named_for_walls():
    wall = ar_top(surface_type="wall", available_width_cm=120, available_depth_cm=25, available_height_cm=100,
                  dimension_sources={"width": "measured", "depth": "estimated", "height": "measured"})
    assert unverified_dimensions(wall) == ["stick-out depth"]


def test_the_model_is_never_scaled_to_fit():
    ev = evaluate_fit("d", DimsCM(width=80, depth=20, height=25), ar_top())
    assert not ev.fits
    assert ev.footprint_cm.width in (80, 20)  # the true footprint, possibly rotated, never shrunk
    assert {v.dimension for v in ev.violations} == {"width"}


@pytest.mark.parametrize("pos", [(math.nan, 0, 0), (math.inf, 0, 0), (0, 0, 500)])
def test_non_finite_or_absurd_positions_are_rejected(pos):
    with pytest.raises(ValidationError):
        ar_top(scan_position_m=pos)


def test_bad_provenance_keys_and_values_are_rejected():
    with pytest.raises(ValidationError):
        ar_top(dimension_sources={"weight": "measured"})
    with pytest.raises(ValidationError):
        ar_top(dimension_sources={"width": "guessed"})
    with pytest.raises(ValidationError):
        ar_top(available_width_cm=math.nan)
    with pytest.raises(ValidationError):
        ar_top(category_confidence=1.5)


def test_live_constraint_fit_and_redesign_keep_project_state_consistent(client, project):
    pid, h = project
    client.post(f"/api/v1/projects/{pid}/demo-scenario", json={"scenario_id": "desk_scene"}, headers=h)
    g = client.post(f"/api/v1/projects/{pid}/designs/generate", json={}, headers=h).json()
    org = next(c for c in g["candidates"] if c["recipe_type"] == "desk_organizer")
    before = client.get(f"/api/v1/projects/{pid}", headers=h).json()
    narrow = ar_top(available_width_cm=26, available_depth_cm=30, available_height_cm=40).model_dump(mode="json")

    fit = client.post(f"/api/v1/projects/{pid}/designs/{org['design_id']}/evaluate-fit", json={"constraint": narrow}, headers=h)
    assert fit.status_code == 200
    ev = fit.json()["evaluation"]
    assert ev["provisional"] is True and ev["unverified"] == ["free height"]
    # checking a live AR surface does not add it to the saved room
    after = client.get(f"/api/v1/projects/{pid}", headers=h).json()
    assert after["surfaces"] == before["surfaces"]

    assert not ev["fits"]  # the 36 cm organizer cannot fit a 26 cm wide live surface
    rd = client.post(f"/api/v1/projects/{pid}/designs/{org['design_id']}/redesign", json={"constraint": narrow}, headers=h).json()
    assert rd["outcome"] == "redesigned"
    new = rd["design"]
    assert rd["evaluation"]["fits"]
    dims = new["spec"]["dimensions_cm"]
    assert min(dims["width"], dims["depth"]) + 2 <= 26
    state = client.get(f"/api/v1/projects/{pid}", headers=h).json()
    assert state["selected_design_id"] == new["design_id"]  # the AR swap and the project agree
    for row in new["allocation"]:  # still drawn from the real inventory
        assert row["available_quantity"] == row["allocated_quantity"] + row["remaining_quantity"]

    # materials that cannot make anything small enough: nothing is invented
    tiny = ar_top(available_width_cm=5, available_depth_cm=5, available_height_cm=5).model_dump(mode="json")
    none = client.post(f"/api/v1/projects/{pid}/designs/{new['design_id']}/redesign", json={"constraint": tiny}, headers=h).json()
    assert none["outcome"] == "no_feasible_design" and none["design"] is None


def test_api_rejects_non_finite_live_constraints(client, project):
    pid, h = project
    client.post(f"/api/v1/projects/{pid}/demo-scenario", json={"scenario_id": "desk_scene"}, headers=h)
    did = client.post(f"/api/v1/projects/{pid}/designs/generate", json={}, headers=h).json()["candidates"][0]["design_id"]
    bad = ar_top().model_dump(mode="json")
    bad["scan_position_m"] = [0, 0, 1e9]
    r = client.post(f"/api/v1/projects/{pid}/designs/{did}/evaluate-fit", json={"constraint": bad}, headers=h)
    assert r.status_code == 422


def test_saved_ar_surfaces_keep_their_provenance(client, project):
    pid, h = project
    s = ar_top().model_dump(mode="json")
    r = client.put(f"/api/v1/projects/{pid}/context", json={"surfaces": [s]}, headers=h)
    assert r.status_code == 200
    saved = r.json()["surfaces"][0]
    assert saved["dimension_sources"]["height"] == "estimated"
    assert saved["measurement_source"] == "ar_scan"
