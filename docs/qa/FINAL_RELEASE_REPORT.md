# Final release report: QA release gate (2026-12-20)

**Verdict: RELEASED AND VERIFIED IN PRODUCTION** (Edge and Firefox). WebKit and physical devices: NOT TESTED.

The code passes every gate that can run on this machine, and it is live. With the owner's approval (#8) it was
published on 2026-12-20 at ~22:52 UTC: GitHub `ba999c2` deployed by Vercel, and the HF Space pinned to `85a92d3`. After
publishing, the full E2E suite passes against production: Edge 25/25 (including a real photo through real OWLv2) and
Firefox 21/21. The lost-update fix (D-12) was re-checked on the live API.

## Gate

| Gate | Status | Evidence |
|---|---|---|
| No open P0 / P1 defects | **PASS** | DEFECT_LOG.md: the one P1 (D-01) is fixed |
| P2 defects fixed | **PASS** | D-02, D-03, D-04, D-12 fixed with tests |
| Backend tests (122) + ruff | **PASS** | REGRESSION_RESULTS.md |
| Frontend types, lint, unit (78), build | **PASS** | REGRESSION_RESULTS.md |
| E2E Edge, production build (25) | **PASS** | `evidence/logs/final-e2e-prodbuild-edge.log` |
| E2E Firefox, production build (21) | **PASS** | `evidence/logs/final-e2e-prodbuild-firefox.log` |
| E2E WebKit | **NOT TESTED** | Smart App Control blocks Playwright WebKit; protection left on |
| 7 viewports, 320–1440 px, no overflow, tap targets | **PASS** (Edge, Firefox) | MOBILE_BROWSER_MATRIX.md, `evidence/screens/` |
| Every control has a result-checking test | **PASS** | CONTROL_MATRIX.md (device-only controls marked NOT TESTED) |
| API negative paths, scenarios A–J | **PASS** | `backend/tests/test_audit.py` |
| Security scans (deps, secrets in history) | **PASS** | SECURITY_PERFORMANCE.md |
| Production headers / CSP / HSTS | **PASS** | SECURITY_PERFORMANCE.md |
| Production CORS | **PASS with accepted P3** | D-09 (platform proxy; no credentials, token auth) |
| Published one-bottle fix (#7) live | **PASS** | Production E2E 4/4 incl. real photo detection |
| Audit fixes live in production | **PASS** | Published with owner approval (#8). Production E2E after publishing: Edge 25/25, Firefox 21/21 (before: Edge 13/16, Firefox 0/2) |
| Physical Android WebXR AR | **NOT TESTED** | No device used; no camera video was simulated as AR |
| Physical iPhone Safari / Quick Look | **NOT TESTED** | No device used |
| Real camera 360° capture | **NOT TESTED** | Only the denied-camera path is tested |
| Lighthouse, FPS | **NOT TESTED** | No figures claimed |

## Honesty checks

- No fake inference: detection tests use the real OWLv2 model (local) and real API calls (production).
- Demo data is always labelled: C-17 and C-18 check that real detection is never labelled demo, and the reverse.
- Municipal rules: unknown cities return no guidance rather than invented rules (`test_unknown_jurisdiction_and_goal`).
- Zero-buy: every scenario asserts that a design needing purchases never claims zero-buy.
- No accuracy figure is called mAP; no FPS or device-validation claims were added.

## Approvals needed (collected here; none is blocking local work)

1. **DONE: FINAL_APPROVALS #8 (published 2026-12-20 ~22:52 UTC, verified above).** Was: publish the audit fixes. Push `main` (Vercel redeploys) and pin the HF Space to the new
   commit. Category 3: changes the live public app.
2. **Optional: run WebKit in Docker.** Start Docker Desktop (this also restarts the other local stacks) and pull
   `mcr.microsoft.com/playwright:v1.66.0-noble` (~2 GB) to run the 21 WebKit tests. No cost; it's a download and
   affects other local projects.
3. **Owner, already pending:** #4 demo video, #5 Devpost submission (deadline Dec 20, 9:00 PM PST = Dec 21 05:00 UTC),
   and a real-phone check (Android Chrome AR, iPhone Safari).
