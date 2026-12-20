# ReCraft Spatial: architecture decision record

Status: accepted at Milestone 0 (2026-12-19). Later milestones may amend a decision; when one does, the change is written here with the reason.

## 1. Context

- Hackathon: Arbiter Hacks V1, **Theme Track (Rethinking Waste)**. Rubric: waste impact 35%, technical execution 25%, feasibility 20%, demo 20%.
- **Deadline: Dec 21, 2026 00:00 EST (= Dec 20, 9:00 PM PST)**, checked on the Devpost page on 2026-12-19 at 17:35 EST. That leaves about 30 hours.
- Required submission items: a public repo, a demo video of 2 to 3 minutes on YouTube or Vimeo, a written description, and the Theme paragraph (the waste problem and how to measure whether it worked). Without the repo or the video, a submission is ineligible.
- Budget: $0. Only free and local resources.

## 2. Environment inspected (Milestone 0)

| Item | Found | Consequence |
|---|---|---|
| OS | Windows 11 Home 26300 | Git Bash plus PowerShell. Smart App Control can block venv `.exe` shims, so run `python -m ...` |
| CPU / RAM | Ryzen 9 9955HX, 31 GB | Enough for local inference and dev servers |
| GPU | RTX 5070 Laptop, 8 GB, driver 582.05 (Blackwell, sm_120) | Torch needs **CUDA 12.8+ wheels** (cu128 index). Stable wheels without cu128 will not use the GPU |
| Disk | 137 GB free on C: | Torch plus models (about 4 GB) fit |
| Node | fnm Node 24.22.2 plus pnpm 12.16 (tool shells only); system Node 26.13 on the user's PATH | Use **npm** so both the tool shells and the user's own PowerShell work |
| Python | 3.12.7 via `py`; `uv` 0.13.7 | Backend venv made with uv. torch, transformers, fastapi and PIL are not installed yet |
| Docker | 29.9.2 | Not needed for the core app; possible deploy packaging |
| Ollama | qwen2.5 1.5b/7b, llama3.1 8b | Optional only. No P0 feature depends on an LLM |
| ffmpeg | 9.1 | Available for assembling the demo video |
| Blender | not installed | Not needed: GLB comes from three.js GLTFExporter |
| HF cache | `google/siglip-base-patch16-224` already cached; no HF token file | Public models download without a token. No login is needed for this plan |
| Kaggle | no `~/.kaggle` and not signed in to the built-in browser | Not needed: no Kaggle dataset is on the critical path |
| Browsers | Built-in browser pane, Claude in Chrome, Playwright (npm) | Playwright for E2E. The browser pane is used to verify sources |

## 3. Decisions

### ADR-01: Modular monolith, two deployables
A Next.js frontend plus one FastAPI backend, with SQLite on disk. No Redis, queues or microservices. Domain services are plain Python modules behind the API layer: vision, inventory, safety, design, optimization, spatial, recycling and evaluation.

### ADR-02: Frontend stack (versions checked on npm, 2026-12-19)
Next.js 16.5 (App Router), React 19.3, TypeScript strict, Tailwind 4.3, three 0.187, @react-three/fiber 9.8 plus drei 10.7 (fiber requires React >=19 and <19.4, so pin React 19.3.x), @google/model-viewer 4.4, zustand 5. Tests use Vitest and Playwright.
TypeScript 7.x (native compiler) is now `latest`. If Next 16 tooling breaks with it, pin `typescript@~5.9` (risk R9).

### ADR-03: Backend stack (versions checked on PyPI)
Python 3.12, FastAPI 0.168, Pydantic 2.14, SQLAlchemy 2.1 with SQLite, Pillow 13, NumPy 2.5, python-multipart, slowapi for rate limits, and pytest.
OpenCV is left out until a concrete need appears; Pillow handles decoding, EXIF transpose, stripping and resizing.
The vision stack (torch, transformers) is an **optional dependency group**, so the core domain and its tests install and run without it.

