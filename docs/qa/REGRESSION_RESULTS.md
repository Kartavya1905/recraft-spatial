# Regression results (final run, 2026-12-20 ~22:35 UTC)

All numbers are from the last full run after every fix, on Windows 11 with Python 3.12, Node 24.22.2 and Playwright
1.66. The E2E target is a local **production build** (`next build` + `next start`, real CSP without `unsafe-eval`)
with the local API (OWLv2 enabled). Logs: `evidence/logs/final-*.log`.

| Suite | Before audit | Final | Result |
|---|---|---|---|
| Backend pytest | 78 | **122** (+43 `test_audit.py`, +1 `test_concurrency.py`) | PASS |
| ruff | clean | clean | PASS |
| TypeScript `tsc --noEmit` | clean | clean | PASS |
| ESLint | clean | clean | PASS |
| Vitest unit | 74 | **78** (+3 `api-errors`, +1 `csp-eval`) | PASS |
| `next build` | OK | OK | PASS |
| Playwright, Edge (Chromium) | 4 | **25** (2 demo workflow, 7 responsive, 2 one-bottle mobile, 14 smoke) | 25/25 PASS |
| Playwright, Firefox | none | **21** (7 responsive, 14 smoke) | 21/21 PASS |
| Playwright, WebKit | none | 21 defined | NOT TESTED: cannot launch (Smart App Control) |
| `pip-audit`, `npm audit` | 0 known | 0 known (no dependency changes) | PASS |

## Fix → regression test

| Defect | Test that fails without the fix |
|---|---|
| D-01 project replaced on API failure | E2E C-85 (Edge, Firefox); unit `api-errors` |
| D-02 Sort dead end | E2E `responsive` recovers through Try again |
| D-03 no timeout | unit `api-errors` (fake timers) |
| D-04 / D-05 small targets | E2E `responsive` at 320, 375, 390, 430 px |
| D-06 `#` link | E2E C-71 (all Sort links are official https) |
| D-07 tool checkbox lag | E2E C-55 |
| D-08 broken preview | E2E C-10 |
| D-11 CSP eval probe | unit `csp-eval` (verified failing with the fix commented out); E2E `responsive` on the production build fails on console errors |
| D-12 lost update | `test_concurrency` (14/15 rounds lost before the fix); E2E C-55 on Firefox |

## Stability notes

- Each suite was run at least twice during the audit; the last runs are above. The concurrency test was repeated 3×.
- Running the whole matrix from one IP can hit the API's per-IP rate limit. The responsive test waits and uses the in-app
  Try again; the limit itself was not raised.
- One earlier Edge duration of "6.0 h" was the laptop sleeping mid-run. That run was discarded and repeated.

## Production (live) runs

See PRODUCTION_VERIFICATION.md. Before publishing, the live site passed Edge 13/16 and Firefox 0/2; every failure was
a defect fixed here. After publishing (approval #8) the same suites pass in production: **Edge 25/25, Firefox 21/21**.
