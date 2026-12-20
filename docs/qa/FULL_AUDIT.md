# Full end-to-end quality audit (2026-12-20)

**Scope:** the whole ReCraft Spatial repository (FastAPI backend, Next.js frontend, Hugging Face Space and Vercel
deployment) at `7f8d969` (the published one-bottle fix), plus the fixes made in this audit.
**Method:** automated tests that assert results, not clicks; live curl checks on production; manual review of
screenshots and traces. Results are real runs on 2026-12-20; anything not run is marked NOT TESTED.

| Report | What it holds |
|---|---|
| [CONTROL_MATRIX.md](CONTROL_MATRIX.md) | Every control: expected vs actual, test, defect |
| [DEFECT_LOG.md](DEFECT_LOG.md) | D-01 … D-10 with severity, root cause, fix, regression test |
| [REGRESSION_RESULTS.md](REGRESSION_RESULTS.md) | Final counts for every suite |
| [MOBILE_BROWSER_MATRIX.md](MOBILE_BROWSER_MATRIX.md) | 7 viewports × browsers, device status |
| [SECURITY_PERFORMANCE.md](SECURITY_PERFORMANCE.md) | Scans, API hardening, headers, measured timings |
| [PRODUCTION_VERIFICATION.md](PRODUCTION_VERIFICATION.md) | What was run against the live site, and what it showed |
| [FINAL_RELEASE_REPORT.md](FINAL_RELEASE_REPORT.md) | Release gate: PASS / FAIL / NOT TESTED |

## Milestones as run

| QA step | Work | Outcome |
|---|---|---|
| M1 Baseline | Clean tree, all suites, `pip-audit`, `npm audit`, browsers installed | Green baseline: 78 pytest, 74 Vitest, 4 E2E, 0 known vulnerabilities |
| M2 UI and control inventory | ~117 interactive elements in 16 components listed; `smoke.spec.ts` written with one or more result assertions per control | 14 smoke tests; 8 app defects found (D-01 … D-08), all fixed. D-11 (CSP) and D-12 (lost update) were found later by the production and production-build runs. |
| M3 API and schema | `test_audit.py`: isolation, unknown/stale IDs, bounds, uploads (HEIC, truncated, SVG script, empty, 13 MB), error hygiene. Every E2E response passes the frontend zod schemas (a schema mismatch logs a console error, which fails the sweep). | 43 new backend tests, all pass; no API defect found |
| M4 Inventory and safety | Split, quantity bounds, remove, label/material change, flags, quick confirm, stale invalidation, reload persistence | PASS (C-20, `test_quantity_bounds`, stale tests) |
| M5 Scenarios A-J | Several bottles, box, jar, can, mixed, hazardous only, unconfirmed only, safe+hazard, empty, every label alone. The same invariants run in every scenario (safety, allocation, end states, zero-buy honesty). | PASS (10 tests) |
| M6 3D and export | Geometry equals spec (unit, all recipes), GLB magic + size, model switching, touch rotate, no-WebGL fallback | PASS |
| M7 Room and AR | Manual surfaces with validation, camera-denied path, AR maths (~40 unit tests), desktop AR disabled honestly | PASS for what can run here; **physical AR NOT TESTED** |
| M8 Build and Sort | Single confirmation (UI + API 409), 7/7 accounted, NYC ↔ Jersey City, official links only, unknown jurisdiction never invents rules | PASS |
| M9 Navigation, state, security, performance | New project, refresh, stale notices, API outage recovery, rapid repeat build, headers, CORS, secrets, timings | PASS with 2 accepted platform P3s (D-09, D-10) |
| M10 Production and release gate | Live E2E against Vercel + HF Space; release gate | See PRODUCTION_VERIFICATION.md and FINAL_RELEASE_REPORT.md |

## Most important finding

**D-01 (P1).** When the studio opened while the free API was waking up, rate-limited or briefly unreachable, it
treated the saved project as gone. It created a new empty project and overwrote the stored link to the old one. For
a user, the inventory, room and designs vanished. Now only a definite 404 replaces a project. Any other failure keeps
it and offers **Try again**, and a sleeping Space is retried for up to ~75 s with a visible "Waking the API" message.

## Changes made (fixes only: no new features, architecture unchanged)

- `frontend/components/studio/StudioApp.tsx`: boot keeps the project unless 404; wake-up retries; Try again (D-01).
- `frontend/lib/api.ts`: request timeouts, clearer network message (D-03).
- `frontend/components/studio/SortStep.tsx`: Try again (D-02); larger source links (D-05); no `#` link (D-06).
- `frontend/components/studio/RoomStep.tsx`: larger remove button (D-04).
- `frontend/components/studio/DesignStep.tsx`: optimistic preference saves with rollback (D-07).
- `frontend/components/studio/CaptureStep.tsx`: undecodable photos refused before upload (D-08).
- `frontend/lib/schemas.ts`: zod jitless, so the production CSP never sees an eval probe (D-11).
- `backend/app/core/project_lock.py` + `app/main.py`: one write at a time per project, so quick double taps cannot erase each other (D-12); `InspectStep.tsx` size buttons wait for the running save.
- Tests: `tests/e2e/smoke.spec.ts`, `tests/e2e/responsive.spec.ts`, `tests/unit/api-errors.test.ts`,
  `tests/unit/csp-eval.test.ts`, `backend/tests/test_audit.py`, `backend/tests/test_concurrency.py`; `playwright.config.ts` gains Firefox and WebKit projects and traces on failure.

## Not tested, and why

- **WebKit:** blocked by Windows Smart App Control on this laptop (not disabled, by policy).
- **Physical Android/iPhone, live WebXR AR, real camera 360°:** no device in this audit.
- **Production load / rate-limit behaviour:** not load-tested on purpose (shared free Space).
- **Lighthouse, FPS:** not measured; no figures are claimed.
