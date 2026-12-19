"""Image intake security tests + a real-detector test on a bundled sample (skipped without torch)."""
import io
from pathlib import Path

import pytest
from PIL import Image

from app.services.vision.detector import RawDetection, drop_container_boxes, iou, nms, to_items
from app.services.vision.image_io import ImageRejected, load_clean_image, resize_for_inference

SAMPLES = Path(__file__).resolve().parents[2] / "demo" / "samples"


def _img(fmt="JPEG", size=(200, 120), exif_orientation=None) -> bytes:
    im = Image.new("RGB", size, (10, 200, 30))
    b = io.BytesIO()
    kw = {}
    if exif_orientation:
        exif = Image.Exif()
        exif[0x0112] = exif_orientation
        exif[0x8825] = {2: (40.0, 44.0, 0.0)}  # fake GPS IFD
        kw["exif"] = exif
    im.save(b, fmt, **kw)
    return b.getvalue()


def test_accepts_supported_formats():
    for fmt in ("JPEG", "PNG", "WEBP"):
        assert load_clean_image(_img(fmt)).format == fmt


def test_rejects_wrong_content_and_empty():
    with pytest.raises(ImageRejected) as e:
        load_clean_image(b"GIF89a" + b"\x00" * 100)
    assert e.value.code == "UNSUPPORTED_TYPE"
    with pytest.raises(ImageRejected):
        load_clean_image(b"")
    with pytest.raises(ImageRejected) as e:
        load_clean_image(_img()[:200])  # truncated JPEG
    assert e.value.code == "CORRUPT_IMAGE"


def test_rejects_polyglots_and_scripts():
    # JPEG magic bytes followed by HTML/script: sniffing passes, decoding must fail.
    with pytest.raises(ImageRejected) as e:
        load_clean_image(b"\xff\xd8\xff\xe0" + b"<html><script>alert(1)</script></html>" * 20)
    assert e.value.code == "CORRUPT_IMAGE"
    for payload in (b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>",
                    b"<?php echo 1; ?>", b"%PDF-1.7\n"):
        with pytest.raises(ImageRejected) as e:
            load_clean_image(payload)
        assert e.value.code == "UNSUPPORTED_TYPE"


def test_rejects_tiny_and_huge():
    with pytest.raises(ImageRejected):
        load_clean_image(_img(size=(10, 10)))
    with pytest.raises(ImageRejected) as e:
        load_clean_image(_img("PNG", size=(9000, 40)))
    assert e.value.code == "TOO_MANY_PIXELS"


def test_exif_orientation_applied_and_metadata_stripped():
    ci = load_clean_image(_img(size=(200, 120), exif_orientation=6))  # rotate 90°
    assert (ci.width, ci.height) == (120, 200)
    assert not ci.image.info.get("exif")
    assert len(ci.image.getexif()) == 0


def test_resize_for_inference():
    big = Image.new("RGB", (3000, 1500))
    assert max(resize_for_inference(big, 960).size) == 960


def test_nms_and_item_mapping():
    a = RawDetection("metal_can", "q", 0.9, [0.1, 0.1, 0.3, 0.4])
    b = RawDetection("plastic_bottle", "q", 0.5, [0.11, 0.1, 0.31, 0.41])
    c = RawDetection("glass_jar", "q", 0.6, [0.6, 0.6, 0.8, 0.9])
    assert iou(a.bbox, b.bbox) > 0.8
    kept = nms([a, b, c])
    assert [d.label for d in kept] == ["metal_can", "glass_jar"]
    scene = RawDetection("cardboard_box", "q", 0.3, [0.0, 0.0, 1.0, 1.0])
    assert scene not in drop_container_boxes([scene, a, c])
    items = to_items(kept)
    assert items[0].id == "obj_001" and items[0].material.value == "metal"
    assert items[0].provenance.label == "model_predicted" and items[0].dimensions_cm is None


def _torch_ok() -> bool:
    try:
        import torch  # noqa: F401
        import transformers  # noqa: F401
        return True
    except Exception:
        return False


@pytest.mark.skipif(not _torch_ok(), reason="vision extras not installed")
def test_real_detector_on_sample_photos():
    from app.services.vision.detector import detector
    jar = load_clean_image((SAMPLES / "empty-jar.jpg").read_bytes())
    dets = detector.detect(resize_for_inference(jar.image))
    assert any(d.label == "glass_jar" for d in dets)
    cans = load_clean_image((SAMPLES / "empty-cans.jpg").read_bytes())
    dets = detector.detect(resize_for_inference(cans.image))
    assert sum(d.label == "metal_can" for d in dets) >= 5  # multi-object
    for d in dets:
        assert all(0.0 <= v <= 1.0 for v in d.bbox) and d.bbox[0] < d.bbox[2]
