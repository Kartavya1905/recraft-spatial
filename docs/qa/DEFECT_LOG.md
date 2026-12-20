# Defect log (QA audit, 2026-12-20)

Severity: **P0** data loss / security breach / app unusable · **P1** core workflow broken or user work lost ·
**P2** a feature misbehaves or is hard to use, with a workaround · **P3** cosmetic, minor or platform-side.

| ID | Sev | Area | Defect | Root cause | Fix | Regression test | Status |
|---|---|---|---|---|---|---|---|
| D-01 | P1 | Studio boot | Opening the studio while the API was asleep, rate-limited or briefly down **silently replaced the user's saved project with a new empty one** (inventory, room and designs gone from the UI). | `StudioApp` treated *any* `getProject` failure as "project gone" and created a new project. | Only a 404 replaces the project. Other failures keep it and show **Try again**. The free Space's cold start is retried for up to ~75 s with a "Waking the API" message. | E2E `smoke` C-85 (API cut, then restored: same project, items still there); unit `api-errors` (404 vs 429 vs network) | Fixed |
| D-02 | P2 | Sort | If the waste plan failed to load (e.g. 429), the step showed a red line and nothing else: a dead end. | No retry path. | **Try again** button re-requests the plan. | E2E `responsive` waits out a 429 and recovers through this button (seen on the 768×1024 run; that run's failure screenshot showed the button and was later overwritten by the re-run) | Fixed |
| D-03 | P2 | All API calls | A request that never answered left the spinner running forever. | `fetch` had no timeout. | 90 s for JSON, 180 s for photo uploads, then a clear "took too long" error. | unit `api-errors` (fake timers) | Fixed |
| D-04 | P2 | Room (phones) | "✕ remove" on a saved surface was a 53×16 px tap target. | Text-only button. | `min-h-8` + padding (≥32 px). | E2E `responsive` small-target check at 320/375/390/430 | Fixed |
| D-05 | P3 | Sort (phones) | Official source links were 16 px tall. | Inline link. | Block link with vertical padding (≥28 px). | E2E `responsive` | Fixed |
| D-06 | P3 | Sort | When a city had no contact, the "contact" link pointed to `#`. | `href={contact ?? "#"}`. | No link is rendered without a contact. | Code review + E2E `smoke` C-71..80 checks every link is an official https URL | Fixed |
| D-07 | P3 | Design | Tool checkboxes did not change until the server answered (looked broken on a slow connection). | Controlled checkbox bound to server state only. | Optimistic update with rollback on error. | E2E `smoke` C-55 | Fixed |
| D-08 | P3 | Capture | A file named `.jpg` that is not an image showed a broken-image preview; the server then refused it. | No client decode check. | Preview `onError` clears the file and explains; Analyze stays disabled. Server check unchanged (defence in depth). | E2E `smoke` C-10..16; backend `test_audit::test_bad_uploads_are_refused_cleanly` | Fixed |
| D-11 | P3 | Production (all pages) | Firefox logs a Content-Security-Policy error on every page of the live site. | zod 4 probes `new Function("")` to decide whether to compile parsers; the production CSP (correctly) has no `unsafe-eval`. The probe is caught, so nothing breaks, but the console error hides real ones. Local E2E missed it because the dev server's CSP allows eval. | `z.config({ jitless: true })` in `lib/schemas.ts`. Local E2E now also runs against a **production build** (`recraft-web-prod`, real CSP). | unit `csp-eval` (fails without the fix, passes with it); E2E `responsive` in Firefox on the production build (it fails on any console error) | Fixed (local) |
| D-12 | P2 | API + Inspect | Two quick edits to the same project could erase each other. Seen in Firefox: "Yes, it is clean" then "Accept approximate size" before the first answer, and the size was lost. | Every write route loads the whole project, changes it and saves it; two concurrent writes both started from the old state. The size button was also clickable while a save was running. | `app/core/project_lock.py`: one write at a time per project (reads and other projects unaffected). Size buttons disabled while a save runs. | `test_concurrency.py` (failed 14/15 rounds before the fix, 0 after; repeated 3×); E2E C-55 / C-20 in Firefox on the production build | Fixed (local) |
| D-09 | P3 | Production (platform) | The Hugging Face Spaces proxy reflects any `Origin` in `Access-Control-Allow-Origin` (also on our 404s; huggingface.co does the same). | Platform proxy, not app code: the app's own CORS refuses unknown origins locally (`400`). | Not fixable in the app. Impact is low: no `Allow-Credentials`, no cookies; every project call needs the per-project `X-Project-Token`, which a foreign site cannot read. | `test_api::test_cors_allows_only_configured_origin` (app layer) | Accepted (platform) |
| D-10 | P3 | Production (platform) | `/openapi.json` at the Space root answers 200. | It is **Gradio's** schema (`/login` etc.), not ours; the ReCraft schema/docs are disabled in production (`/docs` 404). | None needed; no ReCraft routes or data exposed. | Manual curl (see SECURITY_PERFORMANCE.md) | Accepted |

## Not defects (recorded so they are not re-filed)

| Observation | Why it is expected |
|---|---|
| Local full-matrix runs can get `429 Too many requests` | Every browser and viewport runs from one IP against the per-IP limit (240/min default bucket). The limiter is working; tests wait and use the in-app **Try again** instead of raising the limit. |
| Missing or wrong token returns `404`, not `401` | Deliberate: the API does not reveal whether a project ID exists. |
| One 6-hour test duration in the first Edge run | The laptop slept during the run. The test was re-run and its timing is not used anywhere. |
| Live AR button disabled in desktop browsers | Correct: WebXR `immersive-ar` is unavailable there and the UI says so. Physical AR is **NOT TESTED** (no device run in this audit). |

## Open items

None at P0, P1 or P2. Only the two platform-side P3s (D-09, D-10) are accepted.

D-01 … D-08, D-11 and D-12 are fixed in the local commit and **not yet live**: production E2E still fails on D-01, D-04, D-05, D-07, D-08 and D-11, and D-12 is live in the API (see PRODUCTION_VERIFICATION.md) until the fixes are pushed (FINAL_APPROVALS #8).
