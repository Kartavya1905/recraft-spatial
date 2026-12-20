"""Versioned REST API (v1). Every project-scoped route requires the X-Project-Token header."""
from __future__ import annotations

import asyncio
import time
import uuid
from pathlib import Path

from fastapi import APIRouter, File, Header, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from app.core.catalog import FINISHES, GOALS, LABELS, SUPPLIES, TOOLS
from app.core.config import settings
from app.schemas.design import (
    DesignCandidate, PlacementEvaluation, PlacementRecommendation, RedesignResult, Rejection, RoomPlan, RoomPlanEntry,
)
from app.schemas.inventory import Material, SafetyFlag
from app.schemas.project import (
    ConfirmBuildRequest, ContextUpdate, DemoRequest, FitRequest, GenerateRequest, ImageAnalysis, InventoryPatch,
    ProjectState, BuildConfirmation, RestyleRequest, RoomPlanRequest, now,
)
from app.services import projects as svc
from app.services.design.compiler import RestyleError, compile_designs, redesign, restyle
from app.services.design.recipes import RECIPES
from app.services.evaluation.scenarios import evaluation_summary
from app.services.inventory.service import apply_patch, merge_detections
from app.services.recycling.policies import WastePlan, build_waste_plan, load_jurisdictions
from app.services.safety.rules import apply_safety
from app.services.spatial.fit import evaluate_fit
from app.services.spatial.placement import recommend
from app.services.vision.detector import detector, to_items
from app.services.vision.image_io import ImageRejected, load_clean_image, resize_for_inference

router = APIRouter(prefix="/api/v1")
SAMPLES_DIR = Path(settings.demo_dir) / "samples"


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str):
        self.status, self.code, self.message = status, code, message


def _load(pid: str, token: str | None) -> ProjectState:
    try:
        uuid.UUID(pid)
    except ValueError:
        raise ApiError(404, "PROJECT_NOT_FOUND", "Project not found.") from None
    try:
        return svc.load(pid, token)
    except svc.NotFound:
        raise ApiError(404, "PROJECT_NOT_FOUND", "Project not found.") from None


def _design(state: ProjectState, did: str) -> DesignCandidate:
    try:
        return svc.get_design(state, did)
    except svc.NotFound:
        raise ApiError(404, "DESIGN_NOT_FOUND", "Design not found in this project.") from None


# ----------------------------------------------------------------------------- meta

@router.get("/health")
def health() -> dict:
    return {"status": "ok", "version": settings.app_version, "demo_mode": settings.demo_mode,
            "vision": detector.status(), "time": now()}


@router.get("/catalog")
def catalog() -> dict:
    return {
        "materials": [m.value for m in Material],
        "labels": [{"label": i.label, "display_name": i.display_name, "material": i.material.value,
                    "typical_dimensions_cm": i.typical.model_dump() if i.typical else None,
                    "hazard": i.hazard} for i in LABELS.values()],
        "recipes": [{"type": r.type, "name": r.name, "summary": r.summary, "supports_redesign": r.supports_redesign,
                     "preferred_surfaces": list(r.preferred_surfaces), "mount": r.mount,
                     "decorative": r.decorative} for r in RECIPES.values()],
        "finishes": [{"key": k, "name": v["name"], "color": v["color"], "supply": v["supply"]}
                     for k, v in FINISHES.items()],
        "goals": [{"key": k, "label": v} for k, v in GOALS.items()],
        "tools": [{"key": k, "label": v} for k, v in TOOLS.items()],
        "supplies": [{"key": k, "label": v} for k, v in {**SUPPLIES, "plant_cutting": "Small plant or cutting"}.items()],
        "jurisdictions": [{"id": j.jurisdiction_id, "name": j.name, "verified_on": j.verified_on,
                           "authority": j.authority} for j in load_jurisdictions().values()],
        "demo_scenarios": [{"id": k, "title": v["title"], "note": v["note"]} for k, v in svc.demo_scenarios().items()],
        "samples": sorted(p.name for p in SAMPLES_DIR.glob("*.jpg")) if SAMPLES_DIR.exists() else [],
    }


