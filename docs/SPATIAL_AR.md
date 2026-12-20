# Real-time spatial awareness (WebXR)

What the AR part of ReCraft Spatial does, how it degrades on weaker devices, what has been tested, and the smallest
phone test that proves it. Everything here runs on the phone: no room video, depth data or plane outlines are uploaded.
Only a surface the user explicitly checks or saves (a few numbers in centimetres) is sent to the design API.

## 1. Audit of the previous version (2026-12-20)

| Area | Before | Status now |
|---|---|---|
| Capability check | one `isSessionSupported("immersive-ar")` yes/no | per-feature report from the live session (`lib/xrcaps.ts`) |
| Anchors | requested, never used: the model was a session-local pose and could drift | placed model is anchored to the real plane (`frame.createAnchor(pose, plane.planeSpace)`), followed every frame, "tracking lost" shown |
| Depth sensing | not requested | requested with a fallback ladder; CPU depth drives a bounded obstacle check, GPU depth gives three.js occlusion |
| Surface types | height only | semantic label first, then height + size + shape, with a confidence; unsure surfaces need user confirmation |
| Free height above tops, wall stick-out | a default labelled "AR measured" | stored as `estimated`; any fit that depends on it is marked **provisional** |
| Coverage ring | "Finish scan ✓" at 300° implied a full room | "camera faced N°", always described as a partial room model |
| AR placement | snapped once to the first plane of the right kind, no confirmation, no fit check in AR, only offered when a room plan existed | live reticle preview, tap to place, rotate / move / reset, fit check and redesign inside the same session |
| Coordinates across sessions | not reused (good) | still never reused; surfaces are re-detected in the placement session |
| GPU resources | plane meshes not disposed on update | every geometry/material disposed; session ended on unmount |
| Quick AR (model-viewer) | floor placement even for wall pieces | wall pieces use `ar-placement="wall"`; labelled "no fit check" |

## 2. Capability levels (reported per feature, never inferred from immersive-ar alone)

| Level | Needs (all producing data in this session) | What the user gets |
|---|---|---|
| **A** | plane detection + anchors + depth sensing | measured surface outlines, plane-attached anchors, best-effort obstacle check (CPU depth) or occlusion (GPU depth) |
| **B** | hit-test | reticle placement at true size; fit checked against the user's own measurements for that spot |
| **C** | no AR session (desktop, iPhone Safari, HTTP) | the existing 3D room overview and preview with typed sizes |

Each feature shows as ✓ active (produced data), • granted (accepted, no data yet), ✕ unavailable, ? unknown
(the browser does not expose `enabledFeatures`). Depth is only "active" after a valid depth frame.

## 3. How it works

* `lib/xrsession.ts`: one immersive-ar session. Optional features: `local-floor`, `plane-detection`, `hit-test`,
  `anchors`, `dom-overlay`, `depth-sensing` (`usagePreference: ["cpu-optimized","gpu-optimized"]`,
  `dataFormatPreference: ["luminance-alpha","float32"]`). If the browser rejects the depth request, the session is
  requested again without it; a SecurityError (no user gesture) is not retried. Anchors are created inside the frame
  callback (the API requires an active frame) and attached to the plane under the model. CPU depth is read only for
  the placement volume: 16 × 16 = 256 samples, at most 4 times a second (1 per second when nothing is placed), never
  the full depth image. On end: animation loop stopped, hit-test source cancelled, anchors deleted, every plane mesh
  disposed, renderer disposed, overlay removed; components also end the session when they unmount.
* `lib/spatialscene.ts`: the SpatialScene model. Each surface has a session-local id (follows the XRPlane), centre,
  normal, yaw, width/depth/height/elevation in metres, provenance per dimension (MEASURED / ESTIMATED / USER_CONFIRMED /
  UNKNOWN), category + source + confidence, ± uncertainty, tracking state and last-seen time.
* `lib/freespace.ts`: view projection maths, the depth-based free-space check (clear / obstacle / not observed, plus
  "may hang over an edge"), and footprint-inside-polygon against the plane outline the device measured.
* `lib/arplace.ts`: true-scale poses (rigid matrices, scale exactly 1), wall and table placement, live fit, and the
  ranking that highlights a suggested surface.
