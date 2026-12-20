# Devpost submission draft: Arbiter Hacks V1, Theme Track (Rethinking Waste)

Status: **draft, not submitted.** Submitting needs the owner's approval (see `FINAL_APPROVALS.md` #5).
Deadline: Dec 21, 2026 00:00 EST (Dec 20, 9:00 PM PST).

Fill in before submitting:
- Repository: https://github.com/Kartavya1905/recraft-spatial
- Live app: https://recraft-spatial.vercel.app (API: https://kartavya19-recraft-spatial-api.hf.space)
- Video: `<YouTube or Vimeo URL>` (after approval #4)

---

## Project name
ReCraft Spatial: From Waste to Reality

## Tagline (one line)
Photograph your household waste, and get a safe, buildable product that fits your actual shelf, plus a correct plan for everything left over.

## Theme paragraph (waste problem and how we measure success)
Most reuse ideas never get built, and much of what's left after a "craft" goes in the wrong bin. Generic upcycling suggestions ignore what a person actually has, whether it is safe to cut, and whether the result fits where it should go. So jars, cans and boxes end up thrown away, and dirty or hazardous items get recycled wrongly. ReCraft Spatial attacks the step between "this could be reused" and "I built it and it fits". It only proposes designs that its exact, confirmed materials allow. It refuses unsafe items. It redesigns, rather than shrinks, anything that won't fit the user's measured space. Then it gives every leftover unit an end state from official NYC or Jersey City rules, and says "Local guidance unavailable" instead of guessing.

We measure success per project, with data the app already records:
- **Units diverted:** items the user confirms they actually built into the product.
- **Reuse rate:** units reused ÷ usable units detected.
- **Zero-buy rate:** designs that need no new supplies.
- **Correct-disposal rate:** leftover units routed to the right stream, checked against official rules. On our 20-case test set the result is 20/20.
- **Safety:** blocked items never appear in a design. Across 74 generated designs we found 0 violations.

## Inspiration
We kept seeing the same gap. A jar or a stack of cans is clearly reusable, but "make a pencil holder" doesn't say *which* items, *how many*, whether it's safe to cut, or whether it will fit on the shelf you have. We wanted a tool that treats reuse as an engineering problem: real inventory, real dimensions, real constraints, and an honest answer when the answer is no.

## What it does
1. **Detect:** take or upload a photo. OWLv2 (open-vocabulary detection) finds items and draws a box around each one. Twenty cans become one "Metal can × 20" card; change the count with +/- or split off the ones with a different size. You confirm or correct the label, material, condition and size. One tap confirms the material and that it is clean and undamaged. Accepting a typical size is a separate tap, labelled approximate. A detection never enters a design until you confirm it. If something is still missing, the card and the Design step say exactly what.
2. **Safety gate:** deterministic rules block batteries, aerosols, chemicals, broken glass, sharp lids, moldy or food-soiled items. They also ask you to confirm any material the detector only guessed. (Our evaluation showed it often calls glass bottles plastic, and glass must never be cut.)
3. **Circular Design Compiler:** generates candidate products (desk organizers, jar storage sets, stationery holders, planters, shelf inserts) using only your confirmed items. Each design comes with an allocation table: available = allocated + remaining, for every item. It says "zero-buy" only when no new supplies are needed.
4. **Parametric 3D:** every design is a DesignSpec sized in real centimetres and rendered in three.js. A built-in check confirms that the geometry matches the spec.
5. **Capture your room:** a guided 360° AR scan (WebXR plane detection on Android Chrome) finds and measures walls, table tops, shelves and the floor while you turn around once, with a coverage ring. Devices without it can do a camera 360° capture (frames stay in the browser; you click each surface and enter its size) or measure by hand.
6. **Decorate it:** "Best decorations for my room" compiles designs from your materials, including decorative ones (bottle vase sets, a hanging bottle wall garden, jar lanterns with battery LEDs, planters) with paint or twine finishes, and pairs each with the spot where it looks and works best: wall pieces centred at eye level (145 cm), balanced proportions on tables and shelves, glass and plants back from the edge, with the reasons shown. AR placement then re-detects the room and snaps the real-size model onto a matching surface; tap to move it.
7. **Fit and redesign:** measure a desk, shelf or niche. If the design doesn't fit, the compiler **redesigns** it within that constraint (for example, a 36 cm row becomes a 19 × 19 cm grid made from the same cans), or honestly reports that no design fits. It never scales the model visually.
8. **AR:** on supported phones, place the real-size model with camera AR (WebXR / Quick Look via model-viewer). Elsewhere you get a clearly labelled "3D Room Preview - AR Not Available".
9. **Build, then sort:** step-by-step build instructions and a confirm-build button. Then a residual waste plan gives every leftover unit an end state (reuse, recycle, drop-off, special waste, trash) with links to the official NYC DSNY or Jersey City sources.

## How we built it
- **Frontend:** Next.js 16 (App Router), React 19, Tailwind 4, three.js with @react-three/fiber and drei, @google/model-viewer for AR, zustand, zod.
- **Backend:** FastAPI, Pydantic 2, SQLAlchemy with SQLite, Pillow. OWLv2 (`google/owlv2-base-patch16-ensemble`) runs via transformers and PyTorch, on GPU locally and on CPU in the hosted Hugging Face Space.
- **Design engine:** a deterministic Python compiler with parametric recipes, material-area checks, an allocation invariant, a `recentre` step that fixes the spec frame, and a constraint-driven redesign loop.
- **Rules:** municipal disposal rules are hand-transcribed from official pages, each with its source URL. Missing rules stay missing.
- **Security:** per-project tokens (stored hashed, compared in constant time), rate and body limits, strict CSP and security headers, upload checks for type, magic bytes and polyglot files, and secret scanning before commit.
- **Quality:** 78 pytest tests, 74 Vitest tests (geometry, placement limits, room-scan math, WebXR capability detection, anchors, depth sampling and session cleanup with mocks, item readiness, WebGL detection), 4 Playwright end-to-end runs against the production build, including a phone-size touch run from one photographed bottle to a 3D design and a no-WebGL fallback (they fail on any CSP or console error), a 25-scenario design suite, a 4-case redesign suite, a 20-case disposal suite, and a vision evaluation on real TACO litter photos.

## Challenges we ran into
- **Honest vision numbers.** On 150 real TACO litter photos, zero-shot OWLv2 scores mAP@0.5 0.30. It detects bottles (AP 0.60) and cans (0.56) well, but labelled 17 of 34 glass bottles as plastic. Instead of hiding that, we turned it into a safety rule: material guesses must be confirmed.
- **Redesign, not resize.** Making a design fit by scaling the 3D model would be easy and dishonest. Real redesign meant re-running the compiler with the surface as a hard constraint and re-checking material area.
- **Geometry you can trust.** The frontend tests compare rendered bounding boxes against the spec. They caught a real compiler bug: mixed-diameter rows were 0.25 cm off-centre.
- **React 19 + three.js labels.** HTML overlays caused unmount races, so we replaced them with canvas sprite labels.
- **CSP vs WebAssembly.** The strict policy blocked a WebAssembly module used by the AR viewer. The end-to-end console check caught it, and we allowed only `wasm-unsafe-eval`.

## Accomplishments that we're proud of
- 74 of 74 generated designs pass an independent validator, with 0 material, safety, fit or geometry violations.
- Adaptive redesign works: 4/4 cases, including an honest "no feasible design".
- The waste plan never invents a rule: 20/20 disposal cases, including "Local guidance unavailable" where Jersey City publishes nothing.
- Everything runs on free and open tools: open model weights, local inference, free hosting tiers.

## What we learned
- A safety gate built from explicit rules is easier to trust and test than one learned from data.
- Measuring the model on hard real-world data changed the product design for the better.
- "Not recyclable" doesn't mean "trash", and "no rule found" doesn't mean "recyclable". The plan has to say so.

## What's next
- Test the AR room scan and placement on Android ARCore and iOS devices, then tune plane classification and placement.
- Fine-tune the detector on household waste photos, especially glass versus plastic.
- Add more municipalities, and add shelf load limits.
- Add more recipes (cardboard organisers, textile items) and community-shared designs.

## Built with
nextjs, react, typescript, tailwindcss, three.js, react-three-fiber, model-viewer, webxr, fastapi, python, pydantic, sqlalchemy, sqlite, pytorch, transformers, owlv2, playwright, vitest, docker

## Honesty notes for judges
- The "Load the demo inventory" button uses hand-written data, labelled "Demo data" everywhere it appears. Live detection runs on uploaded photos and on the bundled sample photos.
- The AR room scan, AR placement and model-viewer AR are implemented but have not yet been tested on a physical phone. Desktop browsers show the room overview and the labelled 3D preview. Placement scores are rules we wrote (eye level, proportion, height, edge safety), not a learned aesthetic model.
- Vision metrics come from the TACO dataset (outdoor litter), not household scenes. The full report is in `docs/EVALUATION.md`.
- Disposal rules cover NYC and Jersey City only.
