"""Project aggregate (persisted as one validated JSON document per project)."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Annotated, Literal, Union

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.design import DesignCandidate, Rejection, SpatialConstraint
from app.schemas.inventory import Condition, ConditionFlag, Dimensions, InventoryItem, Material


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class ImageAnalysis(BaseModel):
    analysis_id: str
    source: Literal["vision_model", "demo_fixture"]
    model: str | None
    width: int
    height: int
    inference_ms: int | None
    detections: int
    groups: int | None = None  # inventory entries after grouping same-type detections
    created_at: str
    note: str | None = None


class BuildConfirmation(BaseModel):
    design_id: str
    design_name: str
    confirmed_at: str
    units_reused: int
    note: str | None = None
    photo_checked: bool = False


class RoomScan(BaseModel):
    """How the room/space was captured. Surfaces themselves are stored in ProjectState.surfaces."""
    model_config = ConfigDict(extra="forbid")
    method: Literal["webxr_planes", "webxr_hit_test", "camera_360", "manual"]
    coverage_deg: int = Field(default=0, ge=0, le=360)
    planes_detected: int = Field(default=0, ge=0, le=500)
    frames_captured: int = Field(default=0, ge=0, le=72)
    created_at: str | None = None
    note: str | None = Field(default=None, max_length=280)


class ProjectState(BaseModel):
    project_id: str
    created_at: str
    updated_at: str
    plan_version: int = 1
    goal: str = "surprise"
    tools: list[str] = Field(default_factory=lambda: ["scissors", "ruler", "pencil"])
    supplies: list[str] = Field(default_factory=list)
    jurisdiction_id: str | None = None
    surfaces: list[SpatialConstraint] = Field(default_factory=list)
    inventory: list[InventoryItem] = Field(default_factory=list)
    next_object_seq: int = 1
    analyses: list[ImageAnalysis] = Field(default_factory=list)
    designs: dict[str, DesignCandidate] = Field(default_factory=dict)
    design_order: list[str] = Field(default_factory=list)
    rejections: list[Rejection] = Field(default_factory=list)
    selected_design_id: str | None = None
    builds: list[BuildConfirmation] = Field(default_factory=list)
    uses_demo_data: bool = False
    room_scan: RoomScan | None = None


# ----------------------------------------------------------------------------- requests

class ItemFields(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str | None = Field(default=None, pattern=r"^[a-z0-9_]{1,40}$")
    display_name: str | None = Field(default=None, min_length=1, max_length=60)
    material: Material | None = None
    quantity: int | None = Field(default=None, ge=1, le=50)
    dimensions_cm: Dimensions | None = None
    clear_dimensions: bool = False
    condition: Condition | None = None
    condition_flags: list[ConditionFlag] | None = None
    confirm: bool = False  # user confirms the item as-is (label + material)


class OpUpdate(BaseModel):
    op: Literal["update"]
    id: str = Field(pattern=r"^obj_[0-9]{3,5}$")
    fields: ItemFields


class OpAdd(BaseModel):
    op: Literal["add"]
    fields: ItemFields


class OpRemove(BaseModel):
    op: Literal["remove"]
    id: str = Field(pattern=r"^obj_[0-9]{3,5}$")


InventoryOp = Annotated[Union[OpUpdate, OpAdd, OpRemove], Field(discriminator="op")]


class InventoryPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    operations: list[InventoryOp] = Field(min_length=1, max_length=60)


class ContextUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    goal: str | None = Field(default=None, max_length=40)
    tools: list[str] | None = Field(default=None, max_length=10)
    supplies: list[str] | None = Field(default=None, max_length=10)
    jurisdiction_id: str | None = Field(default=None, max_length=40)
    surfaces: list[SpatialConstraint] | None = Field(default=None, max_length=16)
    room_scan: RoomScan | None = None


class GenerateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    surface_id: str | None = Field(default=None, max_length=40)
    max_candidates: int = Field(default=6, ge=1, le=10)


class FitRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    surface_id: str | None = Field(default=None, max_length=40)
    constraint: SpatialConstraint | None = None


class DemoRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    scenario_id: str = Field(pattern=r"^[a-z0-9_]{1,40}$")


class ConfirmBuildRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    design_id: str = Field(pattern=r"^design_[0-9a-f]{10}$")
    note: str | None = Field(default=None, max_length=280)


class RestyleRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    finish: str = Field(pattern=r"^[a-z_]{1,30}$")


class RoomPlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    goal: str | None = Field(default=None, max_length=40)
    max_designs: int = Field(default=6, ge=1, le=8)
