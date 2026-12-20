"""Design contracts: DesignSpec v1, material allocation, candidates and spatial evaluation.

Coordinate system for DesignSpec parts (centimetres):
  x = width (left/right), y = height (up), z = depth (front/back).
  Origin = centre of the design footprint on the supporting surface (y = 0 is the surface).
  ``position_cm`` is the centre of the part. Cylinders stand along +y.
"""
from __future__ import annotations

from typing import Literal

import math

from pydantic import BaseModel, ConfigDict, Field, field_validator

SPEC_VERSION = "1.0"

GeometryType = Literal["box", "cylinder"]
RenderMaterial = Literal["cardboard", "plastic", "glass", "metal", "paper", "soil", "plant",
                         "paint", "twine", "cord", "led", "water"]
Mount = Literal["surface", "wall"]
SurfaceType = Literal["desk", "shelf", "table", "floor", "drawer", "wall"]
DimensionKey = Literal["width", "depth", "height", "elevation"]
DimensionSource = Literal["measured", "estimated", "user_confirmed", "unknown"]
# Which surface types each mount can use. Wall pieces hang on a wall; surface pieces stand on a horizontal surface.
MOUNT_SURFACES: dict[str, tuple[str, ...]] = {
    "surface": ("desk", "shelf", "table", "floor", "drawer"),
    "wall": ("wall",),
}


class DimsCM(BaseModel):
    width: float = Field(gt=0)
    depth: float = Field(gt=0)
    height: float = Field(gt=0)


class PartSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")

    part_id: str
    name: str
    role: str
    source_object_id: str | None  # None = additional (non-inventory) material, e.g. soil
    source_unit: int | None = None
    geometry_type: GeometryType
    # box: width/depth/height; cylinder: diameter/height (+ optional wall thickness)
    dimensions_cm: dict[str, float]
    position_cm: tuple[float, float, float]
    rotation_deg: tuple[float, float, float] = (0.0, 0.0, 0.0)
    material: RenderMaterial
    color_hex: str | None = Field(default=None, pattern=r"^#[0-9a-f]{6}$")  # painted finish colour
    open_top: bool = False


class DesignSpec(BaseModel):
    spec_version: str = SPEC_VERSION
    design_id: str
    recipe_type: str
    dimensions_cm: DimsCM
    parts: list[PartSpec]


class AllocationRow(BaseModel):
    item_id: str
    display_name: str
    available_quantity: int = Field(ge=0)
    allocated_quantity: int = Field(ge=0)
    remaining_quantity: int = Field(ge=0)
    used_by_parts: list[str] = Field(default_factory=list)


class AdditionalMaterial(BaseModel):
    key: str
    name: str
    owned: bool
    reason: str


class ScoreBreakdown(BaseModel):
    reuse: float
    purchases: float
    goal_match: float
    simplicity: float
    fit: float
    total: float


class BuildStep(BaseModel):
    n: int
    text: str
    caution: str | None = None


class DesignCandidate(BaseModel):
    design_id: str
    recipe_type: str
    recipe_name: str
    name: str
    description: str
    params: dict[str, str | int | float]
    plan_version: int
    status: Literal["current", "stale"] = "current"
    spec: DesignSpec
    allocation: list[AllocationRow]
    consumed_item_ids: list[str]
    additional_materials: list[AdditionalMaterial]
    tools_required: list[str]
    safety_notes: list[str]
    steps: list[BuildStep]
    expected_use: str
    score: ScoreBreakdown
    zero_buy: bool
    mount: Mount = "surface"
    finish: str = "natural"
    origin: Literal["generated", "redesign", "restyle"] = "generated"
    parent_design_id: str | None = None


class Rejection(BaseModel):
    recipe_type: str
    reason_code: str
    message: str