### ADR-04: Vision uses a pretrained open-vocabulary detector, no training
- Detector: **OWLv2** (`google/owlv2-base-patch16-ensemble`, Apache-2.0, `zero-shot-object-detection`) through transformers. It takes a fixed household-waste vocabulary as text queries (plastic bottle, cardboard box, glass jar, metal can, battery, paper, textile, food scraps and so on) and returns real boxes for several objects at once.
- Material: a deterministic label-to-material map. Optionally, a SigLIP zero-shot check on each crop (`google/siglip-base-patch16-224`, Apache-2.0, already cached) marks disagreements as `requires_confirmation`.
- Fallback if OWLv2 is too slow or unavailable: **Grounding DINO tiny** (`IDEA-Research/grounding-dino-tiny`, Apache-2.0).
- Rejected: the Ultralytics waste checkpoints on HF. They have no stated license, YOLO is AGPL, and they are trained on litter, not indoor household items. Training on TACO or Kaggle was also rejected: about 30 hours is not enough to train and validate honestly, and a pretrained detector with documented limits is what the brief asks for.
- Box convention: normalized `[x_min, y_min, x_max, y_max]` in 0..1, origin at the top-left of the EXIF-corrected image.
- If no detector is available, the API says so. The UI then offers manual item entry, and DEMO_MODE fixtures are clearly labelled as such.

### ADR-05: Deterministic core, LLM optional
Safety, allocation, fit and recycling rules are pure functions. They are the only gate between candidates and the user. No P0 path calls an LLM. If time allows, a local Ollama model may write the flavour text of a description, and its output never changes feasibility.

### ADR-06: Circular Design Compiler uses constrained enumeration
- Recipe library: versioned JSON in `shared/recipes/`, five families (see §5).
- Each recipe has parameters (module count, layout, orientation). The compiler enumerates recipe × parameters × assignments of inventory items. Household inventories are small (fewer than 30 items), so exhaustive search stays well under 10k combinations. OR-Tools is not justified.
- Hard constraints run in order: safety, inventory quantity, dimensions, tools, spatial fit. A candidate that fails any of them is rejected with a reason.
- Soft score: a weighted sum of items reused, purchases, goal match, leftovers and build simplicity. The weights are documented and tested.
- Allocation invariant, checked in code and tests: `available = allocated + remaining`, with every term ≥ 0.

### ADR-07: 3D via DesignSpec, units in cm then m
The backend emits `DesignSpec v1` in centimetres. The frontend geometry factory converts to metres in exactly one tested function. Every part carries its `source_object_id`. The model's bounding box is computed from the geometry and checked against the spec's `dimensions_cm`, so a mismatch fails a test. GLB is exported client-side with GLTFExporter.

### ADR-08: Spatial fit and adaptive redesign live in the backend
The spatial engine checks width, depth and height, plus clearance, for 0° and 90° rotation. When a check fails, the compiler re-runs with that SpatialConstraint as a hard limit. The options it tries are fewer modules, another layout, rotation, or another recipe. It then regenerates the DesignSpec and allocation. The model is never scaled visually. If nothing fits, it returns an explicit "no feasible design".

### ADR-09: AR is progressive
- Mode A: three.js WebXR `immersive-ar` with `hit-test`, for Android Chrome with ARCore. It needs HTTPS.
- Mode B: model-viewer with the GLB (Android Scene Viewer). iOS Quick Look is offered only after model-viewer's USDZ output has been tested on a device. Until then it is labelled untested.
- Mode C: an interactive 3D room preview labelled **"3D Room Preview - AR Not Available"**.
- Fit is computed from dimensions the user confirmed, never from the camera.

### ADR-10: Recycling rules are curated records
Records go in `shared/recycling-policies/` (NYC DSNY, Jersey City). Each record has jurisdiction, material, condition, stream, preparation, official URL, date verified and exceptions. They are collected by reading the official pages in a browser: `nyc.gov` returns 403 to curl. A missing rule returns "Local guidance unavailable". There is no LLM fallback.

### ADR-11: Persistence
SQLite via SQLAlchemy. Project state is versioned: editing the inventory or the constraints bumps `plan_version` and marks older designs `stale`. There are no user accounts. Projects use unguessable UUIDv4 IDs plus a per-project secret token returned at creation. That token is required for reads and writes, which prevents arbitrary ID access.

