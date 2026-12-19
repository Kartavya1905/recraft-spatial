import os
import tempfile

_tmp = tempfile.mkdtemp(prefix="recraft-test-")
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_tmp}/test.db".replace("\\", "/"))
os.environ.setdefault("VISION_ENABLED", "false")

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.core.security import limiter  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture()
def client():
    limiter.reset()
    with TestClient(app) as c:
        yield c


@pytest.fixture()
def project(client):
    r = client.post("/api/v1/projects")
    assert r.status_code == 201
    body = r.json()
    return body["project_id"], {"X-Project-Token": body["token"]}
