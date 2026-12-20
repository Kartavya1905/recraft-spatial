# Mobile and browser matrix (QA audit, 2026-12-20)

`frontend/tests/e2e/responsive.spec.ts` visits Landing, Evaluation, Capture and every Studio step (Inspect, Room, Design
with generate, Place, Build, Sort) at each viewport. It fails on:
- sideways scrolling, or an element off-screen outside a scroll or clipped container;
- page errors or console errors;
- on phone widths (<768 px), any button, link, select or input smaller than 24 px.

Screenshots are in `evidence/screens/` as `<browser>-<viewport>-<page>.jpg`. The kept subset covers 320, 375, 768 and
1440 px across five pages; every viewport was tested. The round "N" bubble in local screenshots is the Next.js
dev-mode indicator and does not exist in production.

## Viewports × browsers (local build, final run after fixes)

| Viewport | Edge (Chromium) | Firefox | WebKit (Safari engine) |
|---|---|---|---|
| 320×568 (small phone) | PASS | PASS | NOT TESTED |
| 375×812 (iPhone-size) | PASS | PASS | NOT TESTED |
| 390×844 | PASS | PASS | NOT TESTED |
| 430×932 (large phone) | PASS | PASS | NOT TESTED |
| 768×1024 (tablet) | PASS | PASS | NOT TESTED |
| 1280×800 | PASS | PASS | NOT TESTED |
| 1440×900 | PASS | PASS | NOT TESTED |

The first Edge run failed at 320-430 px on two small tap targets (D-04 Room "✕ remove" 53×16 px; D-05 Sort source
links 16 px tall). Both were fixed and re-run. 1280×800 and 768×1024 failed on a local `429` (one IP running the whole
matrix), which exposed D-02 (no retry on Sort). The sweep now recovers through the app's own **Try again** button.

## Phone-style interaction (Chromium emulation, not a device)

| Test | Setup | Result |
|---|---|---|
| One bottle → confirm → designs → 3D → place | 375×812, `hasTouch`, `isMobile`; touch drag via CDP | PASS (local and production) |
| Same, with a real photo and real OWLv2 detection | `E2E_PHOTO` | PASS (local and production) |
| No WebGL fallback | `getContext` patched to return null | PASS (local and production) |
| Tap targets ≥44 px on the confirm button | measured bounding box | PASS |

The CDP touch helper is Chromium-only and is **not** used in Firefox or WebKit. The cross-browser smoke tests use plain
Playwright pointer and keyboard actions (`click`, `fill`, `selectOption`, `check`) that work in every engine.

## Why WebKit is NOT TESTED

Playwright's WebKit for Windows ships an unsigned `spng.dll`. On this laptop **Windows Smart App Control** blocks it
(Code Integrity events 3033/3077 at 17:05 local, 2026-12-20), so WebKit cannot start: "Host system is missing
dependencies: spng.dll". Turning Smart App Control off would weaken a system security protection and cannot be undone
without reinstalling Windows, so it was left on. Two safe ways to run WebKit later:

1. Docker Desktop + `mcr.microsoft.com/playwright:v1.66.0-noble` (Linux WebKit). Needs a ~2 GB image download, and
   starting Docker Desktop also restarts the other local stacks. Not done without approval.
2. A real iPhone/iPad in Safari against the production URL (the owner's device check).

## Physical devices

| Device check | Status |
|---|---|
| Android Chrome: live WebXR room scan and AR placement | **NOT TESTED** (no device used in this audit) |
| iPhone Safari: Studio workflow, Quick Look / model-viewer AR | **NOT TESTED** |
| Real camera: Camera 360° capture | **NOT TESTED** (only the camera-denied path is tested, C-48) |

No camera video was simulated as AR anywhere. AR placement maths (plane fit, hit-test transforms, clamping) is covered by
unit tests, and the AR UI is checked only for its honest "not available here" state on desktop.
