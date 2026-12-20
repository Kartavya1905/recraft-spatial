# Production verification (2026-12-20)

Live system: frontend https://recraft-spatial.vercel.app (Vercel, commit `7f8d969`), API
https://kartavya19-recraft-spatial-api.hf.space (HF ZeroGPU Space pinned to `977aea3`, same backend code).
Sections 2–3 were run **before** the audit fixes were deployed; section 0 is the check **after** publishing them.
All runs went from a laptop over the public internet. Logs: `evidence/logs/e2e-production-*.log`.

## 0. Audit fixes published (approval #8): VERIFIED LIVE

| Check | How | Result |
|---|---|---|
| Vercel deployed `ba999c2` | GitHub commit status "Vercel: Deployment has completed" | PASS |
| Space pinned to `85a92d3` | `raw/main/space_app.py` shows the new `REF`; runtime RUNNING, health 200 | PASS |
| D-12 live | 5 rounds of two simultaneous edits on the live API: both kept every time (old API lost 14/15 locally) | PASS |
| Full E2E, Edge, production | demo workflow, 7 viewports, one bottle on a phone with a **real photo + real OWLv2**, no-WebGL, 14 smoke tests | **25/25 PASS** (`e2e-production-after-edge.log`) |
| Full E2E, Firefox, production | 7 viewports (fails on any console error, so D-11 is covered) + 14 smoke tests | **21/21 PASS** (`e2e-production-after-firefox.log`) |

## 1. One-bottle fix publish (approval #7): VERIFIED LIVE

| Check | How | Result |
|---|---|---|
| Vercel deployed `7f8d969` | GitHub commit status "Vercel: Deployment has completed"; live UI shows "Skip: design without a room" | PASS |
| Space pinned to `977aea3` | `raw/main/space_app.py` shows `REF = "977aea3…"`; Space runtime RUNNING | PASS |
| New API behaviour live | An unconfirmed bottle gives `NO_USABLE_ITEMS` + `CONDITION_UNCONFIRMED` with item-level messages | PASS |
| E2E on production (Edge) | demo workflow, evaluation, one bottle on a phone-size touch screen **with a real photo and real OWLv2 detection**, no-WebGL fallback | **4/4 PASS** |

## 2. Audit suites against production (Edge): 13 PASS, 3 FAIL

| Test | Result | Meaning |
|---|---|---|
| demo-workflow (2), single-bottle (2) | PASS | Core workflow works live |
| C-01, C-17, C-20, C-40, C-50, C-61, C-71, C-81, C-48 | PASS | Those controls behave correctly live |
| C-10 capture | FAIL | **D-08 live**: a fake `.jpg` still shows a broken preview |
| C-55 tools | FAIL | **D-07 live**: tool checkbox does not change until the server answers |
| C-85 API outage | FAIL | **D-01 live**: an API failure at start-up still replaces the saved project |

## 3. Production Firefox: 0 PASS, 2 FAIL

| Test | Result | Meaning |
|---|---|---|
| layout at 375×812 | FAIL | **D-04, D-05 live**: Room "✕ remove" and Sort source links are under 24 px |
| layout at 1280×800 | FAIL | **D-11 live**: CSP console errors from zod's eval probe (found only on production; see DEFECT_LOG) |

No sideways overflow and no other errors were reported on either page set.

**D-12** (lost update on two quick edits) is in the live API too. It was found on the local production build and reproduced by `test_concurrency.py`; it was not triggered against production on purpose.

## 4. Live API and headers (curl)

| Check | Result |
|---|---|
| Health, catalog, demo, generate, room plan, waste plan | 200, 0.12–0.22 s each |
| Real detection on a bundled photo | 200; 12.2 s cold, 1.7 s warm |
| Security headers (CSP, HSTS, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy) | Present on Vercel; API sends nosniff, DENY, no-referrer, no-store |
| CORS | App layer strict; the HF proxy reflects any origin without credentials (D-09, accepted) |
| Project without a valid token | 404 (no existence oracle) |

## 5. Not verified on production

- Physical phones (Android WebXR AR, iPhone Safari / Quick Look): **NOT TESTED**.
- WebKit: **NOT TESTED** (blocked locally by Smart App Control).
- Load / rate limits: not exercised on purpose (shared free Space).
- ~~Audit fixes not verified in production~~: verified after publishing (section 0). Original note: They pass locally against a production build (see
  REGRESSION_RESULTS.md) and go live only after FINAL_APPROVALS #8 (push `main`, then pin the Space to the new commit). The failing tests above are the
  production check to re-run after that push:
  `E2E_BASE_URL=https://recraft-spatial.vercel.app npx playwright test --project=edge` and
  `… --project=firefox`.
