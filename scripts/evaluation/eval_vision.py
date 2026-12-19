"""Measure the OWLv2 detector on a fixed, seeded subset of TACO (real-world litter photos).

Ground truth: TACO bounding boxes (annotations MIT licensed, github.com/pedropro/TACO). Images are
fetched from TACO's own image host into .cache/ (git-ignored) and never committed.

Protocol
- TACO categories are mapped to ReCraft labels (MAPPING). Images with at least one mapped object are eligible.
- Unmapped TACO objects are "ignore regions": a detection overlapping one (IoU >= 0.5) is neither TP nor FP.
- Class-aware matching at IoU >= 0.5, greedy by score (VOC style). AP is all-point interpolated.
- Precision / recall are reported at the app's operating threshold; AP uses detections down to 0.05.
- Images whose thumbnail orientation disagrees with the annotation size are skipped (EXIF issues in TACO).

Run from repo root:  backend/.venv/Scripts/python.exe scripts/evaluation/eval_vision.py --n 60
"""
from __future__ import annotations

import argparse
import json
import platform
import random
import sys
import time
import urllib.request
from collections import defaultdict
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from PIL import Image, ImageOps  # noqa: E402

from app.core.config import settings  # noqa: E402
from app.services.vision.detector import OwlV2Detector, iou  # noqa: E402

CACHE = ROOT / ".cache" / "taco"
ANN_URL = "https://raw.githubusercontent.com/pedropro/TACO/master/data/annotations.json"
OUT = ROOT / "docs" / "evaluation" / "vision_eval.json"

MAPPING = {
    "Clear plastic bottle": "plastic_bottle", "Other plastic bottle": "plastic_bottle",
    "Drink can": "metal_can", "Food Can": "metal_can",
    "Aerosol": "aerosol_can",
    "Glass bottle": "glass_bottle", "Glass jar": "glass_jar",
    "Corrugated carton": "cardboard_box", "Pizza box": "cardboard_box",
    "Egg carton": "egg_carton", "Toilet tube": "paper_tube",
    "Battery": "battery", "Broken glass": "broken_glass", "Food waste": "food_waste",
    "Single-use carrier bag": "plastic_bag", "Polypropylene bag": "plastic_bag", "Garbage bag": "plastic_bag",
    "Other plastic container": "plastic_container", "Tupperware": "plastic_container",
    "Spread tub": "plastic_container", "Disposable food container": "plastic_container",
    "Normal paper": "paper", "Magazine paper": "paper",
}


def fetch(url: str, dest: Path) -> bool:
    if dest.exists() and dest.stat().st_size > 0:
        return True
    dest.parent.mkdir(parents=True, exist_ok=True)
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "recraft-eval/1.0"})
        with urllib.request.urlopen(req, timeout=30) as r:  # noqa: S310 - fixed https hosts
            dest.write_bytes(r.read())
        return True
    except Exception as e:  # noqa: BLE001
        print(f"  skip {url}: {type(e).__name__}")
        return False


def load_aligned(path: Path, w: int, h: int) -> Image.Image | None:
    img = Image.open(path)
    target = w / h
    for candidate in (img, ImageOps.exif_transpose(img)):
        if abs(candidate.width / candidate.height - target) / target < 0.02:
            return candidate.convert("RGB")
    return None


def average_precision(scores_tp: list[tuple[float, bool]], n_gt: int) -> float:
    if n_gt == 0:
        return float("nan")
    scores_tp.sort(key=lambda t: -t[0])
    tp = fp = 0
    prec, rec = [], []
    for _, is_tp in scores_tp:
        tp += is_tp
        fp += not is_tp
        prec.append(tp / (tp + fp))
        rec.append(tp / n_gt)
    # all-point interpolation
    ap, prev_r = 0.0, 0.0
    for i in range(len(prec)):
        p_interp = max(prec[i:])
        ap += (rec[i] - prev_r) * p_interp
        prev_r = rec[i]
    return ap


