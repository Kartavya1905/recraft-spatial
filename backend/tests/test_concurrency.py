"""QA D-12: two quick edits to one project must both survive (no lost update)."""
import asyncio

import httpx

from app.core.security import limiter
from app.main import app

API = "/api/v1"


async def _race(rounds: int) -> list[dict]:
    limiter.reset()
    lost = []
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        b = (await c.post(f"{API}/projects")).json()
        pid, h = b["project_id"], {"X-Project-Token": b["token"]}
        for i in range(rounds):
            r = await c.patch(f"{API}/projects/{pid}/inventory", headers=h,
                              json={"operations": [{"op": "add", "fields": {"label": "plastic_bottle"}}]})
            iid = r.json()["inventory"][-1]["id"]
            confirm = {"operations": [{"op": "update", "id": iid, "fields": {"confirm": True, "condition": "clean"}}]}
            size = {"operations": [{"op": "update", "id": iid, "fields": {
                "dimensions_cm": {"shape": "cylinder", "diameter": 6.5, "height": 22}}}]}
            # The phone case: "Yes, it is clean" then "Accept approximate size" before the first answer arrives.
            await asyncio.gather(c.patch(f"{API}/projects/{pid}/inventory", headers=h, json=confirm),
                                 c.patch(f"{API}/projects/{pid}/inventory", headers=h, json=size))
            item = next(x for x in (await c.get(f"{API}/projects/{pid}", headers=h)).json()["inventory"] if x["id"] == iid)
            if item["dimensions_cm"] is None or item["condition"] != "clean":
                lost.append({"round": i, "dims": item["dimensions_cm"], "condition": item["condition"]})
    return lost


def test_concurrent_edits_to_one_project_are_not_lost(client):  # `client` runs the app lifespan (DB init)
    assert asyncio.run(_race(15)) == []
