"""Integration tests through the HTTP API (vision disabled; detector tested separately)."""
import io

from PIL import Image


def test_health_and_catalog(client):
    r = client.get("/api/v1/health")
    assert r.status_code == 200 and r.json()["status"] == "ok"
    assert r.headers["x-content-type-options"] == "nosniff"
    c = client.get("/api/v1/catalog").json()
    assert {j["id"] for j in c["jurisdictions"]} >= {"nyc", "jersey_city"}
    assert any(s["id"] == "desk_scene" for s in c["demo_scenarios"])


def test_token_required_and_unguessable_ids(client, project):
    pid, h = project
    assert client.get(f"/api/v1/projects/{pid}").status_code == 404
    assert client.get(f"/api/v1/projects/{pid}", headers={"X-Project-Token": "wrong"}).status_code == 404
    assert client.get("/api/v1/projects/not-a-uuid", headers=h).status_code == 404
    assert client.get(f"/api/v1/projects/{pid}", headers=h).status_code == 200


def test_full_workflow_demo(client, project):
    pid, h = project
    s = client.post(f"/api/v1/projects/{pid}/demo-scenario", json={"scenario_id": "desk_scene"}, headers=h).json()
    assert s["uses_demo_data"] and all(i["source"] == "demo_fixture" for i in s["inventory"])
    battery = next(i for i in s["inventory"] if i["label"] == "battery")
    assert battery["reuse_status"] == "blocked"

    g = client.post(f"/api/v1/projects/{pid}/designs/generate", json={}, headers=h).json()
    assert g["candidates"]
    top = g["candidates"][0]
    assert battery["id"] not in top["consumed_item_ids"]
    for row in top["allocation"]:
        assert row["available_quantity"] == row["allocated_quantity"] + row["remaining_quantity"]

    # pick the 4-cup row organizer (36 cm) and test it against the 26 cm shelf
    org = next(c for c in g["candidates"] if c["recipe_type"] == "desk_organizer")
    assert client.post(f"/api/v1/projects/{pid}/designs/{org['design_id']}/select", headers=h).status_code == 200
    fit = client.post(f"/api/v1/projects/{pid}/designs/{org['design_id']}/evaluate-fit",
                      json={"surface_id": "desk"}, headers=h).json()
    assert "evaluation" in fit and len(fit["ranking"]) == 2
    shelf = client.post(f"/api/v1/projects/{pid}/designs/{org['design_id']}/evaluate-fit",
                        json={"surface_id": "shelf"}, headers=h).json()["evaluation"]
    if not shelf["fits"]:
        rd = client.post(f"/api/v1/projects/{pid}/designs/{org['design_id']}/redesign",
                         json={"surface_id": "shelf"}, headers=h).json()
        assert rd["outcome"] in ("redesigned", "fits_rotated", "no_feasible_design")
        if rd["outcome"] == "redesigned":
            assert rd["evaluation"]["fits"]

    plan = client.post(f"/api/v1/projects/{pid}/waste-plan", headers=h).json()
    assert plan["accounted_units"] == plan["inventory_units"]
    assert any(d["state"] == "allocated_to_design" for d in plan["dispositions"])
    sel = client.get(f"/api/v1/projects/{pid}", headers=h).json()["selected_design_id"]
    cb = client.post(f"/api/v1/projects/{pid}/confirm-build", json={"design_id": sel}, headers=h)
    assert cb.status_code == 200 and cb.json()["builds"][0]["units_reused"] >= 1
    assert client.post(f"/api/v1/projects/{pid}/confirm-build", json={"design_id": sel}, headers=h).status_code == 409


