"""Runtime configuration from environment variables only (no secrets are required)."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]  # repo root (recraft-spatial/)


def _bool(name: str, default: bool) -> bool:
    v = os.getenv(name)
    return default if v is None else v.strip().lower() in ("1", "true", "yes", "on")


def _list(name: str, default: str) -> list[str]:
    return [s.strip() for s in os.getenv(name, default).split(",") if s.strip()]


@dataclass(frozen=True)
class Settings:
    app_version: str = "1.0.0"
    environment: str = field(default_factory=lambda: os.getenv("APP_ENV", "development"))
    demo_mode: bool = field(default_factory=lambda: _bool("DEMO_MODE", True))
    vision_enabled: bool = field(default_factory=lambda: _bool("VISION_ENABLED", True))
    vision_model: str = field(default_factory=lambda: os.getenv("VISION_MODEL", "google/owlv2-base-patch16-ensemble"))
    vision_device: str = field(default_factory=lambda: os.getenv("VISION_DEVICE", "auto"))
    vision_threshold: float = field(default_factory=lambda: float(os.getenv("VISION_THRESHOLD", "0.2")))
    vision_timeout_s: float = field(default_factory=lambda: float(os.getenv("VISION_TIMEOUT_S", "90")))
    cors_origins: list[str] = field(default_factory=lambda: _list(
        "CORS_ORIGINS", "http://localhost:3600,http://127.0.0.1:3600"))
    database_url: str = field(default_factory=lambda: os.getenv(
        "DATABASE_URL", f"sqlite:///{(ROOT / 'backend' / 'data' / 'recraft.db').as_posix()}"))
    policy_dir: str = field(default_factory=lambda: os.getenv(
        "POLICY_DIR", str(ROOT / "shared" / "recycling-policies")))
    demo_dir: str = field(default_factory=lambda: os.getenv("DEMO_DIR", str(ROOT / "demo")))
    evaluation_dir: str = field(default_factory=lambda: os.getenv("EVALUATION_DIR", str(ROOT / "docs" / "evaluation")))
    max_upload_bytes: int = field(default_factory=lambda: int(float(os.getenv("MAX_UPLOAD_MB", "8")) * 1024 * 1024))
    max_json_bytes: int = 256 * 1024
    max_image_side: int = 8000
    inference_side: int = 960


settings = Settings()
