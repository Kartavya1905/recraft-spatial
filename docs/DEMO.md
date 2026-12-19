# Demo video script (2:45 target, limit 3:00)

Record at 1280×800 or larger, with the browser zoom at 100%. Start the backend and frontend (README → Run locally), open http://localhost:3600, and click **New project** first so the screen starts clean. Narration is in quotes. Times are cumulative.

| Time | Screen | Say |
|---|---|---|
| 0:00–0:15 | Landing page | "Most DIY reuse ideas start with a product and send you shopping. ReCraft Spatial starts with the waste you already have and the space you actually have, and only designs what both allow." |
| 0:15–0:40 | Studio → Capture → **Live detection on sample empty-cans.jpg** | "This is a real open-vocabulary detector, OWLv2, running on our server. It finds twenty cans with boxes and confidence. Nothing here is mocked, and the photo's metadata is stripped and never stored." |
| 0:40–1:00 | Inspect: hover a card, show the "Needs confirmation" flags | "The model only proposes. Every material it guessed has to be confirmed. In our evaluation it called half the glass bottles plastic, and glass must never be cut. Can rims need a smooth-edge check." |
| 1:00–1:10 | New project → **Load the demo inventory** (point at the *Demo data* badge) | "For the rest I'll use a labelled demo inventory: two bottles, a box, two cans, a jar, and a lithium battery. The battery is blocked outright." |
| 1:10–1:40 | Design → Generate → click candidates → rotate the 3D model → open "Why other designs were rejected" | "The Circular Design Compiler enumerates recipes against exact quantities. Every design has an allocation table, available equals used plus left, and the 3D geometry is generated from the same spec in real centimetres. Zero-buy designs are marked; anything needing supplies says so." |
| 1:40–2:10 | Use this design → Place: desk fits → click **Bookshelf gap** → *Does not fit (width)* → **Redesign for this surface** | "My shelf gap is 26 centimetres. The 36-centimetre row doesn't fit, and we don't shrink the model. We redesign: same four cups, now a 2-by-2 grid, 19 by 19, rebuilt from the same box. It fits." |
| 2:10–2:25 | AR panel status; Room preview label | "On an Android phone with ARCore this opens camera AR at true scale. On this laptop it honestly says AR isn't available and shows a labelled 3D room preview." *(If you have the phone clip, cut to it here.)* |
| 2:25–2:40 | Build → confirm; Sort → NYC plan with source links → switch to Jersey City | "Only builds you confirm count as reuse. Everything left gets an end state from official city rules with source links: the battery goes to special drop-off in New York. Jersey City doesn't publish a battery rule, so we say 'local guidance unavailable' instead of guessing." |
| 2:40–2:50 | Evaluation page | "And it's measured: 25 of 25 design scenarios, zero safety or quantity violations, 4 of 4 redesign cases, and real detection mAP on TACO, 0.30 with no fine-tuning." |

## Optional phone segment (strongly recommended)
Deploy first (see DEPLOYMENT.md), or serve over HTTPS on your LAN. On an Android phone with Chrome: Place → **View in your room (AR)** → point at the desk → tap to place. Record 10–15 s with the phone's screen recorder.

## Raw footage helper
`npx playwright test --config playwright.video.config.ts` in `frontend/` records the full demo flow at a readable pace into `frontend/test-results/` (WebM). It is useful as b-roll if live recording goes wrong.
