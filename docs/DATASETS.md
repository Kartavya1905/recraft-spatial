# Datasets and models

No dataset images are committed. Model weights download into the local Hugging Face cache, or are baked into the Docker image.

## Models used

| Model | Use | License | Source |
|---|---|---|---|
| google/owlv2-base-patch16-ensemble | Open-vocabulary multi-object detection (zero-shot, fixed household-waste text queries) | Apache-2.0 (HF model card, checked 2026-12-19) | https://huggingface.co/google/owlv2-base-patch16-ensemble |

Considered and not used: SigLIP material check (the user confirms the material instead, see EVALUATION §6), Grounding DINO tiny (fallback only; OWLv2 met the latency budget on GPU), and Ultralytics waste checkpoints on HF (no stated licence, AGPL, trained on litter).

## Datasets

| Dataset | Licence | How it is used |
|---|---|---|
| TACO (github.com/pedropro/TACO) | Annotations MIT; images belong to their Flickr authors | **Evaluation only.** `scripts/evaluation/eval_vision.py` downloads `annotations.json` and 150 seeded 640 px thumbnails into `.cache/` (git-ignored). The image IDs are listed in `docs/evaluation/vision_eval.json`, so the subset can be reproduced. Nothing is redistributed |
| Kaggle Garbage Classification (12 classes) | ODbL 1.0, contents "© Original Authors" | Not used: classification only (no boxes), and the image rights are unclear |
| ZeroWaste | Non-commercial, industrial conveyor scenes | Not used |

No model was trained or fine-tuned.

## Demo photos (committed)
See [`demo/samples/ATTRIBUTION.md`](../demo/samples/ATTRIBUTION.md). Two openly licensed photos (CC0 and CC BY 2.0) are used for the "live detection on a sample" buttons.

## Demo inventory (committed)
`demo/scenarios/desk_scene.json` is a hand-written inventory: 2 bottles, a box, 2 cans, a jar and a lithium battery. It is **not model output**. The UI labels it "Demo data" everywhere it appears.
