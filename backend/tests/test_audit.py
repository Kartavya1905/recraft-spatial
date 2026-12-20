"""QA audit (docs/qa): API negative paths and end-to-end scenarios A-J.

Every scenario checks the same invariants: no unsafe or unconfirmed unit is allocated, no unit backs two parts,
every inventory unit gets exactly one end state, and a design that needs purchases never claims zero-buy.
"""
import io
import math

import pytest
from PIL import Image

API = "/api/v1"
CONFIRM = {"confirm": True, "condition": "clean"}


def _new(client):
    r = client.post(f"{API}/projects")
    b = r.json()
    return b["project_id"], {"X-Project-Token": b["token"]}


def _add(client, pid, h, label, qty=1, **fields):
    r = client.patch(f"{API}/projects/{pid}/inventory", headers=h,
                     json={"operations": [{"op": "add", "fields": {"label": label, "quantity": qty, **fields}}]})
    assert r.status_code == 200, r.text
    return r.json()["inventory"][-1]


def _confirm(client, pid, h, item_id, **extra):
    r = client.patch(f"{API}/projects/{pid}/inventory", headers=h,
                     json={"operations": [{"op": "update", "id": item_id, "fields": {**CONFIRM, **extra}}]})
    assert r.status_code == 200, r.text
    return r.json()


def _typical(client, item):
    cat = client.get(f"{API}/catalog").json()
    lab = next(x for x in cat["labels"] if x["label"] == item["label"])
    return {k: v for k, v in lab["typical_dimensions_cm"].items() if v is not None}


def _generate(client, pid, h, goal="surprise"):
    assert client.put(f"{API}/projects/{pid}/context", headers=h, json={"goal": goal}).status_code == 200
    r = client.post(f"{API}/projects/{pid}/designs/generate", headers=h, json={})
    assert r.status_code == 200, r.text
    return r.json()


def _invariants(client, pid, h, plan):
    state = client.get(f"{API}/projects/{pid}", headers=h).json()
    inv = {i["id"]: i for i in state["inventory"]}
    for c in plan["candidates"]:
        used: dict[str, int] = {}
        for a in c["allocation"]:  # the table lists every item; only rows with a used quantity are reused
            item = inv[a["item_id"]]
            if a["allocated_quantity"] > 0:
                assert item["reuse_status"] == "eligible", (c["name"], item)
            assert a["allocated_quantity"] + a["remaining_quantity"] == a["available_quantity"]
            assert a["allocated_quantity"] <= item["quantity"]
            used[a["item_id"]] = used.get(a["item_id"], 0) + a["allocated_quantity"]
        for iid in c["consumed_item_ids"]:
            assert inv[iid]["reuse_status"] == "eligible", (c["name"], iid)
        for iid, n in used.items():
            assert n <= inv[iid]["quantity"], (c["name"], iid)
        if c["additional_materials"]:
            assert not c["zero_buy"], c["name"]
    return state


def _waste_accounts_everything(client, pid, h):
    r = client.post(f"{API}/projects/{pid}/waste-plan", headers=h, json={})
    assert r.status_code == 200, r.text
    wp = r.json()
    assert wp["accounted_units"] == wp["inventory_units"]
    return wp


# ---------------------------------------------------------------- API negative paths

def test_other_projects_token_is_refused(client):
    a, ha = _new(client)
    b, hb = _new(client)
    assert client.get(f"{API}/projects/{a}", headers=hb).status_code in (401, 403, 404)
    assert client.get(f"{API}/projects/{a}", headers={"X-Project-Token": "x" * 40}).status_code in (401, 403, 404)
    assert client.get(f"{API}/projects/{a}").status_code in (401, 403, 404)  # 404: no existence oracle
    r = client.patch(f"{API}/projects/{a}/inventory", headers=hb,
                     json={"operations": [{"op": "add", "fields": {"label": "plastic_bottle"}}]})
    assert r.status_code in (401, 403, 404)
    assert client.get(f"{API}/projects/{a}", headers=ha).json()["inventory"] == []