@router.get("/demo/samples/{name}")
def sample_image(name: str):
    allowed = {p.name: p for p in SAMPLES_DIR.glob("*.jpg")} if SAMPLES_DIR.exists() else {}
    if name not in allowed:
        raise ApiError(404, "SAMPLE_NOT_FOUND", "Sample not found.")
    return FileResponse(allowed[name], media_type="image/jpeg")


# ----------------------------------------------------------------------------- projects

class CreateResponse(BaseModel):
    project_id: str
    token: str = Field(description="Secret project token. Send as X-Project-Token. Shown once.")
    project: ProjectState


@router.post("/projects", status_code=201, response_model=CreateResponse)
def create_project() -> CreateResponse:
    state, token = svc.create_project()
    return CreateResponse(project_id=state.project_id, token=token, project=state)


@router.get("/projects/{pid}", response_model=ProjectState)
def get_project(pid: str, x_project_token: str | None = Header(default=None)) -> ProjectState:
    return _load(pid, x_project_token)


@router.put("/projects/{pid}/context", response_model=ProjectState)
def put_context(pid: str, body: ContextUpdate, x_project_token: str | None = Header(default=None)) -> ProjectState:
    state = _load(pid, x_project_token)
    try:
        svc.update_context(state, body)
    except svc.BadRequest as e:
        raise ApiError(422, e.code, e.message) from None
    return svc.save(state)


@router.patch("/projects/{pid}/inventory", response_model=ProjectState)
def patch_inventory(pid: str, body: InventoryPatch, x_project_token: str | None = Header(default=None)) -> ProjectState:
    from app.services.inventory.service import InventoryError
    state = _load(pid, x_project_token)
    try:
        apply_patch(state, body)
    except InventoryError as e:
        raise ApiError(404 if e.code == "ITEM_NOT_FOUND" else 422, e.code, e.message) from None
    return svc.save(state)


@router.post("/projects/{pid}/demo-scenario", response_model=ProjectState)
def demo_scenario(pid: str, body: DemoRequest, x_project_token: str | None = Header(default=None)) -> ProjectState:
    if not settings.demo_mode:
        raise ApiError(403, "DEMO_DISABLED", "Demo scenarios are disabled on this server.")
    state = _load(pid, x_project_token)
    try:
        svc.load_demo(state, body.scenario_id)
    except svc.BadRequest as e:
        raise ApiError(422, e.code, e.message) from None
    state.analyses.append(ImageAnalysis(analysis_id=uuid.uuid4().hex[:12], source="demo_fixture", model=None,
                                        width=0, height=0, inference_ms=None, detections=len(state.inventory),
                                        created_at=now(), note=svc.demo_scenarios()[body.scenario_id]["note"]))
    return svc.save(state)


# ----------------------------------------------------------------------------- vision

class AnalysisResponse(BaseModel):
    analysis: ImageAnalysis
    project: ProjectState


async def _run_vision(state: ProjectState, data: bytes, note: str | None) -> AnalysisResponse:
    try:
        clean = load_clean_image(data)
    except ImageRejected as e:
        raise ApiError(415 if e.code == "UNSUPPORTED_TYPE" else 422, e.code, e.message) from None
    if not detector.status()["available"]:
        raise ApiError(503, "VISION_UNAVAILABLE", "The detector is not available on this server. "
                                                  "Add items manually or load the demo inventory.")
    img = resize_for_inference(clean.image)
    t0 = time.perf_counter()
    try:
        dets = await asyncio.wait_for(run_in_threadpool(detector.detect, img), timeout=settings.vision_timeout_s)
    except asyncio.TimeoutError:
        raise ApiError(504, "VISION_TIMEOUT", "Detection took too long. Try a smaller photo.") from None
    except Exception:
        raise ApiError(503, "VISION_FAILED", "The detector failed on this image. Add items manually.") from None
    ms = int((time.perf_counter() - t0) * 1000)
    w, h = clean.width, clean.height
    del clean, img  # image pixels are discarded; nothing is written to disk
    items = to_items(dets)
    merge_detections(state, items)
    analysis = ImageAnalysis(analysis_id=uuid.uuid4().hex[:12], source="vision_model", model=settings.vision_model,
                             width=w, height=h, inference_ms=ms, detections=len(dets), groups=len(items), created_at=now(), note=note)
    return AnalysisResponse(analysis=analysis, project=state)


