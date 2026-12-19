# Security and privacy

## Threat model in one paragraph
There are no accounts and no secrets. The main risks are hostile uploads (decompression bombs, polyglots, huge files), abuse of the expensive vision endpoint, access to other people's projects, unsafe DIY advice, and leaking photo metadata. Every control below exists for one of those risks.

## Controls (with the code that enforces them)

| Risk | Control | Where |
|---|---|---|
| Hostile image upload | Magic-byte sniffing (JPEG/PNG/WebP only, the client's MIME type is ignored), 8 MB limit, at most 40 MP and 8000 px per side, at least 32 px, `verify()` and then a full decode, Pillow's decompression-bomb warning raised as an error | `backend/app/services/vision/image_io.py` |
| Photo metadata (GPS, device) | Pixels are copied into a new image, so EXIF/XMP/ICC are dropped. Orientation is applied first. Photos are processed in memory and **never written to disk** | same |
| Project access | UUIDv4 ID plus a 256-bit token. Only the SHA-256 hash is stored, compared with `hmac.compare_digest`. A wrong token returns 404, so IDs cannot be probed | `backend/app/core/db.py`, `api/routes.py` |
| Abuse / DoS | Per-IP rate limits: vision 12/min, compute 60/min, create 20/min, default 240/min. Body limits (JSON 256 KB, upload 8 MB), chunked bodies refused, a vision timeout of 90 s, a single-flight model lock | `backend/app/core/security.py`, `services/vision/detector.py` |
| Mass assignment | Strict Pydantic request models (`extra="forbid"`). Clients cannot set `reuse_status`, safety flags or provenance | `backend/app/schemas/project.py` |
| Untrusted model output | Detector labels are mapped through a fixed allowlist, and every item is re-validated by the schema and the safety gate | `services/vision/detector.py`, `services/safety/rules.py` |
| Unsafe DIY advice | A deterministic safety gate. Batteries, electronics, aerosols, chemicals, medical items, food, broken or chipped glass, mold and leaks are **blocked**. Any material the model guessed must be confirmed by the user. Blocked items never reach the compiler (verified by the independent validator in 25 scenarios) | `services/safety/rules.py`, `services/evaluation/scenarios.py` |
| Path traversal | Sample photos are served from an allowlist built from the directory listing, never from a joined path | `api/routes.py` |
| Error leakage | Uniform error JSON with a request ID. No stack traces. Validation errors list field names only | `backend/app/main.py` |
| Browser hardening (API) | `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` | `core/security.py` |
| Browser hardening (web) | CSP (`default-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, scripts limited to self plus inline bootstrap plus wasm), Permissions-Policy (camera and XR on self only, no mic or geolocation), no `X-Powered-By` | `frontend/next.config.ts` |
| CORS | Explicit origin list from `CORS_ORIGINS`, no credentials, fixed methods and headers | `backend/app/main.py` |
| Proxy spoofing | `X-Forwarded-For` is used for rate limits only when `TRUST_PROXY=true` | `core/security.py` |
| Location privacy | Recycling rules are chosen by **city**, which the user picks. No address or geolocation is requested | `services/recycling/policies.py` |
| Third parties | No external AI APIs. The only outbound call is the one-time download of the open model weights from the Hugging Face hub (baked into the Docker image for deployment) | `services/vision/detector.py`, `Dockerfile` |

## Verification (2026-12-19)

- `pytest`: 48 passed, including upload validation (wrong type, truncated, polyglot, oversized), token checks, path traversal, payload and rate limits, CORS, demo-mode gating, safety blocks and the material-confirmation rule.
- `ruff` (E, F, W, B, S/bandit rules): clean.
- `pip-audit`: no known vulnerabilities in `requirements.txt`. The local CUDA torch wheel cannot be audited by pip-audit.
- `npm audit --omit=dev`: 0 vulnerabilities.
- Playwright against the production build: no CSP violations and no uncaught errors through the full workflow.
- Secret scan (token, key and private-key patterns) over the working tree: nothing found. No `.env` files exist; only `.env.example` placeholders.

## Known limits
- Rate limits are in memory and per process, which is enough for one container but not for several replicas.
- `'unsafe-inline'` remains in `script-src` because Next.js inlines its bootstrap. Nonce-based CSP would need dynamic rendering.
- Project data in SQLite is not encrypted at rest. It contains no personal data (item labels, sizes, and surfaces the user typed).
- Shelf load capacity and structural strength are **not** assessed. Designs are labelled non-load-bearing.

## Reporting
Please open a private security advisory on the GitHub repository.
