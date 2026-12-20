"""Spatial fit engine: axis-aligned fit of a design footprint on a user-measured surface.

Only 0° and 90° rotations about the vertical axis are considered. The model is never
scaled: a failed fit must be solved by redesign (see design.compiler.redesign).
"""
from __future__ import annotations

from app.schemas.design import DimsCM, FitViolation, PlacementEvaluation, SpatialConstraint

TOP_CLEARANCE_CM = 2.0  # space above the tallest part so items can be reached / lifted


def _check(w: float, d: float, h: float, c: SpatialConstraint) -> list[FitViolation]:
    req = {
        "width": w + 2 * c.clearance_cm,
        "depth": d + 2 * c.clearance_cm,
        "height": h + TOP_CLEARANCE_CM,
    }
    avail = {"width": c.available_width_cm, "depth": c.available_depth_cm, "height": c.available_height_cm}
    out = []
    for k in ("width", "depth", "height"):
        if req[k] > avail[k] + 1e-9:
            out.append(FitViolation(dimension=k, required_cm=round(req[k], 1), available_cm=avail[k],  # type: ignore[arg-type]
                                    excess_cm=round(req[k] - avail[k], 1)))
    return out


def evaluate_fit(design_id: str, dims: DimsCM, c: SpatialConstraint, recipe_type: str = "",
                 preferred_surfaces: tuple[str, ...] = (), allow_rotation: bool = True) -> PlacementEvaluation:
    """For a wall, width = free wall width, height = free wall height, depth = how far a piece may stick out."""
    v0 = _check(dims.width, dims.depth, dims.height, c)
    v90 = _check(dims.depth, dims.width, dims.height, c) if allow_rotation and c.surface_type != "wall" else v0 or [
        FitViolation(dimension="width", required_cm=0, available_cm=0, excess_cm=0)]
    if not v0:
        rot, viol, fp = 0, [], DimsCM(width=dims.width, depth=dims.depth, height=dims.height)
    elif not v90:
        rot, viol, fp = 90, [], DimsCM(width=dims.depth, depth=dims.width, height=dims.height)
    else:
        # report the orientation with the smaller total excess
        if sum(x.excess_cm for x in v90) < sum(x.excess_cm for x in v0):
            rot, viol, fp = 90, v90, DimsCM(width=dims.depth, depth=dims.width, height=dims.height)
        else:
            rot, viol, fp = 0, v0, DimsCM(width=dims.width, depth=dims.depth, height=dims.height)
    margins = {
        "width": round(c.available_width_cm - fp.width - 2 * c.clearance_cm, 1),
        "depth": round(c.available_depth_cm - fp.depth - 2 * c.clearance_cm, 1),
        "height": round(c.available_height_cm - fp.height - TOP_CLEARANCE_CM, 1),
    }
    warnings = []
    if c.surface_type == "shelf":
        warnings.append("Shelf load capacity is not assessed. Keep contents light.")
    if c.surface_type == "floor":
        warnings.append("Not designed for floor placement; keep out of walkways.")
    if c.measurement_source == "user_estimate":
        warnings.append("Surface size is an estimate. Measure before building.")
    unverified = unverified_dimensions(c)
    if c.measurement_source == "ar_scan":
        warnings.append("Size measured by the AR scan (usually within a few cm). Check with a tape before cutting.")
    if unverified:
        warnings.append(f"Not measured: {', '.join(unverified)} (estimated). This fit is provisional until you confirm it.")
    if c.surface_type == "wall":
        warnings.append("Wall-hung: check the wall type and use hooks rated for the load.")
    if recipe_type == "planter" and c.surface_type in ("shelf", "drawer"):
        warnings.append("Planters need light and a waterproof base; a shelf may not suit.")
    if recipe_type == "jar_storage" and c.surface_type == "shelf" and c.available_height_cm > 0:
        warnings.append("Glass on shelves: place away from the shelf edge.")
    fits = not viol
    score = 0.0
    if fits:
        area_use = (fp.width * fp.depth) / (c.available_width_cm * c.available_depth_cm)
        score = 60 + 25 * (1 - min(1.0, area_use)) + (15 if c.surface_type in preferred_surfaces else 0)
    return PlacementEvaluation(
        design_id=design_id, surface_id=c.surface_id, surface_name=c.name, fits=fits, rotation_deg=rot,  # type: ignore[arg-type]
        footprint_cm=fp, violations=viol, margins_cm=margins, warnings=warnings, score=round(score, 1),
        provisional=bool(unverified) or c.measurement_source == "user_estimate", unverified=unverified,
    )


def unverified_dimensions(c: SpatialConstraint) -> list[str]:
    """Dimensions the fit depends on that nobody measured or confirmed (in width, depth, height order)."""
    src = c.dimension_sources or {}
    names = {"width": "free width", "depth": "stick-out depth" if c.surface_type == "wall" else "depth",
             "height": "free height" if c.surface_type != "wall" else "free wall height"}
    return [names[k] for k in ("width", "depth", "height") if src.get(k) in ("estimated", "unknown")]
