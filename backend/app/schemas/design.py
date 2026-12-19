"""Design contracts: DesignSpec v1, material allocation, candidates and spatial evaluation.

Coordinate system for DesignSpec parts (centimetres):
  x = width (left/right), y = height (up), z = depth (front/back).
  Origin = centre of the design footprint on the supporting surface (y = 0 is the surface).
  ``position_cm`` is the centre of the part. Cylinders stand along +y.
"""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

SPEC_VERSION = "1.0"

GeometryType = Literal["box", "cylinder"]
RenderMaterial = Literal["cardboard", "plastic", "glass", "metal", "paper", "soil", "plant"]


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
    origin: Literal["generated", "redesign"] = "generated"
    parent_design_id: str | None = None


class Rejection(BaseModel):
    recipe_type: str
    reason_code: str
    message: str


class SpatialConstraint(BaseModel):
    model_config = ConfigDict(extra="forbid")

    surface_id: str | None = Field(default=None, max_length=40)
    name: str = Field(default="My surface", min_length=1, max_length=60)
    surface_type: Literal["desk", "shelf", "table", "floor", "drawer"]
    available_width_cm: float = Field(gt=1, le=500)
    available_depth_cm: float = Field(gt=1, le=500)
    available_height_cm: float = Field(gt=1, le=500)
    clearance_cm: float = Field(default=1.0, ge=0, le=20)
    measurement_source: Literal["user_confirmed", "user_estimate"] = "user_confirmed"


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
