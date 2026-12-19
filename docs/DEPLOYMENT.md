# Deployment (free tier)

The app is two deployables: a static/edge **Next.js frontend** and a **FastAPI backend** with the vision model. Nothing has been deployed yet: deploying uses the owner's accounts and needs their approval (see `FINAL_APPROVALS.md`).

## Backend: Hugging Face Docker Space (free CPU)
1. Create a new Space → SDK **Docker** → hardware **CPU basic** (free).
2. Push this repository to the Space, or copy in `Dockerfile`, `backend/`, `shared/`, `demo/` and `docs/evaluation/`. Add this header to the Space's README:
   ```yaml
   ---
   title: ReCraft Spatial API
   sdk: docker
   app_port: 7860
   ---
   ```
3. Space variables (no secrets are needed): `CORS_ORIGINS=https://<your-frontend>.vercel.app`, `APP_ENV=production`, `TRUST_PROXY=true`.
4. Check `https://<space>.hf.space/api/v1/health`. `vision.available` should be `true`.

Expect about **8 s per photo** on a 16-core desktop CPU (measured), and more on the 2-vCPU free tier. The 90 s timeout covers this, and the UI shows a spinner. Storage on the free tier is ephemeral, so projects are lost when the Space restarts. The UI then creates a new project automatically.

**Alternative:** any Docker host: `docker build -t recraft-api . && docker run -p 7860:7860 -e CORS_ORIGINS=... recraft-api`.

## Frontend: Vercel Hobby
1. Import the GitHub repository and set **Root Directory** to `frontend` (framework is detected automatically).
2. Environment variable: `NEXT_PUBLIC_API_BASE=https://<space>.hf.space`. It is used at build time for the API base and the CSP `connect-src`.
3. Deploy. HTTPS is automatic, which camera AR needs.

## After both are live
- Open the Vercel URL on an Android phone with Chrome and Google Play Services for AR. Go to Place → "View in your room (AR)", which should start camera AR at real size.
- Run the E2E suite against production: `E2E_BASE_URL=https://<app>.vercel.app npx playwright test` (it creates throwaway projects).
