# ReCraft Spatial: From Waste to Reality

Turn household waste into buildable products and decorations that fit your actual room. Take a photo, and an open-vocabulary detector (OWLv2) finds the items; objects of the same type are grouped into one card with a count you can change, and a batch with a different size can be split off. You confirm each item, then a deterministic safety gate checks it. Then capture your room: a **guided 360° AR scan** (WebXR plane detection) measures walls, tables and shelves, or a camera 360° capture / tape measure works on any device. ReCraft picks the best decorations your materials allow (bottle vase sets, a hanging bottle wall garden, jar lanterns, planters, storage, with paint or twine finishes) and **recommends the spot in your room where each one looks and works best** (eye-level walls, balanced proportions, glass away from edges), then places it there in AR. The Circular Design Compiler builds only what your exact materials allow, with an allocation table. A parametric 3D model, sized in real centimetres, is checked against the surfaces you measured. If it doesn't fit, it is **redesigned, never shrunk**. You can place it with camera AR, or use a labelled 3D room preview where AR isn't available. Every leftover then gets an end state, using official NYC / Jersey City rules with source links.

Built for **Arbiter Hacks V1, Theme Track: Rethinking Waste**.

**Live app:** https://recraft-spatial.vercel.app (the API runs on a free Hugging Face Space; the first request after it has been idle can take a minute).

![Designs](docs/screenshots/04-designs-3d.png)

## Measured results (see [docs/EVALUATION.md](docs/EVALUATION.md))
- 25/25 design scenarios, 74/74 designs pass independent validation, 0 safety / quantity / fit violations
- 4/4 adaptive-redesign cases; 20/20 disposal cases (with honest "Local guidance unavailable" where no rule exists)
- OWLv2 zero-shot on 150 TACO litter photos: mAP@0.5 0.30; 0.40 s per photo on GPU, 8.5 s on CPU
- Tests: pytest 122, Vitest 78, Playwright E2E 25 in Edge and 21 in Firefox (production build, CSP enforced; every control, 7 screen sizes from 320 px, and a phone-size run from one photographed bottle to a 3D design). Full QA audit: `docs/qa/FULL_AUDIT.md`

## Run locally
```bash
# backend (Python 3.12)
cd backend && python -m venv .venv && .venv/Scripts/pip install -r requirements-vision.txt   # plus torch (see file)
.venv/Scripts/python -m uvicorn app.main:app --port 8600
# frontend (Node 24)
cd frontend && npm ci && npm run dev -- -p 3600     # http://localhost:3600
```
Set `VISION_ENABLED=false` to run without torch (manual inventory + demo data). The variables are in `.env.example`.

## Tests
`cd backend && .venv/Scripts/python -m pytest -q` · `cd frontend && npm test && npx playwright test` (with both servers running).

## Docs
[Architecture](docs/ARCHITECTURE.md) · [API](docs/API.md) · [Evaluation](docs/EVALUATION.md) · [Datasets](docs/DATASETS.md) · [Security](SECURITY.md) · [Deployment](docs/DEPLOYMENT.md) · [Demo script](docs/DEMO.md)

## Honesty notes
The demo inventory is hand-written and labelled "Demo data" everywhere it appears. The AR room scan and live AR placement (WebXR plane detection, hit-test, plane-attached anchors and depth sensing on Android Chrome with ARCore, reported feature by feature; see [docs/SPATIAL_AR.md](docs/SPATIAL_AR.md)) and model-viewer AR are implemented and unit-tested with mocks, but **not yet tested on a physical phone**. The camera 360° capture keeps frames in the browser and cannot measure distance, so sizes there come from the user. iOS Quick Look is untested. Shelf load capacity is not assessed.

MIT licence. The sample photos are credited in `demo/samples/ATTRIBUTION.md`.