@router.post("/projects/{pid}/analyze", response_model=AnalysisResponse)
async def analyze(pid: str, image: UploadFile = File(...),
                  x_project_token: str | None = Header(default=None)) -> AnalysisResponse:
    state = _load(pid, x_project_token)
    data = await image.read(settings.max_upload_bytes + 1)
    await image.close()
    if len(data) > settings.max_upload_bytes:
        raise ApiError(413, "FILE_TOO_LARGE", "Image is too large.")
    res = await _run_vision(state, data, None)
    state.analyses.append(res.analysis)
    state.analyses = state.analyses[-10:]
    svc.save(state)
    return res


class SampleRequest(BaseModel):
    sample: str = Field(pattern=r"^[a-z0-9\-]{1,40}\.jpg$")


@router.post("/projects/{pid}/analyze-sample", response_model=AnalysisResponse)
async def analyze_sample(pid: str, body: SampleRequest, x_project_token: str | None = Header(default=None)):
    state = _load(pid, x_project_token)
    allowed = {p.name: p for p in SAMPLES_DIR.glob("*.jpg")} if SAMPLES_DIR.exists() else {}
    if body.sample not in allowed:
        raise ApiError(404, "SAMPLE_NOT_FOUND", "Sample not found.")
    data = allowed[body.sample].read_bytes()
    res = await _run_vision(state, data, f"Live detection on bundled sample photo '{body.sample}'.")
    state.analyses.append(res.analysis)
    state.analyses = state.analyses[-10:]
    svc.save(state)
    return res


# ----------------------------------------------------------------------------- safety & design

class SafetyReport(BaseModel):
    items: list[dict]
    eligible: int
    requires_confirmation: int
    blocked: int


@router.post("/projects/{pid}/safety-check", response_model=SafetyReport)
def safety_check(pid: str, x_project_token: str | None = Header(default=None)) -> SafetyReport:
    state = _load(pid, x_project_token)
    state.inventory = apply_safety(state.inventory)
    svc.save(state)
    rows = [{"id": i.id, "display_name": i.display_name, "reuse_status": i.reuse_status,
             "safety_flags": [SafetyFlag.model_validate(f).model_dump() for f in i.safety_flags]} for i in state.inventory]
    c = {s: sum(1 for i in state.inventory if i.reuse_status == s) for s in ("eligible", "requires_confirmation", "blocked")}
    return SafetyReport(items=rows, **c)


class GenerateResponse(BaseModel):
    plan_version: int
    candidates: list[DesignCandidate]
    rejections: list[Rejection]
    constraint_surface_id: str | None


@router.post("/projects/{pid}/designs/generate", response_model=GenerateResponse)
def generate(pid: str, body: GenerateRequest, x_project_token: str | None = Header(default=None)) -> GenerateResponse:
    state = _load(pid, x_project_token)
    state.inventory = apply_safety(state.inventory)
    constraint = None
    if body.surface_id:
        try:
            constraint = svc.surface(state, body.surface_id, None)
        except svc.BadRequest as e:
            raise ApiError(422, e.code, e.message) from None
    cands, rej = compile_designs(state.inventory, svc.context(state), constraint, body.max_candidates)
    svc.store_designs(state, cands)
    state.rejections = rej
    svc.save(state)
    return GenerateResponse(plan_version=state.plan_version, candidates=cands, rejections=rej,
                            constraint_surface_id=body.surface_id)