### ADR-12: Deployment (free)
- Frontend: Vercel Hobby (HTTPS, which WebXR requires). The user already deploys DocFlow there.
- Backend: a Hugging Face Space (Docker, free CPU tier, HTTPS) running FastAPI plus CPU torch. Fallback: Oracle Always Free VM.
- Both need actions in the user's own accounts at Milestone 10, which they confirm first.
- Local dev ports: frontend **3600**, backend **8600**. Ports 3000, 3100-3300, 3500, 4000, 8000, 8080 and 8500 are taken by other projects. This is re-checked in M1.

## 4. Dependency strategy
- Pin exact versions in `package-lock.json` and in `uv.lock` or `requirements*.txt`.
- Backend groups: `core` (API and domain), `vision` (torch, transformers), `dev` (pytest, ruff).
- Local GPU install: torch from `https://download.pytorch.org/whl/cu128`. Deploy image: CPU wheels.
- Model weights download on first use into the HF cache and are never committed.
- No paid APIs. No external calls except to the HF model hub, at load time only.

## 5. MVP scope

**In (P0):** image upload (file or phone camera input), secure validation, OWLv2 multi-object detection, editable inventory with provenance, deterministic safety gate, five recipe families, constrained compiler with allocation table, DesignSpec, three.js studio, surface-dimension input, fit check, adaptive redesign (desk organizer and stationery holder families), leftover dispositions, NYC and Jersey City guidance with sources, DEMO_MODE, the end-to-end scenario.

**P1 (if P0 is green):** Android WebXR placement, GLB export plus model-viewer, several ranked candidates (comes almost free from the compiler), save and restore via SQLite, evaluation dashboard, build confirmation.

**Out:** all of P2: room reconstruction, furniture segmentation, native ARCore depth, RoomPlan, AR assembly overlays, generative 3D, CO2 estimates, accounts, marketplace.

Recipe families: (1) cardboard desk organizer, (2) clean-jar storage set, (3) modular can and bottle stationery holder, (4) tabletop planter container (non-food, no drainage cutting), (5) lightweight cardboard shelf insert (non-load-bearing).

## 6. Data strategy
See `DATASETS.md`. In short: no training data is needed. Evaluation uses (a) a small fixture set of photos the user takes of real household waste, labelled by hand with boxes, which also serves as the demo sample, and (b) optionally a small TACO subset evaluated locally and not committed. Precision and recall are reported at IoU 0.5 on these sets, and are never described as classification accuracy.

## 7. Risk register

| # | Risk | Likelihood / impact | Mitigation |
|---|---|---|---|
| R1 | **Schedule: about 30 h to the deadline for 11 gated milestones, and FraudVoice is due Dec 20 10:30 EST** | High / Critical | Compressed gate plan (§8). P0 before P1. Video and Devpost time reserved for the user |
| R2 | Blackwell GPU needs cu128 torch | Medium / Low | cu128 index. CPU inference is an acceptable fallback |
| R3 | OWLv2 CPU latency on the free host (expected several seconds per image) | Medium / Medium | Measure in M3. Resize to 960 px. Grounding DINO tiny fallback. Clear loading state |
| R4 | Zero-shot accuracy on cluttered household scenes | Medium / Medium | Mandatory correction UI. Report measured precision and recall honestly |
| R5 | No ARCore Android phone available to test | Unknown / Medium | Mode C fallback. Report the blocker honestly in M7 |
| R6 | iOS Quick Look USDZ untested | High / Low | Not advertised unless verified |
| R7 | Municipal pages block scripts (NYC 403) | High / Low | Curate by reading in a browser. Store URL and verification date |
| R8 | Third-party image licences (TACO Flickr, Kaggle "© original authors") | Medium / Medium | Commit no dataset images. Demo uses the user's own photos |
| R9 | TypeScript 7 or Next 16 incompatibility | Low / Low | Pin TS 5.9 if the build fails |
| R10 | Port clashes with other local stacks | Low / Low | 3600 and 8600, checked at M1 |
| R11 | Free-tier cold starts during judging | Medium / Medium | DEMO_MODE path works without the detector. README notes the warm-up |

