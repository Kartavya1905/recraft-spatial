"""ReCraft Spatial API on a free Hugging Face Space (Gradio SDK, ZeroGPU hardware).

Free personal accounts can no longer create Docker or CPU Spaces, so this file serves the same
FastAPI backend from a Gradio-SDK Space. On start it downloads a pinned commit of the public
GitHub repo, imports the unchanged backend, and mounts a small Gradio page at "/".
OWLv2 runs on the CPU: no GPU quota is used. No secrets are needed.
"""
from __future__ import annotations

import io
import os
import shutil
import sys
import tarfile
import urllib.request
from pathlib import Path

import spaces  # must be imported before torch on ZeroGPU

REPO = "Kartavya1905/recraft-spatial"
REF = "85a92d3a197fa28583abb8d6792b085dcb06e947"
HERE = Path(__file__).resolve().parent
SRC = HERE / "src"


def fetch_source() -> None:
    marker = SRC / ".ref"
    if marker.exists() and marker.read_text() == REF:
        return
    shutil.rmtree(SRC, ignore_errors=True)
    url = f"https://codeload.github.com/{REPO}/tar.gz/{REF}"
    data = urllib.request.urlopen(url, timeout=120).read()  # noqa: S310 - fixed https URL
    tmp = HERE / "_extract"
    shutil.rmtree(tmp, ignore_errors=True)
    with tarfile.open(fileobj=io.BytesIO(data)) as t:
        root = t.getnames()[0].split("/")[0]
        t.extractall(tmp, filter="data")
    shutil.move(str(tmp / root), str(SRC))
    shutil.rmtree(tmp, ignore_errors=True)
    marker.write_text(REF)


fetch_source()
os.environ.setdefault("APP_ENV", "production")
os.environ.setdefault("TRUST_PROXY", "true")
os.environ.setdefault("VISION_DEVICE", "cpu")
os.environ.setdefault("CORS_ORIGINS", "http://localhost:3600")
os.environ.setdefault("GRADIO_ANALYTICS_ENABLED", "False")
os.environ["GRADIO_SSR_MODE"] = "False"  # SSR starts a Node server that takes port 7860 on Spaces
sys.path.insert(0, str(SRC / "backend"))

import gradio as gr  # noqa: E402
import uvicorn  # noqa: E402
from app.main import app as api  # noqa: E402  (the backend package is named "app")


@spaces.GPU(duration=10)
def zerogpu_probe() -> str:
    """Never called. ZeroGPU Spaces must define one GPU function at startup; detection runs on CPU."""
    return "ok"


with gr.Blocks(title="ReCraft Spatial API") as demo:
    gr.Markdown(
        "# ReCraft Spatial API\n"
        "Backend for [ReCraft Spatial](https://github.com/Kartavya1905/recraft-spatial). "
        "Health check: `/api/v1/health`."
    )

app = gr.mount_gradio_app(api, demo, path="/", ssr_mode=False)

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=7860, proxy_headers=True, forwarded_allow_ips="*")  # noqa: S104
