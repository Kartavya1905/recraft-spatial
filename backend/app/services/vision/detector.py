"""Vision adapter: OWLv2 open-vocabulary detection -> structured inventory items.

The model is loaded lazily on first use. If torch/transformers or the weights are unavailable,
``status()`` reports it and the API returns VISION_UNAVAILABLE; nothing is ever faked.
Detector output is untrusted: labels are mapped through a fixed allowlist and every item is
validated by the InventoryItem schema and the safety engine downstream.
"""
from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass

from PIL import Image

from app.core.catalog import DETECTOR_QUERIES, label_info
from app.core.config import settings
from app.schemas.inventory import InventoryItem, Provenance

log = logging.getLogger("recraft.vision")


@dataclass
class RawDetection:
    label: str
    query: str
    score: float
    bbox: list[float]  # normalized xyxy


def iou(a: list[float], b: list[float]) -> float:
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / union if union > 0 else 0.0


def nms(dets: list[RawDetection], thr: float = 0.5, max_det: int = 20) -> list[RawDetection]:
    """Class-agnostic NMS: one physical object should yield one item."""
    keep: list[RawDetection] = []
    for d in sorted(dets, key=lambda d: -d.score):
        if all(iou(d.bbox, k.bbox) < thr for k in keep):
            keep.append(d)
        if len(keep) >= max_det:
            break
    return keep


def drop_container_boxes(dets: list[RawDetection], frac: float = 0.85) -> list[RawDetection]:
    """Remove giant boxes that mostly contain several other detections (scene-level false positives)."""
    out = []
    for d in dets:
        area = (d.bbox[2] - d.bbox[0]) * (d.bbox[3] - d.bbox[1])
        inside = 0
        for o in dets:
            if o is d:
                continue
            ix = max(0.0, min(d.bbox[2], o.bbox[2]) - max(d.bbox[0], o.bbox[0]))
            iy = max(0.0, min(d.bbox[3], o.bbox[3]) - max(d.bbox[1], o.bbox[1]))
            oa = (o.bbox[2] - o.bbox[0]) * (o.bbox[3] - o.bbox[1])
            if oa > 0 and ix * iy / oa > 0.9:
                inside += 1
        if area > frac * 0.5 and inside >= 2:
            continue
        out.append(d)
    return out


def to_items(dets: list[RawDetection], source: str = "vision_model", start: int = 1) -> list[InventoryItem]:
    """One inventory entry per item type: same-label detections are grouped, quantity = how many were found.

    The user then adjusts the count (adds missed ones, removes false ones) and can split off a different
    size. Every instance box is kept so the photo overlay still shows each detected object.
    """
    groups: dict[str, list[RawDetection]] = {}
    for d in sorted(dets, key=lambda d: -d.score):
        groups.setdefault(label_info(d.label).label, []).append(d)
    items = []
    for i, (label, members) in enumerate(groups.items(), start=start):
        info = label_info(label)
        boxes = [[round(c, 4) for c in m.bbox] for m in members][:50]
        items.append(InventoryItem(
            id=f"obj_{i:03d}", label=info.label, display_name=info.display_name, material=info.material,
            confidence=round(members[0].score, 3), bbox=boxes[0], instance_bboxes=boxes,
            quantity=min(50, len(members)), dimensions_cm=None, condition="unknown", source=source,  # type: ignore[arg-type]
            provenance=Provenance(label="model_predicted", material="model_predicted"),
        ))
    return items


class OwlV2Detector:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._model = None
        self._processor = None
        self._device = "cpu"
        self._error: str | None = None
        self.load_seconds: float | None = None

    def importable(self) -> bool:
        try:
            import torch  # noqa: F401
            import transformers  # noqa: F401
        except Exception:  # pragma: no cover - depends on environment
            return False
        return True

    def status(self) -> dict:
        return {
            "enabled": settings.vision_enabled,
            "available": settings.vision_enabled and self.importable() and self._error is None,
            "loaded": self._model is not None,
            "model": settings.vision_model,
            "device": self._device if self._model is not None else None,
            "error": "model failed to load" if self._error else None,
        }

    def _load(self) -> None:
        if self._model is not None:
            return
        import torch
        from transformers import Owlv2ForObjectDetection, Owlv2Processor

        t0 = time.perf_counter()
        dev = settings.vision_device
        if dev == "auto":
            dev = "cuda" if torch.cuda.is_available() else "cpu"
        try:
            self._processor = Owlv2Processor.from_pretrained(settings.vision_model)
            self._model = Owlv2ForObjectDetection.from_pretrained(settings.vision_model).to(dev).eval()
            self._device = dev
        except Exception as e:  # pragma: no cover - network/weights failures
            self._error = type(e).__name__
            log.error("vision model load failed: %s", type(e).__name__)
            raise
        self.load_seconds = round(time.perf_counter() - t0, 2)

    def detect(self, img: Image.Image, threshold: float | None = None) -> list[RawDetection]:
        import torch

        thr = settings.vision_threshold if threshold is None else threshold
        with self._lock:
            self._load()
            assert self._processor is not None and self._model is not None
            queries = [q for q, _ in DETECTOR_QUERIES]
            inputs = self._processor(text=[queries], images=img, return_tensors="pt").to(self._device)
            with torch.inference_mode():
                outputs = self._model(**inputs)
            # OWLv2 pads images to a square; boxes are relative to the padded square.
            side = max(img.width, img.height)
            res = self._processor.post_process_grounded_object_detection(
                outputs, threshold=thr, target_sizes=[(side, side)])[0]
        dets = []
        for box, score, lab in zip(res["boxes"].tolist(), res["scores"].tolist(), res["labels"].tolist()):
            x0, y0, x1, y1 = box
            x0, x1 = max(0.0, x0) / img.width, min(img.width, x1) / img.width
            y0, y1 = max(0.0, y0) / img.height, min(img.height, y1) / img.height
            if x1 - x0 < 0.01 or y1 - y0 < 0.01:
                continue
            q, label = DETECTOR_QUERIES[int(lab)]
            dets.append(RawDetection(label=label, query=q, score=float(score),
                                     bbox=[min(1.0, x0), min(1.0, y0), min(1.0, x1), min(1.0, y1)]))
        return drop_container_boxes(nms(dets))


detector = OwlV2Detector()