def test_inventory_edit_preserves_provenance_and_marks_stale(client, project):
    pid, h = project
    client.post(f"/api/v1/projects/{pid}/demo-scenario", json={"scenario_id": "desk_scene"}, headers=h)
    g = client.post(f"/api/v1/projects/{pid}/designs/generate", json={}, headers=h).json()
    did = g["candidates"][0]["design_id"]
    ops = {"operations": [
        {"op": "add", "fields": {"label": "paper_tube", "quantity": 3,
                                 "dimensions_cm": {"shape": "cylinder", "diameter": 4.5, "height": 10},
                                 "condition": "clean"}},
        {"op": "update", "id": "obj_001", "fields": {"material": "metal"}},
    ]}
    s = client.patch(f"/api/v1/projects/{pid}/inventory", json=ops, headers=h).json()
    assert s["designs"][did]["status"] == "stale"
    first = next(i for i in s["inventory"] if i["id"] == "obj_001")
    assert first["provenance"]["material"] == "user_corrected"
    added = s["inventory"][-1]
    assert added["source"] == "user_added" and added["reuse_status"] == "eligible"
    assert client.post(f"/api/v1/projects/{pid}/designs/{did}/select", headers=h).status_code == 409
    rm = client.patch(f"/api/v1/projects/{pid}/inventory",
                      json={"operations": [{"op": "remove", "id": "obj_999"}]}, headers=h)
    assert rm.status_code == 404 and rm.json()["error"]["code"] == "ITEM_NOT_FOUND"


def test_validation_errors_are_clean(client, project):
    pid, h = project
    r = client.put(f"/api/v1/projects/{pid}/context", json={"surfaces": [{"surface_type": "desk",
                   "available_width_cm": -5, "available_depth_cm": 10, "available_height_cm": 10}]}, headers=h)
    assert r.status_code == 422 and r.json()["error"]["code"] == "VALIDATION_ERROR"
    assert "Traceback" not in r.text
    r = client.put(f"/api/v1/projects/{pid}/context", json={"jurisdiction_id": "atlantis"}, headers=h)
    assert r.json()["error"]["code"] == "UNKNOWN_JURISDICTION"
    r = client.patch(f"/api/v1/projects/{pid}/inventory",
                     json={"operations": [{"op": "update", "id": "obj_001", "fields": {"reuse_status": "eligible"}}]},
                     headers=h)
    assert r.status_code == 422  # clients cannot set safety status


def _jpeg() -> bytes:
    b = io.BytesIO()
    Image.new("RGB", (64, 64), (120, 160, 90)).save(b, "JPEG")
    return b.getvalue()


def test_upload_validation_and_vision_unavailable(client, project):
    pid, h = project
    r = client.post(f"/api/v1/projects/{pid}/analyze", files={"image": ("x.jpg", b"not an image", "image/jpeg")},
                    headers=h)
    assert r.status_code == 415 and r.json()["error"]["code"] == "UNSUPPORTED_TYPE"
    r = client.post(f"/api/v1/projects/{pid}/analyze", files={"image": ("x.jpg", _jpeg(), "image/jpeg")}, headers=h)
    assert r.status_code == 503 and r.json()["error"]["code"] == "VISION_UNAVAILABLE"


def test_payload_and_rate_limits(client, project):
    pid, h = project
    big = "x" * 300_000
    r = client.put(f"/api/v1/projects/{pid}/context", content=big,
                   headers={**h, "Content-Type": "application/json"})
    assert r.status_code == 413
    codes = [client.post("/api/v1/projects").status_code for _ in range(25)]
    assert 429 in codes


def test_cors_allows_only_configured_origin(client):
    ok = client.options("/api/v1/health", headers={"Origin": "http://localhost:3600",
                                                   "Access-Control-Request-Method": "GET"})
    assert ok.headers.get("access-control-allow-origin") == "http://localhost:3600"
    bad = client.options("/api/v1/health", headers={"Origin": "https://evil.example",
                                                    "Access-Control-Request-Method": "GET"})
    assert bad.headers.get("access-control-allow-origin") is None


def test_sample_path_traversal_blocked(client):
    assert client.get("/api/v1/demo/samples/..%2F..%2Fbackend%2Fapp%2Fmain.py").status_code == 404
    assert client.get("/api/v1/demo/samples/empty-jar.jpg").status_code == 200


def test_demo_scenarios_can_be_disabled(client, project):
    from app.core import config
    pid, h = project
    object.__setattr__(config.settings, "demo_mode", False)  # Settings is a frozen dataclass
    try:
        r = client.post(f"/api/v1/projects/{pid}/demo-scenario", json={"scenario_id": "desk_scene"}, headers=h)
        assert r.status_code == 403
        assert r.json()["error"]["code"] == "DEMO_DISABLED"
    finally:
        object.__setattr__(config.settings, "demo_mode", True)
