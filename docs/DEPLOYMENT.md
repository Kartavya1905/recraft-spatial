# Deployment (free tier)

Live since 2026-12-20:

| Part | URL | Host |
|---|---|---|
| Frontend | https://recraft-spatial.vercel.app | Vercel Hobby (free), root directory `frontend` |
| Backend API | https://kartavya19-recraft-spatial-api.hf.space (health: `/api/v1/health`) | Hugging Face Space, Gradio SDK on ZeroGPU (free) |

Both cost $0. No secrets are used anywhere.

## Backend: Hugging Face Space (Gradio SDK, ZeroGPU)
Hugging Face no longer lets free accounts create Docker or CPU-basic Spaces: Docker is marked "Paid". The free option is a Gradio-SDK Space on ZeroGPU hardware, so the Space runs the unchanged FastAPI backend through a small entry file:

- `deploy/hf-space/space_app.py` downloads a **pinned commit** of this public repo from GitHub, imports `app.main:app`, mounts a one-line Gradio page at `/`, and serves everything with uvicorn on port 7860.
  - Gradio SSR is turned off, because its Node server would otherwise take port 7860.
  - It defines one never-called `@spaces.GPU` function, because ZeroGPU requires one at startup. OWLv2 runs on the **CPU**, so no GPU quota is used.
- `deploy/hf-space/README.md` holds the Space metadata: `sdk: gradio`, `sdk_version: 6.34.0`, `python_version: "3.12"`, `app_file: space_app.py`.
- `deploy/hf-space/requirements.txt` pins torch 2.11.0, transformers, scipy and SQLAlchemy. Gradio supplies FastAPI, Starlette and Pydantic at the same versions the backend pins.

The Space has one variable: `CORS_ORIGINS=https://recraft-spatial.vercel.app`. `APP_ENV=production`, `TRUST_PROXY=true` and `VISION_DEVICE=cpu` are set in `space_app.py`.

To deploy new backend code:
1. Push it to GitHub.
2. Change `REF` in `space_app.py` to the new commit.
3. Upload that file to the Space (Files → Upload files).

Measured on the live Space: the first detection after a restart takes about 9 s (it loads the model), and later photos take about 1–5 s.

Limits:
- Storage is ephemeral, so projects are lost when the Space restarts. The UI then creates a new project automatically.
- The Space sleeps after 48 h without traffic. The first request after that waits for a cold start of about 1–2 minutes.

The root `Dockerfile` still works on any Docker host: `docker build -t recraft-api . && docker run -p 7860:7860 -e CORS_ORIGINS=... recraft-api`.

## Frontend: Vercel Hobby
- The project was imported from the public GitHub URL. Vercel has no access to the GitHub account.
- Root Directory `frontend`, framework preset Next.js.
- Environment variable `NEXT_PUBLIC_API_BASE=https://kartavya19-recraft-spatial-api.hf.space`. It is used at build time for the API base and the CSP `connect-src`.
- Vercel isn't linked to the repo through GitHub, so pushes do not redeploy automatically. To redeploy after a push, use **Deployments → Redeploy** in the Vercel project, or import the URL again.

## Verified after deployment (2026-12-20)
- `E2E_BASE_URL=https://recraft-spatial.vercel.app npx playwright test` passes 2/2 (full demo flow plus evaluation page) with no CSP or console errors.
- Uploading a real photo on the live site gives 20 OWLv2 detections, with boxes drawn on the photo.
- The CORS preflight from the Vercel origin returns `access-control-allow-origin: https://recraft-spatial.vercel.app`.
- Not yet done: camera AR on a phone. To test it, open the Vercel URL in Chrome on an Android phone with Google Play Services for AR, then go to Place → "View in your room (AR)".