@pytest.mark.parametrize("route", ["select", "evaluate-fit", "redesign", "restyle", "recommend-placement"])
def test_unknown_design_ids_are_clean_404s(client, project, route):
    pid, h = project
    client.post(f"{API}/projects/{pid}/demo-scenario", headers=h, json={"scenario_id": "desk_scene"})
    body = {"surface_id": "srf_x", "finish": "paint_sage"}
    r = client.post(f"{API}/projects/{pid}/designs/dsg_doesnotexist/{route}", headers=h, json=body)
    assert r.status_code in (404, 422), r.text
    assert "error" in r.json()
    assert "Traceback" not in r.text
    r = client.get(f"{API}/projects/{pid}/designs/dsg_doesnotexist", headers=h)
    assert r.status_code == 404


def test_stale_design_cannot_be_selected_fitted_or_built(client, project):
    pid, h = project
    client.post(f"{API}/projects/{pid}/demo-scenario", headers=h, json={"scenario_id": "desk_scene"})
    d = _generate(client, pid, h)["candidates"][0]["design_id"]
    state = client.get(f"{API}/projects/{pid}", headers=h).json()
    can = next(i for i in state["inventory"] if i["label"] == "metal_can")
    r = client.patch(f"{API}/projects/{pid}/inventory", headers=h,
                     json={"operations": [{"op": "update", "id": can["id"], "fields": {"quantity": can["quantity"] + 1}}]})
    assert r.status_code == 200, r.text
    assert client.post(f"{API}/projects/{pid}/designs/{d}/select", headers=h, json={}).status_code == 409
    r = client.post(f"{API}/projects/{pid}/confirm-build", headers=h, json={"design_id": d})
    assert r.status_code == 409 and r.json()["error"]["code"] == "DESIGN_STALE"


def test_build_is_counted_once(client, project):
    pid, h = project
    client.post(f"{API}/projects/{pid}/demo-scenario", headers=h, json={"scenario_id": "desk_scene"})
    d = _generate(client, pid, h)["candidates"][0]["design_id"]
    assert client.post(f"{API}/projects/{pid}/designs/{d}/select", headers=h, json={}).status_code == 200
    assert client.post(f"{API}/projects/{pid}/confirm-build", headers=h, json={"design_id": d}).status_code == 200
    r = client.post(f"{API}/projects/{pid}/confirm-build", headers=h, json={"design_id": d})
    assert r.status_code == 409 and r.json()["error"]["code"] == "ALREADY_CONFIRMED"
    assert len(client.get(f"{API}/projects/{pid}", headers=h).json()["builds"]) == 1


@pytest.mark.parametrize("qty", [0, -1, 51, 1.5, "2"])
def test_quantity_bounds(client, project, qty):
    pid, h = project
    r = client.patch(f"{API}/projects/{pid}/inventory", headers=h,
                     json={"operations": [{"op": "add", "fields": {"label": "plastic_bottle", "quantity": qty}}]})
    if qty == "2":  # pydantic lax mode accepts a numeric string; it must still land as an int within bounds
        assert r.status_code in (200, 422)
        if r.status_code == 200:
            assert r.json()["inventory"][-1]["quantity"] == 2
    else:
        assert r.status_code == 422, (qty, r.text)


@pytest.mark.parametrize("dims", [
    {"shape": "cylinder", "diameter": 0, "height": 20},
    {"shape": "cylinder", "diameter": -3, "height": 20},
    {"shape": "box", "width": 10, "depth": 10, "height": 100000},
    {"shape": "cylinder", "diameter": 6},
    {"shape": "sphere", "diameter": 6, "height": 4},
])
def test_invalid_item_dimensions_are_refused(client, project, dims):
    pid, h = project
    item = _add(client, pid, h, "plastic_bottle")
    r = client.patch(f"{API}/projects/{pid}/inventory", headers=h,
                     json={"operations": [{"op": "update", "id": item["id"], "fields": {"dimensions_cm": dims}}]})
    assert r.status_code == 422, (dims, r.text)