def match(dets, gts, ignores):
    """Returns per-detection outcome: True (TP), False (FP), None (ignored); and matched GT count."""
    used = [False] * len(gts)
    out = []
    for d in sorted(dets, key=lambda d: -d.score):
        best, bi = 0.0, -1
        for i, g in enumerate(gts):
            if used[i] or g["label"] != d.label:
                continue
            v = iou(d.bbox, g["bbox"])
            if v > best:
                best, bi = v, i
        if best >= 0.5:
            used[bi] = True
            out.append((d, True))
        elif any(iou(d.bbox, g) >= 0.5 for g in ignores) or any(iou(d.bbox, g["bbox"]) >= 0.5 for g in gts):
            # overlaps an unmapped object, or a GT object already matched / of another class
            same_obj_other_class = any(iou(d.bbox, g["bbox"]) >= 0.5 for g in gts)
            out.append((d, False if same_obj_other_class else None))
        else:
            out.append((d, False))
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=60)
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--op-threshold", type=float, default=settings.vision_threshold)
    ap.add_argument("--cpu-latency", type=int, default=5, help="images to time on CPU (0 = skip)")
    args = ap.parse_args()

    if not fetch(ANN_URL, CACHE / "annotations.json"):
        sys.exit("could not fetch TACO annotations")
    data = json.loads((CACHE / "annotations.json").read_text(encoding="utf-8"))
    cats = {c["id"]: c["name"] for c in data["categories"]}
    by_img = defaultdict(list)
    for a in data["annotations"]:
        by_img[a["image_id"]].append(a)
    eligible = [im for im in data["images"] if any(cats[a["category_id"]] in MAPPING for a in by_img[im["id"]])]
    rng = random.Random(args.seed)
    rng.shuffle(eligible)

    det = OwlV2Detector()
    samples = []
    skips = {"no_thumbnail_url": 0, "download_failed": 0, "orientation_mismatch": 0}
    for im in eligible:
        if len(samples) >= args.n:
            break
        url = im.get("flickr_640_url")
        if not url:
            skips["no_thumbnail_url"] += 1
            continue
        path = CACHE / "img" / f"{im['id']}.jpg"
        if not fetch(url, path):
            skips["download_failed"] += 1
            continue
        img = load_aligned(path, im["width"], im["height"])
        if img is None:
            skips["orientation_mismatch"] += 1
            continue
        gts, ignores = [], []
        for a in by_img[im["id"]]:
            x, y, w, h = a["bbox"]
            box = [x / im["width"], y / im["height"], (x + w) / im["width"], (y + h) / im["height"]]
            name = cats[a["category_id"]]
            (gts.append({"label": MAPPING[name], "bbox": box}) if name in MAPPING else ignores.append(box))
        samples.append((im, img, gts, ignores))
    print(f"evaluating {len(samples)} images, skipped {skips}")

    # warm-up (model load + CUDA init) excluded from latency
    t0 = time.perf_counter()
    det.detect(samples[0][1], threshold=0.05)
    warmup_s = time.perf_counter() - t0

    per_class_scores: dict[str, list[tuple[float, bool]]] = defaultdict(list)
    n_gt: dict[str, int] = defaultdict(int)
    op = {"tp": 0, "fp": 0, "fn": 0}
    op_class = defaultdict(lambda: {"tp": 0, "fp": 0, "gt": 0})
    agnostic_hits, total_gt = 0, 0
    confusion: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    lat = []
    for im, img, gts, ignores in samples:
        t = time.perf_counter()
        dets = det.detect(img, threshold=0.05)
        lat.append(time.perf_counter() - t)
        for g in gts:
            n_gt[g["label"]] += 1
            op_class[g["label"]]["gt"] += 1
        for d, outcome in match(dets, gts, ignores):
            if outcome is not None:
                per_class_scores[d.label].append((d.score, outcome))
        op_dets = [d for d in dets if d.score >= args.op_threshold]
        res = match(op_dets, gts, ignores)
        tp = sum(1 for _, o in res if o is True)
        fp = sum(1 for _, o in res if o is False)
        op["tp"] += tp
        op["fp"] += fp
        op["fn"] += len(gts) - tp
        for d, o in res:
            if o is True:
                op_class[d.label]["tp"] += 1
            elif o is False:
                op_class[d.label]["fp"] += 1
        total_gt += len(gts)
        for g in gts:
            best = max(op_dets, key=lambda d: iou(d.bbox, g["bbox"]), default=None)
            hit = best is not None and iou(best.bbox, g["bbox"]) >= 0.5
            agnostic_hits += hit
            confusion[g["label"]][best.label if hit else "(missed)"] += 1

    aps = {k: average_precision(per_class_scores.get(k, []), n) for k, n in n_gt.items()}
    classes_with_gt = sorted(aps)
    m_ap = sum(aps[k] for k in classes_with_gt) / len(classes_with_gt)
    nb = {k: v for k, v in op_class.items() if k != "broken_glass"}
    nb_tp, nb_fp, nb_gt = (sum(v[f] for v in nb.values()) for f in ("tp", "fp", "gt"))
    excl_bg = {"precision": round(nb_tp / max(1, nb_tp + nb_fp), 3), "recall": round(nb_tp / max(1, nb_gt), 3),
               "gt_objects": nb_gt,
               "why": "TACO annotates every glass shard separately; shards are tiny fragments and dominate the "
                      "class counts. ReCraft never reuses broken glass (the safety gate blocks it)."}
    prec = op["tp"] / max(1, op["tp"] + op["fp"])
    rec = op["tp"] / max(1, op["tp"] + op["fn"])

    import torch
    gpu = torch.cuda.get_device_name(0) if torch.cuda.is_available() else None
    cpu_lat = None
    if args.cpu_latency:
        prev = settings.vision_device
        object.__setattr__(settings, "vision_device", "cpu")  # frozen dataclass: local override for timing only
        cpu_det = OwlV2Detector()
        cpu_det.detect(samples[0][1])  # load
        ts = []
        for _, img, _, _ in samples[1:1 + args.cpu_latency]:
            t = time.perf_counter()
            cpu_det.detect(img)
            ts.append(time.perf_counter() - t)
        cpu_lat = {"images": len(ts), "mean_s": round(sum(ts) / len(ts), 2), "max_s": round(max(ts), 2),
                   "threads": torch.get_num_threads()}
        object.__setattr__(settings, "vision_device", prev)

    report = {
        "generated_on": date.today().isoformat(),
        "model": settings.vision_model,
        "task": "open-vocabulary object detection (zero-shot, no fine-tuning)",
        "dataset": {
            "name": "TACO (Trash Annotations in Context), seeded subset",
            "source": "https://github.com/pedropro/TACO",
            "annotation_license": "MIT (annotations); images belong to their Flickr authors and are not redistributed",
            "images_evaluated": len(samples), "images_skipped": skips, "seed": args.seed,
            "image_ids": [s[0]["id"] for s in samples], "image_resolution": "TACO 640px thumbnails",
            "category_mapping": MAPPING,
            "note": "Outdoor litter photos: crushed, dirty, partially occluded objects. Harder than the app's "
                    "intended input (clean household items laid out on a table).",
        },
        "protocol": {"iou_threshold": 0.5, "class_aware": True, "ignore_unmapped_objects": True,
                     "ap_interpolation": "all-point", "ap_min_score": 0.05,
                     "operating_threshold": args.op_threshold, "max_detections_per_image": 20},
        "metrics": {
            "mAP@0.5": round(m_ap, 3),
            "AP@0.5_per_class": {k: {"ap": round(aps[k], 3), "gt_objects": n_gt[k]} for k in classes_with_gt},
            "at_operating_threshold": {
                "precision": round(prec, 3), "recall": round(rec, 3),
                "tp": op["tp"], "fp": op["fp"], "fn": op["fn"],
                "class_agnostic_recall": round(agnostic_hits / max(1, total_gt), 3),
                "per_class": {k: {"precision": round(v["tp"] / max(1, v["tp"] + v["fp"]), 3),
                                  "recall": round(v["tp"] / max(1, v["gt"]), 3), "gt_objects": v["gt"]}
                              for k, v in sorted(op_class.items()) if v["gt"] or v["fp"]},
            },
            "ground_truth_objects": total_gt,
            "confusion_true_to_predicted": {k: dict(sorted(v.items(), key=lambda t: -t[1]))
                                            for k, v in sorted(confusion.items())},
            "at_operating_threshold_excluding_broken_glass": excl_bg,
        },
        "latency": {
            "device": det._device, "gpu": gpu, "cpu": platform.processor() or platform.machine(),
            "model_load_and_first_call_s": round(warmup_s, 2),
            "warm_mean_s": round(sum(lat) / len(lat), 3), "warm_max_s": round(max(lat), 3),
            "cpu_only": cpu_lat,
        },
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({k: report[k] for k in ("metrics", "latency")}, indent=2))


if __name__ == "__main__":
    main()