class SpatialConstraint(BaseModel):
    model_config = ConfigDict(extra="forbid")

    surface_id: str | None = Field(default=None, max_length=40)
    name: str = Field(default="My surface", min_length=1, max_length=60)
    surface_type: SurfaceType
    available_width_cm: float = Field(gt=1, le=1000)
    available_depth_cm: float = Field(gt=1, le=1000)
    available_height_cm: float = Field(gt=1, le=500)
    clearance_cm: float = Field(default=1.0, ge=0, le=20)
    # ar_scan = measured from planes the phone's AR tracking detected (typically within a few cm).
    measurement_source: Literal["user_confirmed", "user_estimate", "ar_scan"] = "user_confirmed"
    # Height of the surface above the floor (for a wall: the bottom of the free wall area).
    height_from_floor_cm: float | None = Field(default=None, ge=0, le=400)
    # Centre of the surface in the scan's coordinate frame (metres); only meaningful within one AR session.
    scan_position_m: tuple[float, float, float] | None = None
    # Which way the surface faces in the scan frame (degrees about the vertical axis): for a wall, its normal;
    # for a horizontal surface, the direction of its width. Used to draw the captured room in 3D.
    scan_yaw_deg: float | None = Field(default=None, ge=-360, le=360)
    # Where each number came from (AR scans). Anything not "measured"/"user_confirmed" makes a fit provisional.
    dimension_sources: dict[DimensionKey, DimensionSource] | None = None
    # How sure the AR scan was of the surface type (1 = confirmed by the user).
    category_confidence: float | None = Field(default=None, ge=0, le=1)

    @field_validator("scan_position_m")
    @classmethod
    def _finite_position(cls, v: tuple[float, float, float] | None) -> tuple[float, float, float] | None:
        # Session-local AR coordinates: reject NaN/inf and anything implausibly far from the scan origin.
        if v is not None and not all(math.isfinite(x) and abs(x) <= 100 for x in v):
            raise ValueError("scan_position_m must be finite and within 100 m of the scan origin")
        return v


class FitViolation(BaseModel):
    dimension: Literal["width", "depth", "height"]
    required_cm: float
    available_cm: float
    excess_cm: float


class PlacementEvaluation(BaseModel):
    design_id: str
    surface_id: str | None
    surface_name: str
    fits: bool
    rotation_deg: Literal[0, 90]
    footprint_cm: DimsCM
    violations: list[FitViolation]
    margins_cm: dict[str, float]
    warnings: list[str]
    score: float
    # True when a dimension the verdict depends on was estimated or unknown rather than measured/confirmed.
    provisional: bool = False
    unverified: list[str] = Field(default_factory=list)


class RedesignAttempt(BaseModel):
    recipe_type: str
    params: dict[str, str | int | float]
    dimensions_cm: DimsCM | None
    outcome: str


class RedesignResult(BaseModel):
    outcome: Literal["fits_as_is", "fits_rotated", "redesigned", "no_feasible_design"]
    message: str
    original_evaluation: PlacementEvaluation
    design: DesignCandidate | None
    evaluation: PlacementEvaluation | None
    attempts: list[RedesignAttempt]


class PlacementAnchor(BaseModel):
    """Where on the surface the piece should go, relative to the surface centre (cm)."""
    offset_x_cm: float  # + = right
    offset_z_cm: float  # + = towards the viewer (front edge); - = back / against the wall
    mount_height_cm: float | None = None  # wall pieces: centre height above the floor
    rotation_deg: Literal[0, 90] = 0


class PlacementRecommendation(BaseModel):
    design_id: str
    surface_id: str | None
    surface_name: str
    surface_type: str
    compatible: bool
    fits: bool
    score: float
    reasons: list[str]
    cautions: list[str]
    anchor: PlacementAnchor | None
    evaluation: PlacementEvaluation | None


class RoomPlanEntry(BaseModel):
    design: DesignCandidate
    best: PlacementRecommendation | None
    alternatives: list[PlacementRecommendation]
    combined_score: float


class RoomPlan(BaseModel):
    goal: str
    surfaces_considered: int
    entries: list[RoomPlanEntry]
    rejections: list[Rejection]
    message: str
