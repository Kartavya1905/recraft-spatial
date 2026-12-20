# Control matrix (QA audit, 2026-12-20)

Every user-facing control, what it should do, what it did, and the automated test that checks the *result*, not
just the click. IDs C-xx match the test titles in `frontend/tests/e2e/smoke.spec.ts`.

**Result key.** **PASS E+F**: passed on local Edge (Chromium) and Firefox (Playwright 1.66). **PASS E**: Edge only (the
spec is Chromium-only because it uses CDP touch). **WebKit: NOT TESTED for every row.** Windows Smart App Control blocks
Playwright WebKit's unsigned `spng.dll` on this machine, and the protection was not turned off (see
MOBILE_BROWSER_MATRIX.md). **NOT TESTED (device)**: needs a real phone; none was used in this audit.

## Landing, header, evaluation

| Page | Control | Expected behavior | Actual behavior | Test result | Defect ID |
|---|---|---|---|---|---|
| Landing | "Start with a photo" | Opens Studio at Capture | Opens Studio, "Capture your waste" | C-01 PASS E+F | |
| Landing | "Try the demo inventory" | Studio with labelled demo data | Demo badge + 5 items, battery "Not for DIY reuse" | C-01 PASS E+F | |
| Landing | "Measured, not claimed" link | Opens /evaluation | /evaluation | C-01 PASS E+F | |
| Header | Logo, Studio, Evaluation | Navigate | Navigate; no page errors | C-01 PASS E+F | |
| Evaluation | (read-only) live metrics | Scenario counts computed by the API | "Design scenarios passed" with n/n | C-01, demo-workflow PASS E+F | |

## Studio shell

| Page | Control | Expected behavior | Actual behavior | Test result | Defect ID |
|---|---|---|---|---|---|
| Studio | Step pills 1-7 | Jump to the step; current step marked | Jumps; `aria-current="step"` | all smoke tests PASS E+F | |
| Studio | New project | Fresh empty project, new ID, no demo badge | New ID in storage, empty inventory | C-81..84 PASS E+F | |
| Studio | Boot with saved project | Reloads the same project | Same ID and items after reload | C-20..33, C-85 PASS E+F | |
| Studio | Boot while API down | Keep project, offer Try again | Was: project replaced. Now: kept, "Try again" restores it | C-85 PASS E+F | D-01 fixed |
| Studio | Error banner "Dismiss" | A failed action explains itself; Dismiss hides it; retry works | Message shown, hidden on Dismiss, retry generates | C-07 PASS E+F | |

## 1 Capture

| Page | Control | Expected behavior | Actual behavior | Test result | Defect ID |
|---|---|---|---|---|---|
| Capture | Choose photo | Opens a single-file picker | Single-file chooser | C-10 PASS E+F | |
| Capture | Take photo | Opens the camera picker (capture) | Single-file chooser | C-10 PASS E+F | |
| Capture | File type check | Text and HEIC refused with a clear message | "Please choose a JPEG, PNG or WebP… HEIC… converted first" | C-10 PASS E+F | |
| Capture | Size check | >8 MB refused | "Photos must be under 8 MB" | C-10 PASS E+F | |
| Capture | Fake .jpg | Refused before upload, no broken preview | Was: broken preview. Now: "could not be opened as a photo" | C-10 PASS E+F | D-08 fixed |
| Capture | Analyze photo | Disabled until a valid photo; runs real OWLv2 | Disabled correctly; real detection on a photo | C-10 PASS E+F; single-bottle with E2E_PHOTO PASS E | |
| Capture | Live detection on sample (×2) | Real model on the bundled photo, never labelled demo | Model-provenance items, no demo badge (local OWLv2); production API 12.2 s cold / 1.7 s warm | C-18 PASS E+F (empty-jar.jpg); production by curl | |
| Capture | Load the demo inventory | Labelled demo data | 5 items + "Demo data" badge | C-17 PASS E+F | |
| Capture | Add items by hand → | Opens Inspect, Continue locked | Inspect, Continue disabled | C-10 PASS E+F | |

## 2 Inspect

| Page | Control | Expected behavior | Actual behavior | Test result | Defect ID |
|---|---|---|---|---|---|
| Inspect | Quantity + / − | Changes count; never below 1 | 2→3→2; − disabled at 1 | C-20 PASS E+F | |
| Inspect | Split off (sizes) | New entry with its own size | Original 1, new entry Ø9 cm | C-20 PASS E+F | |
| Inspect | Size fields + Save size | 0 and >200 refused; valid saves | Save disabled for 0 and 250; 38 saves | C-20 PASS E+F | |
| Inspect | Safety flag boxes | Recompute status on the server | Chemical residue → "Not for DIY reuse"; untick → Reusable | C-20 PASS E+F | |
| Inspect | Condition menu | Dirty needs confirmation, no shortcut | "Needs confirmation", no quick-confirm | C-20 PASS E+F | |
| Inspect | Material / label menus | Correction kept | Kept | C-20 PASS E+F | |
| Inspect | Quick confirm ("Yes: it is …") | One tap confirms material + clean + undamaged | Can: rims wording; becomes Reusable with size | C-20, single-bottle PASS E+F | |
| Inspect | Accept approximate size | Typical size, labelled approximate; never lost to a parallel save | Was: lost when tapped right after Confirm (Firefox). Now waits for the running save; API serialises writes | C-20, C-55, single-bottle PASS E+F; `test_concurrency` | D-12 fixed |
| Inspect | Remove (false detection) | Item gone, survives reload | Gone after reload | C-20 PASS E+F | |
| Inspect | Add missed item | Adds with chosen type | New entry | C-20 PASS E+F | |
| Inspect | Battery | Blocked, explains, no shortcut | "cannot be reused safely", no button | C-20 PASS E+F | |
| Inspect | Continue to your room → | Disabled until ≥1 ready item | Disabled / enabled correctly | C-10, single-bottle PASS E+F | |