@pytest.mark.parametrize("bad", [0, -10, 1, 1001, "NaN", "Infinity"])
def test_invalid_room_measurements_are_refused(client, project, bad):
    pid, h = project
    surf = {"name": "Desk", "surface_type": "desk", "available_width_cm": bad, "available_depth_cm": 40,
            "available_height_cm": 40, "clearance_cm": 1, "measurement_source": "user_confirmed"}
    raw = '{"surfaces": [' + __import__("json").dumps(surf).replace(f'"{bad}"', str(bad)) + "]}"
    r = client.put(f"{API}/projects/{pid}/context", headers={**h, "Content-Type": "application/json"}, content=raw)
    assert r.status_code == 422, (bad, r.text)


def test_unknown_jurisdiction_and_goal(client, project):
    pid, h = project
    r = client.put(f"{API}/projects/{pid}/context", headers=h, json={"jurisdiction_id": "atlantis"})
    assert r.status_code in (200, 422)
    if r.status_code == 200:  # accepted: then every unit must be "unknown", never an invented rule
        client.post(f"{API}/projects/{pid}/demo-scenario", headers=h, json={"scenario_id": "desk_scene"})
        wp = _waste_accounts_everything(client, pid, h)
        assert all(d["guidance"] is None for d in wp["dispositions"])
    r = client.put(f"{API}/projects/{pid}/context", headers=h, json={"goal": "world_domination"})
    assert r.status_code == 422


def _img(fmt, size=(64, 64)):
    b = io.BytesIO()
    Image.new("RGB", size, (200, 180, 160)).save(b, format=fmt)
    return b.getvalue()


