# Milestone status

Deadline: Dec 21, 2026 00:00 EST (Dec 20, 9:00 PM PST).

The original gate plan (merged in pairs, wait for NEXT) was replaced on 2026-12-19 by the owner's autonomous execution directive: run M0-M11 end to end and stop only for critical approvals.

| Milestone | Status | Evidence |
|---|---|---|
| M0 Environment and architecture | PASS | `ARCHITECTURE.md` (§9 "As built"), `DATASETS.md` |
| M1 Foundation | PASS | FastAPI app, SQLite, per-project tokens, Next.js shell; pytest |
| M2 Inventory, safety, sorting | PASS | Editable inventory with provenance; deterministic safety gate; NYC / Jersey City rules with sources; 20/20 disposal cases |
| M3 Computer vision | PASS | OWLv2 zero-shot detection; TACO evaluation: mAP@0.5 0.30, 0.40 s GPU / 8.5 s CPU (`EVALUATION.md` §6) |
| M4 Circular Design Compiler | PASS | 9 parametric recipes (3 decorative), single-bottle variants, finishes, allocation tables; 25/25 scenarios, 74/74 designs valid |
| M5 Parametric 3D | PASS | DesignSpec in cm (rotation-aware bounds), rendered in three.js; Vitest geometry tests |
| M6 Spatial engine | PASS | Surface fit and adaptive redesign; 4/4 redesign cases |
| M7 AR | PASS (desktop only) | model-viewer WebXR / Quick Look with labelled fallback; **not yet tested on a phone** |
| M8 Full workflow | PASS | Playwright E2E 2/2 on the production build |
| M9 Quality, security, evaluation | PASS | ruff, eslint, tsc, npm audit and pip-audit clean; `SECURITY.md`; secret scan clean |
| M10 Deployment and demo | PASS (video pending) | Live: recraft-spatial.vercel.app + HF ZeroGPU Space; E2E 2/2 against production (`DEPLOYMENT.md`); video still to record |
| M12 Room decoration (owner request 2026-12-20) | PASS (desktop) / phone untested | Grouped detections with +/- and size split; Room step: WebXR 360° plane scan, camera 360° capture, manual; room plan + placement recommender + restyle; AR auto-snap placement; E2E 2/2 |
| M13 Real-time spatial awareness (owner request 2026-12-20) | PASS (desktop + mocks) / phone untested | Per-feature WebXR capability report (levels A/B/C), depth-sensing negotiation with fallback, plane-attached anchors, SpatialScene with per-dimension provenance, geometry+semantic surface classification with user confirmation, bounded CPU-depth obstacle check, live reticle placement with rotate/move/reset, in-session fit check + redesign through the existing API, provisional fits; pytest 68, Vitest 66, E2E 2/2. See docs/SPATIAL_AR.md |
| M14 One-bottle fix (owner bug report 2026-12-20) | PASS (desktop + phone-size browser) / real phone untested | Root cause and fix in EVALUATION.md §1; one-tap confirmation, per-item reasons, zero-cut bud vase, pen cup, water propagation jar, results scroll into view, WebGL fallback; pytest 78, Vitest 74, E2E 4/4 |
| M11 Devpost readiness | DRAFT READY | `SUBMISSION.md`; publishing and submitting need approval (`FINAL_APPROVALS.md`) |

## Open items for the owner
- Repo pushed, app deployed. Still to do (`FINAL_APPROVALS.md`): video, submission.
- Record the 2-3 minute video (`DEMO.md`).
- **Test the new AR room scan and AR placement on an Android phone** (Chrome + ARCore) before recording: Room → AR room scan, then Place → Place it in my room (live AR). Checklist: docs/SPATIAL_AR.md §5. They are untested on a device.
- Confirm Devpost registration on the **Theme Track**.