## 8. Milestone plan (timeboxed to the deadline)

The original 11 milestones still apply, each with a hard timebox. **Decision (2026-12-19): the user chose to merge them as shown in the last column, giving 7 stops.** Each stop still runs its tests, updates the status file and waits for NEXT.

| Gate | Scope | Timebox | Proposed merge |
|---|---|---|---|
| M1 | Foundation: Next app shell, FastAPI, health, SQLite, CORS, tests | 1.5 h | M1+M2 |
| M2 | Inventory, safety, allocation, recipes, recycling records, demo inventory | 3 h | ↑ |
| M3 | Vision: secure upload, OWLv2, item cards and boxes, correction | 3 h | alone |
| M4 | Circular Design Compiler plus ranked cards and instructions | 3 h | alone |
| M5 | DesignSpec, three.js geometry, studio, GLB | 3 h | M5+M6 |
| M6 | Spatial fit, adaptive redesign, room preview | 2.5 h | ↑ |
| M7 | WebXR and model-viewer AR, fallback | 1.5 h | M7+M8 |
| M8 | Full workflow wiring, responsive, error states | 2 h | ↑ |
| M9 | Tests, lint, types, security, evaluation run | 2 h | alone |
| M10 | Deploy (Vercel plus HF Space), screenshots, demo script | 2 h | M10+M11 |
| M11 | Devpost copy and checklist (the user records the video and submits) | 1 h | ↑ |

That is about 24.5 h of build time, leaving about 5 h of slack before the deadline for the video, the upload and the submission.

## 9. As built (2026-12-19): changes to the decisions above

| ADR | Planned | Built | Why |
|---|---|---|---|
| 02 | three 0.187 | **three 0.183.2** | `@google/model-viewer` 4.4 has a peer dependency on three ^0.183 |
| 03 | slowapi rate limits | Own `HardeningMiddleware` (`backend/app/core/security.py`) | One middleware handles body limits, rate limits, security headers and request IDs; there is no extra dependency |
| 04 | Optional SigLIP material check | **Not built** | Material comes from the label map, and the user confirms it. The TACO evaluation shows glass vs plastic is the main confusion, so the UI asks for confirmation instead |
| 06 | Recipes as JSON in `shared/recipes/` | Python modules (`backend/app/services/design/recipes.py`) | Each recipe needs geometry code (part placement), not just data. Parameters are still declared as a grid per recipe |
| 07 | — | The compiler re-centres every design (`recentre`), and the independent validator checks the frame | A frontend test found mixed-diameter rows 0.25 cm off-centre |
| 09b | (added 2026-12-20) | **Own WebXR session** for the room scan and placement (`lib/xrsession.ts`): optional `plane-detection`, `hit-test`, `local-floor`, `dom-overlay`. Planes → measured surfaces (`lib/roomscan.ts`, unit-tested); placement snaps to a re-detected plane that matches the recommended spot. model-viewer stays as quick AR | Plane detection is the only browser API that measures walls/tables; no video frames leave the device. Untested on a phone |
| 09 | three.js WebXR session + model-viewer | **model-viewer only**: `ar-modes="webxr quick-look"`, `ar-scale="fixed"` | model-viewer's WebXR mode already does hit-test placement. Scene Viewer cannot load blob: GLBs (generated in the browser), so it is left out. iOS Quick Look is offered by model-viewer but not tested on a device |
| 12 | — | Dockerfile at the repo root (CPU torch, weights baked in, port 7860) | Ready for a Hugging Face Docker Space. Not deployed (needs owner approval) |

Data flow: photo → `/analyze` (validation, metadata strip, OWLv2, NMS) → inventory items (`model_predicted`) → user edits (`user_corrected` / `user_confirmed`) → safety gate → compiler (recipes × parameter grid × units) → DesignSpec (cm) → three.js (m) → fit / redesign → build confirmation → waste plan (curated municipal rules).