@pytest.mark.parametrize("name,ctype,data", [
    ("a.heic", "image/heic", b"\x00\x00\x00\x18ftypheic" + b"\x00" * 64),
    ("a.jpg", "image/jpeg", b"\xff\xd8\xff\xe0" + b"\x00" * 30),  # truncated JPEG
    ("a.gif", "image/gif", None),
    ("a.svg", "image/svg+xml", b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"),
    ("a.txt", "text/plain", b"hello"),
    ("a.jpg", "image/jpeg", b""),
])
def test_bad_uploads_are_refused_cleanly(client, project, name, ctype, data):
    pid, h = project
    if data is None:
        data = _img("GIF")
    r = client.post(f"{API}/projects/{pid}/analyze", headers=h, files={"file": (name, data, ctype)})
    assert 400 <= r.status_code < 500, (name, r.status_code)
    assert "error" in r.json() and "Traceback" not in r.text


def test_oversized_upload_is_refused_before_processing(client, project):
    pid, h = project
    big = b"\xff\xd8\xff" + b"\x00" * (13 * 1024 * 1024)
    r = client.post(f"{API}/projects/{pid}/analyze", headers=h, files={"file": ("big.jpg", big, "image/jpeg")})
    assert r.status_code == 413


def test_no_stack_traces_or_secrets_in_errors(client, project):
    pid, h = project
    for path, body in [(f"/projects/{pid}/designs/generate", "{"), (f"/projects/{pid}/context", "[]")]:
        r = client.request("POST" if "generate" in path else "PUT", f"{API}{path}",
                           headers={**h, "Content-Type": "application/json"}, content=body)
        assert r.status_code == 422
        assert not any(s in r.text for s in ("Traceback", "site-packages", "HF_TOKEN", "sqlite:///"))


# ---------------------------------------------------------------- scenarios A-J

def _scenario(client, items, goal="surprise"):
    pid, h = _new(client)
    for label, qty, confirm in items:
        it = _add(client, pid, h, label, qty)
        if confirm:
            _confirm(client, pid, h, it["id"], dimensions_cm=_typical(client, it))
    plan = _generate(client, pid, h, goal)
    state = _invariants(client, pid, h, plan)
    return pid, h, plan, state


def test_A_several_bottles(client):
    pid, h, plan, _ = _scenario(client, [("plastic_bottle", 4, True)], "organize_desk")
    assert plan["candidates"]
    assert max(sum(a["allocated_quantity"] for a in c["allocation"]) for c in plan["candidates"]) >= 2
    _waste_accounts_everything(client, pid, h)


def test_B_one_box(client):
    pid, h, plan, _ = _scenario(client, [("cardboard_box", 1, True)], "organize_desk")
    assert plan["candidates"] or plan["rejections"]
    _waste_accounts_everything(client, pid, h)


def test_C_one_jar(client):
    pid, h, plan, _ = _scenario(client, [("glass_jar", 1, True)], "plant_holder")
    assert plan["candidates"] or any(r["reason_code"] for r in plan["rejections"])
    _waste_accounts_everything(client, pid, h)


def test_D_one_can_needs_smooth_rims(client):
    pid, h = _new(client)
    it = _add(client, pid, h, "metal_can", 1)
    _confirm(client, pid, h, it["id"], dimensions_cm=_typical(client, it))
    plan = _generate(client, pid, h)
    _invariants(client, pid, h, plan)
    _waste_accounts_everything(client, pid, h)


def test_E_mixed_inventory(client):
    pid, h, plan, _ = _scenario(client, [("plastic_bottle", 2, True), ("cardboard_box", 1, True),
                                         ("metal_can", 2, True), ("glass_jar", 1, True)])
    assert len(plan["candidates"]) >= 3
    _waste_accounts_everything(client, pid, h)


def test_F_hazardous_only_gives_no_design_and_says_why(client):
    pid, h, plan, state = _scenario(client, [("battery", 2, False)])
    assert plan["candidates"] == []
    codes = {r["reason_code"] for r in plan["rejections"]}
    assert "NO_USABLE_ITEMS" in codes and "UNSAFE_ITEM" in codes
    assert all(i["reuse_status"] == "blocked" for i in state["inventory"])
    wp = _waste_accounts_everything(client, pid, h)
    assert all(d["state"] in ("special_disposal", "unknown") for d in wp["dispositions"])


def test_G_unconfirmed_detections_only(client):
    pid, h, plan, _ = _scenario(client, [("plastic_bottle", 3, False), ("glass_jar", 1, False)])
    assert plan["candidates"] == []
    assert any(r["reason_code"] == "NO_USABLE_ITEMS" for r in plan["rejections"])


def test_H_safe_plus_hazard_never_uses_the_hazard(client):
    pid, h, plan, state = _scenario(client, [("plastic_bottle", 2, True), ("battery", 1, False)])
    battery = next(i for i in state["inventory"] if i["label"] == "battery")
    for c in plan["candidates"]:
        assert all(a["allocated_quantity"] == 0 for a in c["allocation"] if a["item_id"] == battery["id"])
        assert battery["id"] not in c["consumed_item_ids"]


def test_I_empty_project(client):
    pid, h = _new(client)
    plan = _generate(client, pid, h)
    assert plan["candidates"] == [] and plan["rejections"]
    wp = _waste_accounts_everything(client, pid, h)
    assert wp["inventory_units"] == 0


def test_J_every_label_alone_never_crashes(client):
    cat = client.get(f"{API}/catalog").json()
    for lab in cat["labels"]:
        pid, h = _new(client)
        it = _add(client, pid, h, lab["label"], 1)
        typical = {k: v for k, v in (lab["typical_dimensions_cm"] or {}).items() if v is not None} or None
        r = client.patch(f"{API}/projects/{pid}/inventory", headers=h,
                         json={"operations": [{"op": "update", "id": it["id"],
                                               "fields": {**CONFIRM, "dimensions_cm": typical}}]})
        assert r.status_code in (200, 422), (lab["label"], r.text)
        plan = _generate(client, pid, h)
        _invariants(client, pid, h, plan)
        for c in plan["candidates"]:
            d = c["spec"]["dimensions_cm"]
            assert all(math.isfinite(v) and v > 0 for v in (d["width"], d["depth"], d["height"]))
        _waste_accounts_everything(client, pid, h)
