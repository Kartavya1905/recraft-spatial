"""Inventory contracts: detected objects, dimensions, provenance and safety (contract v1).

Bounding boxes are normalized [x_min, y_min, x_max, y_max] in 0..1, origin top-left of the
EXIF-corrected image. All physical sizes are centimetres.
"""
from __future__ import annotations

from enum import Enum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class Material(str, Enum):
    plastic = "plastic"
    cardboard = "cardboard"
    paper = "paper"
    glass = "glass"
    metal = "metal"
    textile = "textile"
    organic = "organic"
    battery_electronic = "battery_electronic"
    unknown = "unknown"


Condition = Literal["clean", "dirty", "damaged", "unknown"]
ItemSource = Literal["vision_model", "demo_fixture", "user_added"]
ProvenanceState = Literal["model_predicted", "user_corrected", "user_confirmed"]
ReuseStatus = Literal["eligible", "requires_confirmation", "blocked"]
Shape = Literal["cylinder", "box", "flat"]

# Hazard / condition flags a user can declare on an item.
ConditionFlag = Literal[
    "smooth_edges",  # cut edges smoothed or taped (needed for cans)
    "sharp_edges",
    "chemical_residue",
    "mold",
    "previously_food",  # container held food (relevant to food-contact use)
    "pressurized",
    "leaking",
]

MIN_CM = 0.5
MAX_CM = 200.0


class Dimensions(BaseModel):
    """Approximate physical size. Cylinders use diameter+height; boxes/flat use width/depth/height."""

    model_config = ConfigDict(extra="forbid")

    shape: Shape
    diameter: float | None = Field(default=None, ge=MIN_CM, le=MAX_CM)
    width: float | None = Field(default=None, ge=MIN_CM, le=MAX_CM)
    depth: float | None = Field(default=None, ge=0.05, le=MAX_CM)
    height: float = Field(ge=0.05, le=MAX_CM)

    @model_validator(mode="after")
    def _shape_fields(self) -> "Dimensions":
        if self.shape == "cylinder":
            if self.diameter is None:
                raise ValueError("cylinder dimensions need a diameter")
            self.width = self.depth = None
        else:
            if self.width is None or self.depth is None:
                raise ValueError(f"{self.shape} dimensions need width and depth")
            self.diameter = None
        return self


class SafetyFlag(BaseModel):
    code: str
    severity: Literal["block", "confirm", "info"]
    message: str


class Provenance(BaseModel):
    label: ProvenanceState = "model_predicted"
    material: ProvenanceState = "model_predicted"
    dimensions: ProvenanceState | None = None  # None = not provided yet
    condition: ProvenanceState | None = None
    quantity: ProvenanceState = "model_predicted"


class InventoryItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(pattern=r"^obj_[0-9]{3,5}$")
    label: str = Field(min_length=1, max_length=40, pattern=r"^[a-z0-9_]+$")
    display_name: str = Field(min_length=1, max_length=60)
    material: Material
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    bbox: list[float] | None = None
    # Every detected instance of this item type (one box per physical object). Same-type detections are
    # grouped into one inventory entry whose quantity is the count; ``bbox`` is the most confident instance.
    instance_bboxes: list[list[float]] = Field(default_factory=list, max_length=50)
    quantity: int = Field(default=1, ge=1, le=50)
    dimensions_cm: Dimensions | None = None
    condition: Condition = "unknown"
    condition_flags: list[ConditionFlag] = Field(default_factory=list)
    source: ItemSource
    provenance: Provenance = Field(default_factory=Provenance)
    # Computed by the safety engine; never trusted from the client.
    reuse_status: ReuseStatus = "requires_confirmation"
    safety_flags: list[SafetyFlag] = Field(default_factory=list)

    @field_validator("bbox")
    @classmethod
    def _bbox(cls, v: list[float] | None) -> list[float] | None:
        if v is None:
            return v
        if len(v) != 4 or any(not (0.0 <= c <= 1.0) for c in v):
            raise ValueError("bbox must be 4 normalized coordinates in 0..1")
        if v[0] >= v[2] or v[1] >= v[3]:
            raise ValueError("bbox must satisfy x_min < x_max and y_min < y_max")
        return v

    @field_validator("instance_bboxes")
    @classmethod
    def _instances(cls, v: list[list[float]]) -> list[list[float]]:
        for b in v:
            cls._bbox(b)
        return v

    @field_validator("condition_flags")
    @classmethod
    def _dedupe(cls, v: list[str]) -> list[str]:
        return sorted(set(v))

    @field_validator("display_name")
    @classmethod
    def _clean_name(cls, v: str) -> str:
        cleaned = "".join(ch for ch in v if ch.isprintable()).strip()
        if not cleaned:
            raise ValueError("display_name cannot be blank")
        return cleaned
