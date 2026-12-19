"""Secure image intake: content-type sniffing, size/pixel limits, bomb protection, EXIF handling.

The returned image is a fresh RGB pixel buffer with no metadata (EXIF, GPS, ICC, XMP dropped).
Nothing is written to disk.
"""
from __future__ import annotations

import io
import warnings
from dataclasses import dataclass

from PIL import Image, ImageOps, UnidentifiedImageError

from app.core.config import settings

ALLOWED_FORMATS = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}
MAX_PIXELS = 40_000_000
MIN_SIDE = 32

# Make Pillow raise instead of warn on suspicious sizes (decompression-bomb guard).
Image.MAX_IMAGE_PIXELS = MAX_PIXELS


class ImageRejected(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass
class CleanImage:
    image: Image.Image  # RGB, orientation applied, metadata stripped
    width: int
    height: int
    format: str
    original_bytes: int


def _sniff(data: bytes) -> str | None:
    if data[:3] == b"\xff\xd8\xff":
        return "JPEG"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "PNG"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "WEBP"
    return None


def load_clean_image(data: bytes) -> CleanImage:
    if not data:
        raise ImageRejected("EMPTY_FILE", "The uploaded file is empty.")
    if len(data) > settings.max_upload_bytes:
        raise ImageRejected("FILE_TOO_LARGE", f"Images must be at most {settings.max_upload_bytes // (1024 * 1024)} MB.")
    sniffed = _sniff(data)
    if sniffed is None:
        raise ImageRejected("UNSUPPORTED_TYPE", "Only JPEG, PNG and WebP images are supported.")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as probe:
                if probe.format != sniffed or probe.format not in ALLOWED_FORMATS:
                    raise ImageRejected("UNSUPPORTED_TYPE", "File content does not match a supported image type.")
                w, h = probe.size
                if w * h > MAX_PIXELS or max(w, h) > settings.max_image_side:
                    raise ImageRejected("TOO_MANY_PIXELS", "Image dimensions are too large.")
                if min(w, h) < MIN_SIDE:
                    raise ImageRejected("TOO_SMALL", "Image is too small to analyze.")
                probe.verify()  # structural integrity check
            with Image.open(io.BytesIO(data)) as img:
                img.load()
                img = ImageOps.exif_transpose(img)
                rgb = img.convert("RGB")
    except ImageRejected:
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise ImageRejected("TOO_MANY_PIXELS", "Image dimensions are too large.") from None
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError):
        raise ImageRejected("CORRUPT_IMAGE", "The image could not be decoded.") from None
    # Copy pixels into a brand-new image so no metadata survives.
    clean = Image.new("RGB", rgb.size)
    clean.paste(rgb)
    return CleanImage(image=clean, width=clean.width, height=clean.height, format=sniffed, original_bytes=len(data))


def resize_for_inference(img: Image.Image, side: int | None = None) -> Image.Image:
    side = side or settings.inference_side
    if max(img.size) <= side:
        return img
    scale = side / max(img.size)
    return img.resize((max(1, round(img.width * scale)), max(1, round(img.height * scale))), Image.Resampling.LANCZOS)