@router.get("/projects/{pid}/designs/{did}", response_model=DesignCandidate)
def get_design(pid: str, did: str, x_project_token: str | None = Header(default=None)) -> DesignCandidate:
    return _design(_load(pid, x_project_token), did)


@router.post("/projects/{pid}/designs/{did}/select", response_model=ProjectState)
def select_design(pid: str, did: str, x_project_token: str | None = Header(default=None)) -> ProjectState:
    state = _load(pid, x_project_token)
    d = _design(state, did)
    if d.status == "stale":
        raise ApiError(409, "DESIGN_STALE", "This design was made from an older inventory. Generate again.")
    state.selected_design_id = did
    return svc.save(state)


class FitResponse(BaseModel):
    evaluation: PlacementEvaluation
    ranking: list[PlacementEvaluation]


@router.post("/projects/{pid}/designs/{did}/evaluate-fit", response_model=FitResponse)
def evaluate(pid: str, did: str, body: FitRequest, x_project_token: str | None = Header(default=None)) -> FitResponse:
    state = _load(pid, x_project_token)
    d = _design(state, did)
    r = RECIPES[d.recipe_type]
    try:
        c = svc.surface(state, body.surface_id, body.constraint)
    except svc.BadRequest as e:
        raise ApiError(422, e.code, e.message) from None
    ev = evaluate_fit(d.design_id, d.spec.dimensions_cm, c, r.type, r.preferred_surfaces)
    ranking = sorted((evaluate_fit(d.design_id, d.spec.dimensions_cm, s, r.type, r.preferred_surfaces)
                      for s in state.surfaces), key=lambda e: (-e.fits, -e.score))
    return FitResponse(evaluation=ev, ranking=ranking)


@router.post("/projects/{pid}/designs/{did}/redesign", response_model=RedesignResult)
def do_redesign(pid: str, did: str, body: FitRequest, x_project_token: str | None = Header(default=None)):
    state = _load(pid, x_project_token)
    d = _design(state, did)
    if d.status == "stale":
        raise ApiError(409, "DESIGN_STALE", "This design was made from an older inventory. Generate again.")
    try:
        c = svc.surface(state, body.surface_id, body.constraint)
    except svc.BadRequest as e:
        raise ApiError(422, e.code, e.message) from None
    res = redesign(d, state.inventory, svc.context(state), c)
    if res.design is not None:
        svc.store_designs(state, [res.design])
        state.selected_design_id = res.design.design_id
        svc.save(state)
    return res


@router.post("/projects/{pid}/designs/{did}/restyle", response_model=DesignCandidate)
def do_restyle(pid: str, did: str, body: RestyleRequest, x_project_token: str | None = Header(default=None)):
    state = _load(pid, x_project_token)
    d = _design(state, did)
    if d.status == "stale":
        raise ApiError(409, "DESIGN_STALE", "This design was made from an older inventory. Generate again.")
    try:
        new = restyle(d, state.inventory, svc.context(state), body.finish)
    except RestyleError as e:
        raise ApiError(422, "RESTYLE_FAILED", str(e)) from None
    svc.store_designs(state, [new])
    if state.selected_design_id == did:
        state.selected_design_id = new.design_id
    svc.save(state)
    return new


@router.post("/projects/{pid}/designs/{did}/recommend-placement", response_model=list[PlacementRecommendation])
def recommend_placement(pid: str, did: str, x_project_token: str | None = Header(default=None)):
    state = _load(pid, x_project_token)
    d = _design(state, did)
    return recommend(d, state.surfaces)


