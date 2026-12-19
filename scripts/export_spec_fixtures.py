"""Export one real DesignSpec per recipe (from the demo scene) for the frontend geometry tests.

Run from the repo root:  backend/.venv/Scripts/python.exe scripts/export_spec_fixtures.py
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.services.design.compiler import DesignContext, compile_designs  # noqa: E402
from app.services.projects import load_demo  # noqa: E402
from app.schemas.project import ProjectState  # noqa: E402
from app.services.safety.rules import apply_safety  # noqa: E402


def main() -> None:
    ts = "2026-12-19T00:00:00Z"
    state = ProjectState(project_id="00000000-0000-4000-8000-000000000000", created_at=ts, updated_at=ts)
    state = load_demo(state, "desk_scene")
    inv = apply_safety(state.inventory)
    specs: dict[str, dict] = {}
    for goal in ("organize_desk", "plant_holder", "organize_kitchen", "storage_box"):
        ctx = DesignContext(goal=goal, tools=state.tools, supplies=state.supplies)
        cands, _ = compile_designs(inv, ctx, None)
        for c in cands:
            specs.setdefault(c.recipe_type, c.spec.model_dump(mode="json"))
    out = ROOT / "frontend" / "tests" / "fixtures" / "specs.json"
    out.write_text(json.dumps(specs, indent=1), encoding="utf-8")
    print(f"wrote {len(specs)} specs -> {out.relative_to(ROOT)}: {sorted(specs)}")


if __name__ == "__main__":
    main()
