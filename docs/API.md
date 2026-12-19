# API reference (v1)

Base URL: `http://localhost:8600/api/v1`. The interactive OpenAPI docs are at `/api/docs` (hidden when `APP_ENV=production`).

All bodies are JSON except `/analyze` (multipart). Every error has the same shape:

```json
{"error": {"code": "DESIGN_STALE", "message": "Human-readable reason.", "request_id": "3530ef056b58"}}
```

## Access model
There are no accounts. `POST /projects` returns a random UUIDv4 `project_id` and a secret `token` (32 random bytes). Every `/projects/{pid}/...` call must send `X-Project-Token: <token>`. The server stores only a SHA-256 hash and compares it in constant time. A wrong or missing token returns **404**, the same as an unknown project, so IDs cannot be probed.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Version, demo mode, vision status (available / loaded / device) |
| GET | `/catalog` | Labels (with typical sizes), materials, tools, supplies, goals, jurisdictions, sample photos |
| GET | `/demo/samples/{name}` | Allow-listed sample photo |
| POST | `/projects` | Create a project → `{project_id, token, project}` (201) |
| GET | `/projects/{pid}` | Full project state |
| PUT | `/projects/{pid}/context` | Goal, tools, supplies, jurisdiction, measured surfaces |
| PATCH | `/projects/{pid}/inventory` | 1–60 ops: `{"op":"add"|"update"|"remove", ...}`. Clients cannot set `reuse_status` |
| POST | `/projects/{pid}/demo-scenario` | Load a labelled demo inventory (`DEMO_MODE` only) |
| POST | `/projects/{pid}/analyze` | Multipart `image` (JPEG/PNG/WebP, ≤ 8 MB) → OWLv2 detection → inventory |
| POST | `/projects/{pid}/analyze-sample` | Same, on an allow-listed sample photo |
| POST | `/projects/{pid}/safety-check` | Re-run the safety gate; returns counts and flags |
| POST | `/projects/{pid}/designs/generate` | Compile candidates `{surface_id?, max_candidates}` → candidates + rejections |
| GET | `/projects/{pid}/designs/{did}` | One candidate (spec, allocation, steps, score) |
| POST | `/projects/{pid}/designs/{did}/select` | Select a current design (409 `DESIGN_STALE` if the inventory changed) |
| POST | `/projects/{pid}/designs/{did}/evaluate-fit` | `{surface_id}` or an inline constraint → evaluation + ranking across saved surfaces |
| POST | `/projects/{pid}/designs/{did}/redesign` | Adaptive redesign for a surface → `fits_as_is`, `fits_rotated`, `redesigned` or `no_feasible_design` |
| POST | `/projects/{pid}/waste-plan` | End state for every unit, with municipal guidance and sources |
| POST | `/projects/{pid}/confirm-build` | Record that the user built the selected design (409 `ALREADY_CONFIRMED`) |
| GET | `/evaluation/summary` | Runs the scenario suite live; attaches `docs/evaluation/vision_eval.json` if present |

## Error codes
`VALIDATION_ERROR` (422, lists the failing fields), `PROJECT_NOT_FOUND` / `DESIGN_NOT_FOUND` / `SAMPLE_NOT_FOUND` (404), `DESIGN_STALE` / `ALREADY_CONFIRMED` (409), `FILE_TOO_LARGE` / `PAYLOAD_TOO_LARGE` (413), `UNSUPPORTED_TYPE` (415), `EMPTY_FILE` / `CORRUPT_IMAGE` / `TOO_SMALL` / `TOO_MANY_PIXELS` (422), `LENGTH_REQUIRED` (411, chunked bodies are refused), `RATE_LIMITED` (429), `DEMO_DISABLED` (403), `VISION_UNAVAILABLE` / `VISION_FAILED` (503), `VISION_TIMEOUT` (504), `INTERNAL_ERROR` (500, no stack traces).

## Units and frames
- Inventory and DesignSpec dimensions are in **centimetres**. The frontend converts to metres in one tested function (`lib/units.ts`).
- DesignSpec frame: x = width, y = up, z = depth. The origin is the centre of the footprint, on the surface. `position_cm` is a part's centre. Cylinders stand along +y.
- Detection boxes: normalized `[x_min, y_min, x_max, y_max]` in 0..1 on the EXIF-corrected image.