@router.post("/projects/{pid}/room-plan", response_model=RoomPlan)
def room_plan(pid: str, body: RoomPlanRequest, x_project_token: str | None = Header(default=None)) -> RoomPlan:
    """Best decorations for the captured room: designs from the user's materials, each paired with its best spot."""
    state = _load(pid, x_project_token)
    if not state.surfaces:
        raise ApiError(422, "NO_SURFACES", "Capture your room or add at least one surface first.")
    goal = body.goal or "decorate_room"
    if goal not in GOALS:
        raise ApiError(422, "UNKNOWN_GOAL", "Unknown design goal.")
    state.inventory = apply_safety(state.inventory)
    if goal != state.goal:
        # Keep the project's goal in step with the plan, so later restyles and redesigns score the same way.
        state.goal = goal
        svc.mark_plan_changed(state)
    ctx = svc.context(state)
    cands, rej = compile_designs(state.inventory, ctx, None, max_candidates=12)
    entries: list[RoomPlanEntry] = []
    redesign_budget = 3
    seen: set[str] = set()
    for c in cands:
        recs = recommend(c, state.surfaces)
        best = recs[0] if recs and recs[0].fits else None
        if best is None and redesign_budget > 0:
            compat = [r for r in recs if r.compatible]
            if compat:
                redesign_budget -= 1
                target = next(s for s in state.surfaces if s.surface_id == compat[0].surface_id)
                res = redesign(c, state.inventory, ctx, target)
                if res.design is not None:
                    c = res.design
                    recs = recommend(c, state.surfaces)
                    best = recs[0] if recs and recs[0].fits else None
        if c.design_id in seen:
            continue
        seen.add(c.design_id)
        combined = round(0.5 * c.score.total + 0.5 * (best.score if best else 0.0), 1)
        entries.append(RoomPlanEntry(design=c, best=best, alternatives=[r for r in recs if r is not best][:4],
                                     combined_score=combined))
    entries.sort(key=lambda e: (e.best is None, -e.combined_score, e.design.design_id))
    # Variety first: the best entry of each kind of design, then the runners-up.
    firsts, rest, kinds = [], [], set()
    for e in entries:
        (rest if e.design.recipe_type in kinds else firsts).append(e)
        kinds.add(e.design.recipe_type)
    entries = (firsts + rest)[:body.max_designs]
    svc.store_designs(state, [e.design for e in entries])
    state.rejections = rej
    svc.save(state)
    placed = sum(1 for e in entries if e.best)
    msg = (f"{placed} of {len(entries)} designs have a spot in your room where they fit." if entries
           else "No design can be built from your confirmed materials yet.")
    return RoomPlan(goal=goal, surfaces_considered=len(state.surfaces), entries=entries, rejections=rej, message=msg)


# ----------------------------------------------------------------------------- waste & build

@router.post("/projects/{pid}/waste-plan", response_model=WastePlan)
def waste_plan(pid: str, x_project_token: str | None = Header(default=None)) -> WastePlan:
    state = _load(pid, x_project_token)
    design = state.designs.get(state.selected_design_id or "")
    if design is not None and design.status == "stale":
        design = None
    return build_waste_plan(state.inventory, state.jurisdiction_id, design, svc.reuse_ideas(state, design))


@router.post("/projects/{pid}/confirm-build", response_model=ProjectState)
def confirm_build(pid: str, body: ConfirmBuildRequest, x_project_token: str | None = Header(default=None)):
    state = _load(pid, x_project_token)
    d = _design(state, body.design_id)
    if d.status == "stale":
        raise ApiError(409, "DESIGN_STALE", "Confirm the build of a current design.")
    if any(b.design_id == d.design_id for b in state.builds):
        raise ApiError(409, "ALREADY_CONFIRMED", "This build is already confirmed.")
    state.builds.append(BuildConfirmation(design_id=d.design_id, design_name=d.name, confirmed_at=now(),
                                          units_reused=sum(r.allocated_quantity for r in d.allocation),
                                          note=body.note))
    return svc.save(state)


@router.get("/evaluation/summary")
def eval_summary() -> dict:
    return evaluation_summary()