## 3 Room

| Page | Control | Expected behavior | Actual behavior | Test result | Defect ID |
|---|---|---|---|---|---|
| Room | Live AR scan (Android) | Disabled with reason when WebXR is missing | "Not available here" on desktop | C-40 PASS E+F | |
| Room | Live AR scan on a phone | Detect planes, measure, save | — | NOT TESTED (device) | |
| Room | Camera 360° capture | Clear message if camera denied; Back returns | "Camera not available…", Back works, manual form still there | C-48 PASS E+F | |
| Room | Camera 360° with a real camera | Frames every 30°, mark spots | — | NOT TESTED (device) | |
| Room | Surface form | Width 0, −5, empty, 5000 refused; valid adds | Add disabled for each; valid adds | C-40 PASS E+F | |
| Room | Edit saved surface + Save changes | Persists | Value kept after reload | C-40 PASS E+F | |
| Room | ✕ remove | Removes; tap target ≥24 px on phones | Was 53×16 px; now ≥32 px | C-40 + responsive PASS E+F | D-04 fixed |
| Room | Find the best decorations → | Room-aware ranking | "…have a spot in your room", "Best spot" | C-40 PASS E+F | |
| Room | Skip: design without a room → | Opens Design | Opens Design | single-bottle PASS E | |

## 4 Design

| Page | Control | Expected behavior | Actual behavior | Test result | Defect ID |
|---|---|---|---|---|---|
| Design | Goal menu | Saved on the server | Value kept after reload | C-50 PASS E+F | |
| Design | Tool boxes | Change at once; no tools → zero-cut only | Was: lagged. Now optimistic; only bud vases + MISSING_TOOL reasons | C-55 PASS E+F | D-07 fixed |
| Design | Generate all designs | Ranked by score, best first | Scores sorted descending | C-50 PASS E+F | |
| Design | Candidate card | Opens preview with matching geometry | Heading + "geometry matches spec" | C-50, single-bottle PASS E+F | |
| Design | Finish buttons | New version, finish pressed | `aria-pressed`, "painted sage" | C-50 PASS E+F | |
| Design | Download GLB | Valid binary glTF | Magic `glTF`, >500 bytes | C-50 PASS E+F | |
| Design | For my room / All designs | Toggle views | Toggles | C-50 PASS E+F | |
| Design | Why other designs were rejected | Lists reason codes | MISSING_TOOL etc. | C-55 PASS E+F | |
| Design | Not-ready card → Confirm items | Explains and links to Inspect | Card + button | single-bottle PASS E | |
| Design | Stale notice | Shown after an inventory change | "Previous designs are out of date" | C-81 PASS E+F | |
| Design | 3D viewer drag / pinch | Rotates | Screenshot changes after touch drag | single-bottle PASS E (CDP touch, Chromium only) | |
| Design | No WebGL | Fallback with real sizes, never blank | Fallback card with dimensions | single-bottle PASS E | |
| Design | Use this design → | Opens Place | Opens Place | C-61, demo-workflow PASS E+F | |

## 5 Place

| Page | Control | Expected behavior | Actual behavior | Test result | Defect ID |
|---|---|---|---|---|---|
| Place | Go to designs (no design) | Back to Design | Works | C-61 PASS E+F | |
| Place | Spot list | Selects a surface; shows fit | "Fits Study desk corner" / "Does not fit Bookshelf gap" | C-61 PASS E+F | |
| Place | Move sliders | Move within range | Value changes | C-61 PASS E+F | |
| Place | Back to best spot | Restores the recommended placement | Same value as before | C-61 PASS E+F | |
| Place | Rotate 90° | Rotates, clamped in range | Works | C-61 PASS E+F | |
| Place | Redesign for this surface | Same materials, now fits | "using only your materials", "Fits Bookshelf gap" | C-61, demo-workflow PASS E+F | |
| Place | Start live AR | Disabled without WebXR | Disabled on desktop | C-61 PASS E+F | |
| Place | Live AR place / move / rotate / check fit / save | Works in WebXR | — | NOT TESTED (device); AR maths covered by unit tests | |
| Place | Quick AR viewer (model-viewer) | Opens AR on a phone | — | NOT TESTED (device) | |
| Place | Continue to build → | Opens Build | Opens Build | C-71 PASS E+F | |

## 6 Build and 7 Sort

| Page | Control | Expected behavior | Actual behavior | Test result | Defect ID |
|---|---|---|---|---|---|
| Build | Step check boxes | Tick / untick | Works | C-71 PASS E+F | |
| Build | I built this. Count it as reused | Counted once, survives reload | Confirmed; button gone; still there after reload; API 409 on repeat | C-71 PASS E+F; `test_build_is_counted_once` | |
| Sort | Municipality menu | Rules per city; unknown stays unknown | NYC → Jersey City changes guidance | C-71 PASS E+F | |
| Sort | Disposition cards | Every unit accounted for | "7/7 items accounted for" | C-71 PASS E+F | |
| Sort | Source links | Official https pages, ≥24 px on phones | nyc.gov / Jersey City only; now ≥28 px | C-71 + responsive PASS E+F | D-05 fixed |
| Sort | Authority contact | Link only when a contact exists | Was `#`; now no link without contact | code + C-71 | D-06 fixed |
| Sort | Try again (plan error) | Re-requests the plan | Recovers after a 429 | responsive PASS E | D-02 fixed |