* `components/room/ArPlacer.tsx`: the live placement flow. Check fit sends the surface under the model (built from
  this session's plane) as a `constraint` to the existing `evaluate-fit`; Redesign to fit calls the existing
  `redesign` with the same constraint, swaps in the regenerated model at the same spot, re-anchors and re-checks.
  The redesigned design is stored and selected by the server, so the inventory, allocation and build steps stay in
  sync. "Save this surface" adds it to the room with its provenance.
* `components/room/RoomScanner.tsx` + `ScanReview.tsx`: the scan produces candidates; the user reviews them. Unsure or
  unknown surfaces stay unticked until the user picks a type.
* Backend: `SpatialConstraint` gained optional `dimension_sources` and `category_confidence`, and `scan_position_m`
  must be finite and within 100 m. `PlacementEvaluation` gained `provisional` and `unverified`. Old clients are unaffected.

## 4. Honest limits

* **Not tested on a physical phone yet.** All of the above is unit-tested with mocks (feature negotiation, anchors,
  depth sampling rate, cleanup) and the desktop fallback was checked in a browser. Browser emulation is not proof of AR.
* Depth is noisy (a few cm at 1 m, worse further away). The obstacle check flags obvious objects; it is not a
  measurement and says nothing about shelf stability or load. Which depth usage a phone grants (CPU or GPU) decides
  whether you get the obstacle check or occlusion; we never claim both.
* Plane detection cannot see free height above a table or how far a wall piece may stick out: those stay estimated
  until the user types them, and fits depending on them are provisional.
* Chrome on ARCore does not label planes (no "table" / "wall" semantics); classification then uses geometry and asks
  the user when unsure. No furniture recognition is claimed.
* Lighting is a fixed hemisphere + directional light; the contact shadow is a faint rectangle under standing pieces.
  WebXR light estimation is not used.
* iOS: model-viewer's Quick Look (it converts the GLB to USDZ on the device) is offered by the browser only where it
  works, is untested, and has none of the live plane/depth/fit pipeline. A native ARKit/RoomPlan app would be a
  separate future project.
* No FPS or latency figures are reported because none have been measured on a phone.

## 5. Phone acceptance test (Android, Chrome, Google Play Services for AR)

Open https://recraft-spatial.vercel.app over HTTPS. Load the demo inventory, add a table in Room, Find the best
decorations, pick a standing design, go to Place.

| # | Step | Pass when | Evidence |
|---|---|---|---|
| 1 | Place it in my room (live AR) | camera opens; "Device" panel lists each feature | screenshot of the Device panel |
| 2 | Point at a table | faint outline + white reticle; "Suggested: Table top…" | screen recording |
| 3 | Preview | translucent model at true size on the reticle; chip "… cm · true size" | recording |
| 4 | Tap | model turns solid; chip "Anchored to the surface" (or "No anchors on this device") | recording |
| 5 | Walk around 1–2 m | model stays on the same spot | recording |
| 6 | Rotate 90°, Move, Reset | each works; model never changes size | recording |
| 7 | Measure the design with a tape on screen vs. its stated size | within a few cm | photo |
| 8 | Check fit | verdict against "the surface measured in this AR session", provisional if free height not typed | screenshot |
| 9 | Place on a too-small surface → Redesign to fit | new smaller model appears at the same spot and fits, or an honest "no feasible design" | recording |
| 10 | Done | camera light turns off; back on the page; selected design updated if redesigned | screenshot |
| A1 | (if depth active) put a mug in the footprint | "Depth sees something inside this space" | screenshot |
| A2 | (if GPU depth) walk so a real object is in front of the model | model hidden behind it | recording |

Also: Room → AR room scan → turn slowly → Review → confirm types → Add. Pass when the saved surfaces show
"AR measured" plus "height not measured" chips.

## 6. Run locally

```
cd backend && .venv/Scripts/python.exe -m uvicorn app.main:app --port 8600
cd frontend && npm run dev            # http://localhost:3600 (AR needs HTTPS on a phone: use the deployed site)
cd backend && .venv/Scripts/python.exe -m pytest -q      # 78
cd frontend && npx vitest run                             # 74
```
