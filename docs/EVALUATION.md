# Evaluation

Every number here comes from code in this repository. You can reproduce it:

```bash
cd backend
.venv/Scripts/python.exe -m pytest -q                           # 78 unit + API tests
cd .. && backend/.venv/Scripts/python.exe scripts/evaluation/eval_vision.py --n 150   # vision metrics
# design / redesign / disposal suites run live at GET /api/v1/evaluation/summary and on /evaluation
```

## 1. Circular Design Compiler (25 scenarios)

`backend/app/services/evaluation/scenarios.py` defines 25 inventories, among them hazards only, broken glass, moldy cardboard, unconfirmed cans, missing sizes, missing tools, impossible spaces and a large inventory. Each generated design is then **re-validated independently** of the compiler: allocation invariant, over-allocation, double use of one physical object, safety status of every source item, spec dimensions recomputed from the parts, the DesignSpec frame (footprint centred, base at y = 0), and spatial fit.

| Metric | Result |
|---|---|
| Scenarios passing their expectations | **25 / 25** |
| Designs generated | 74 |
| Designs that pass independent validation | **74 / 74 (100%)** |
| Material-quantity violations | 0 |
| Safety violations (blocked item used) | 0 |
| Spatial violations (design exceeds the constraint) | 0 |
| Spec / geometry mismatches | 0 |
| Zero-buy designs | 46 / 74 |
| Items stopped by the safety gate | 19 |

Negative cases behave correctly. A battery-only inventory, broken glass, unconfirmed detections, dirty items, missing sizes, unknown materials, and soft plastic plus food all give **zero designs**, each with explicit rejection reasons. The app never forces a design.

### One plastic bottle (regression, 2026-12-20)

A user photographed one plastic bottle and got no design. Reproduced on the live site and API with real one-bottle TACO photos:

- Detection was fine: one `plastic_bottle`, `requires_confirmation` (material and condition unconfirmed, no size).
- **Root cause 1:** "Confirm detection" confirms the label and material but not the condition, and the size is a separate control. A bottle that looked confirmed was still `requires_confirmation`. The step bar still let the user reach Design, where the compiler skipped the item silently. The screen then listed 8 misleading "no eligible materials" reasons.
- **Root cause 2:** every design a single bottle could make involved cutting (the 1-pot planter). With scissors unticked, one clean bottle had no design at all.

Fix:
- The compiler now names each unused item and what it still needs (`CONDITION_UNCONFIRMED`, `MATERIAL_UNCONFIRMED`, `DIMENSIONS_MISSING`, `UNSAFE_ITEM`, `NO_USABLE_ITEMS`).
- Inspect has a one-tap "Yes: it is plastic, clean and undamaged" confirmation. Accepting the size is still a separate, explicit tap labelled approximate.
- Design shows the blockers and reasons instead of a blank screen.
- Three single-bottle options now go through the same compiler: a zero-cut bud vase, a pen cup and a water propagation jar.

One confirmed 6.5 × 22 cm bottle now gives 5 designs for every goal: the bud vase (two finishes), pen cup, propagation jar and planter. With no tools ticked it still gives the zero-cut bud vase. `backend/tests/test_single_bottle.py` (10 tests) and `frontend/tests/e2e/single-bottle-mobile.spec.ts` (375 × 812 touch viewport) lock this in.

## 2. Adaptive redesign (4 cases)

| Case | Outcome |
|---|---|
| r01: 4-cup row (36 × 10.5 cm) on a 26 cm shelf | **Redesigned** into a 2-row grid, 19 × 19 cm, using the same items |
| r02: design already fits the desk | `fits_as_is` |
| r03: 6 cm niche | `no_feasible_design` (honest failure, no shrinking) |
| r04: shelf insert 30 cm wide into a 20 cm gap | **Redesigned** to 20 × 20 × 7 cm, with new panels cut from the same box |

A redesign re-runs the compiler with the surface as a hard constraint and re-checks material area. The model is never scaled visually.

## 3. Waste plan (20 disposal cases)
Twenty item/condition/city cases, built from the official NYC DSNY and Jersey City DPW pages: **20 / 20 correct**, and every unit gets an end state. Where Jersey City publishes no rule (batteries, textiles, food), the expected and actual answer is "Local guidance unavailable", never a guess.

## 4. Frontend geometry (Vitest, 23 tests)
Real DesignSpecs from the compiler (one per recipe) are turned into three.js geometry. The tests check that:
- the rendered bounding box equals `dimensions_cm` (to within 0.05 cm);
- the scene is in metres, centred, and sitting on y = 0;
- every mesh is traceable to its part and source inventory item;
- manual placement checks clearance, height, and rotation.

This suite found a real bug: mixed-diameter rows were 0.25 cm off-centre. It is fixed in the compiler, and the independent validator now checks for it.

## 5. End-to-end (Playwright, 2 tests, production build)
The full demo flow runs in Microsoft Edge: demo inventory, battery blocked, generate, select, desk fit, shelf misfit, adaptive redesign, shelf fit, confirm build, waste plan (NYC sources), then a switch to Jersey City (honest "Local guidance unavailable"). The test also fails if any CSP violation or uncaught error appears in the console.

## 6. Vision: OWLv2 zero-shot on real litter (TACO)

Full report: [`evaluation/vision_eval.json`](evaluation/vision_eval.json).

- **Data:** 150 TACO images (seed 7, 640 px), 303 labelled objects in 13 mapped classes. Unmapped litter is treated as an ignore region. TACO is outdoor, crushed, dirty and occluded litter, so it is *harder* than the clean household items the app is designed for.
- **Protocol:** class-aware matching at IoU ≥ 0.5, greedy by score, all-point AP. This is a real detection mAP, computed from boxes and scores, not from classification accuracy.

| Metric | Value |
|---|---|
| mAP@0.5 (13 classes) | **0.30** |
| Precision / recall at the app threshold 0.2 | 0.40 / 0.40 |
| Same, excluding glass shards (51 tiny fragments) | 0.41 / 0.48 |
| Objects found with any label (class-agnostic recall) | 62% |
| Best classes (AP) | aerosol can 1.00 (n=5), glass jar 0.67 (n=3), plastic bottle 0.60 (n=75), metal can 0.56 (n=61) |
| Weak classes (AP) | glass bottle 0.03, plastic container 0.00, broken-glass shards 0.00 |
| Latency, RTX 5070 Laptop GPU | 0.40 s per photo warm; about 15 s for model load plus first call |
| Latency, CPU only (Ryzen 9 9955HX, 5 torch threads) | 8.5 s per photo |

**What we changed because of it.** The detector labelled **17 of 34 glass bottles as "plastic bottle"**. A glass bottle treated as plastic could be sent to a "cut with scissors" step. So the safety gate now requires the user to confirm every material the model guessed (`MATERIAL_UNCONFIRMED`) before an item can be reused. The detector proposes; the person confirms.

**Limits.** n is small for the rare classes (paper tube n=1, egg carton n=3). There is no household-scene benchmark with boxes, so performance on the app's intended input (several clean items on a table) is shown qualitatively with the sample photos, not measured. We do not claim a number for it.
