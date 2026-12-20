# Security and performance (QA audit, 2026-12-20)

Everything here was measured on 2026-12-20 against this repository at HEAD `7f8d969` plus the audit fixes, and against
the live deployments. Nothing below is estimated. Runs that could not be done are marked NOT TESTED.

## Dependency and secret scans

| Check | Command | Result |
|---|---|---|
| Python dependencies | `pip-audit` (backend venv) | PASS: "No known vulnerabilities found" |
| npm dependencies | `npm audit` and `npm audit --omit=dev` | PASS: 0 vulnerabilities |
| Secrets in Git history | `git log -p --all` grep for HF/OpenAI/AWS/GitHub/Slack tokens, private keys, Kaggle keys (14 commits) | PASS: no hits |
| Secret files tracked | `git ls-files` for `.env`, `*.pem`, `kaggle.json`, credentials | PASS: only `.env.example` (placeholders, no values) |
| Static lint | `ruff check .`, `eslint .`, `tsc --noEmit` | PASS |

## API security (automated, backend `pytest`)

| Area | Tests | Result |
|---|---|---|
| Project isolation | another project's token, a made-up token and no token are all refused (`404`, which also hides whether a project exists) | PASS |
| Unknown or stale design IDs | `select`, `evaluate-fit`, `redesign`, `restyle`, `recommend-placement`, `GET` answer 404/409/422 with a JSON error, never a traceback | PASS |
| Stale designs | after an inventory change a design cannot be selected or built (`409 DESIGN_STALE`) | PASS |
| Double counting | a build can be confirmed once (`409 ALREADY_CONFIRMED`) | PASS |
| Input bounds | quantity 0, −1, 51, 1.5 refused; zero, negative, missing or absurd item sizes refused; room sizes 0, −10, 1, 1001, NaN, Infinity refused | PASS |
| Uploads | HEIC, truncated JPEG, GIF, SVG with script, text and empty files refused with 4xx; 13 MB refused with 413 before processing; polyglots and EXIF stripping covered by `test_vision` | PASS |
| Error hygiene | malformed JSON gives 422 with no traceback, file paths, DB URL or token names | PASS |
| Concurrent writes | two simultaneous edits to one project both survive (15 rounds; failed 14/15 before the D-12 fix) | PASS |
| Client cannot override safety | `reuse_status` in a PATCH gives 422; blocked items never allocated (scenarios F and H) | PASS |
| Rate limiting | per-IP buckets (vision 12/min, compute 60/min, create 20/min, default 240/min); `test_payload_and_rate_limits` | PASS (local). Production: not load-tested on purpose (shared free Space). |

## Production headers (curl, live)

| Endpoint | Header | Value | Result |
|---|---|---|---|
| recraft-spatial.vercel.app | Content-Security-Policy | `default-src 'self'`; scripts self (+inline, wasm); connect/img only self + the API host; `object-src 'none'`; `frame-ancestors 'none'` | PASS |
| | Strict-Transport-Security | `max-age=63072000; includeSubDomains; preload` | PASS |
| | X-Frame-Options / X-Content-Type-Options / Referrer-Policy | `DENY` / `nosniff` / `no-referrer` | PASS |
| | Permissions-Policy | camera and XR only for this site; microphone and geolocation off | PASS |
| API (HF Space) | X-Content-Type-Options / X-Frame-Options / Referrer-Policy / Cache-Control | `nosniff` / `DENY` / `no-referrer` / `no-store` | PASS |
| | CORS | The Spaces proxy reflects any Origin, without credentials (**D-09**, P3, platform). The app's own layer allows only the configured origin. | ACCEPTED |
| | `/docs`, `/redoc` | 404 | PASS |
| | `/openapi.json` | 200, but it is Gradio's schema, not ReCraft's (**D-10**) | ACCEPTED |

## Privacy

- Photos are processed in memory and discarded; EXIF (including GPS) is stripped before inference (`test_exif_orientation_applied_and_metadata_stripped`).
- The Sort step uses only the city the user picks, never an address or geolocation (Permissions-Policy disables geolocation).
- No analytics; Gradio analytics are switched off in the Space.

## Performance (measured)

| What | Where | Result |
|---|---|---|
| Landing page | Vercel, curl | 200 in 0.18 s, 22.9 KB HTML |
| Studio page | Vercel, curl | 200 in 0.13 s, 10.6 KB HTML |
| API health / catalog | HF Space, curl | 0.12 s / 0.13 s |
| Demo load, generate designs, room plan, waste plan | HF Space, one run | 0.22 s, 0.20 s, 0.20 s, 0.12 s |
| Real OWLv2 detection on a sample photo | HF Space, CPU | **12.2 s cold** (model load), **1.7 s warm** |
| Space cold start (sleeping Space) | HF Space | The studio now waits up to ~75 s with a "Waking the API" message (D-01). Exact wake time: NOT MEASURED (the Space was awake during the audit). |
| Frame rate (3D, AR) | none | NOT MEASURED. No FPS figure is claimed anywhere. |
| Lighthouse / Core Web Vitals | none | NOT TESTED |
