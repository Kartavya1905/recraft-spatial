# Demo video script (2:45 target, limit 3:00)

Record at 1280×800 or larger, with the browser zoom at 100%. Start the backend and frontend (README → Run locally), open http://localhost:3600, and click **New project** first so the screen starts clean. Narration is in quotes. Times are cumulative.

| Time | Screen | Say |
|---|---|---|
| 0:00–0:15 | Landing page | "Most DIY reuse ideas start with a product and send you shopping. ReCraft Spatial starts with the waste you already have and the space you actually have, and only designs what both allow." |
| 0:15–0:40 | Studio → Capture → **Live detection on sample empty-cans.jpg** | "This is a real open-vocabulary detector, OWLv2, running on our server. It finds twenty cans with boxes and confidence. Nothing here is mocked, and the photo's metadata is stripped and never stored." |
| 0:40–1:00 | Inspect: hover a card, show the "Needs confirmation" flags | "The model only proposes. Every material it guessed has to be confirmed. In our evaluation it called half the glass bottles plastic, and glass must never be cut. Can rims need a smooth-edge check." |
| 1:00–1:10 | Inspect: the single **Metal can × 20** card; press **+**, then **Split them off** (e.g. 6 taller cans) | "Twenty cans are one card with a count, not twenty cards. I can change the count, or split off the ones that are a different size." |
| 1:10–1:20 | New project → **Load the demo inventory** (point at the *Demo data* badge) → Continue to your room | "For the rest I'll use a labelled demo inventory. The lithium battery is blocked outright." |
| 1:20–1:40 | Room: the three capture options → add a **wall** with the form (or show the phone scan clip) → room overview | "Now the room. On an Android phone you turn around once and WebXR measures the walls, tables and shelves. Here I add a wall and a table by hand." |
| 1:40–2:05 | **Find the best decorations** → For my room list with 📍 best spots → pick the wall garden → finish **Painted terracotta** | "ReCraft picks decorations your materials allow, and the spot where each looks best. The wall garden goes on the wall, centred at eye level. Paint is an extra supply, and it says so." |
| 2:05–2:25 | Use this design → Place: recommended spot with reasons, room overview, wall preview; then a desk design: Bookshelf gap → **Redesign** | "Here's why it picked that spot. And if something doesn't fit, we redesign it from the same materials. We never shrink the model." *(Phone clip of AR placement here if you have it.)* |
| 2:25–2:40 | Build → confirm; Sort → NYC plan with source links → switch to Jersey City | "Only builds you confirm count as reuse. Everything left gets an end state from official city rules with source links: the battery goes to special drop-off in New York. Jersey City doesn't publish a battery rule, so we say 'local guidance unavailable' instead of guessing." |
| 2:40–2:50 | Evaluation page | "And it's measured: 25 of 25 design scenarios, zero safety or quantity violations, 4 of 4 redesign cases, and real detection mAP on TACO, 0.30 with no fine-tuning." |

## Phone segment (strongly recommended, and test it first)
Open https://recraft-spatial.vercel.app on an Android phone with Chrome and Google Play Services for AR. Room → **AR room scan** → turn slowly (faint outlines show measured surfaces) → Review → confirm types → Add. Then Find the best decorations → pick one → Place → **Place it in my room (live AR)** → tap to place → walk around → Check fit. The full checklist is in docs/SPATIAL_AR.md. Record 10–15 s of each with the phone's screen recorder. These flows are untested on a device: if they misbehave, use the desktop flow and say AR is untested.

## Raw footage helper
`npx playwright test --config playwright.video.config.ts` in `frontend/` records the full demo flow at a readable pace into `frontend/test-results/` (WebM). It is useful as b-roll if live recording goes wrong.
