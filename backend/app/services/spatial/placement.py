"""Placement recommender: where in the captured room a design looks and works best.

Deterministic and explainable. Every surface gets a score (0-100) with the reasons behind it:
- hard rules: the mount must match (wall pieces on walls, standing pieces on horizontal surfaces)
  and the design must fit without scaling (spatial.fit);
- soft rules: preferred surface type, visual proportion (how much of the surface the piece fills),
  viewing height (eye level for wall pieces, a comfortable table height for standing pieces),
  measurement quality, and material/placement cautions.
The anchor says where on the surface to put the piece, relative to the surface centre.
"""
from __future__ import annotations

import math

from app.schemas.design import (
    MOUNT_SURFACES, DesignCandidate, PlacementAnchor, PlacementRecommendation, SpatialConstraint,
)
from app.services.design.recipes import RECIPES
from app.services.spatial.fit import evaluate_fit

EYE_LEVEL_CM = 145.0  # gallery convention: the centre of wall art sits about 145 cm above the floor
TABLE_BAND_CM = (55.0, 115.0)  # tabletops, desks, sideboards, windowsills


def _proportion(fill: float) -> tuple[float, str]:
    if fill < 0.15:
        return 4.0, f"uses only {fill:.0%} of the width, so it may look lost there"
    if fill <= 0.6:
        return 15.0, f"fills {fill:.0%} of the width: balanced, with breathing room"
    if fill <= 0.85:
        return 9.0, f"fills {fill:.0%} of the width: a snug fit"
    return 2.0, f"fills {fill:.0%} of the width: very tight"


def recommend(design: DesignCandidate, surfaces: list[SpatialConstraint]) -> list[PlacementRecommendation]:
    recipe = RECIPES[design.recipe_type]
    mount = design.mount
    out: list[PlacementRecommendation] = []
    dims = design.spec.dimensions_cm
    glass = any(p.material == "glass" for p in design.spec.parts)
    plants = any(p.role == "plant" for p in design.spec.parts)
    lights = any(p.material == "led" for p in design.spec.parts)
    for s in surfaces:
        base = dict(design_id=design.design_id, surface_id=s.surface_id, surface_name=s.name, surface_type=s.surface_type)
        if s.surface_type not in MOUNT_SURFACES[mount]:
            why = "hangs on a wall" if mount == "wall" else "needs a horizontal surface to stand on"
            out.append(PlacementRecommendation(**base, compatible=False, fits=False, score=0.0,
                                               reasons=[f"Not suitable: this piece {why}."], cautions=[], anchor=None,
                                               evaluation=None))
            continue
        ev = evaluate_fit(design.design_id, dims, s, recipe.type, recipe.preferred_surfaces,
                          allow_rotation=mount != "wall")
        if not ev.fits:
            v = ev.violations[0]
            out.append(PlacementRecommendation(
                **base, compatible=True, fits=False, score=0.0,
                reasons=[f"Too large: {v.dimension} needs {v.required_cm} cm, {v.available_cm} cm free. "
                         "Use Redesign to rebuild it for this spot."], cautions=[], anchor=None, evaluation=ev))
            continue
        score, reasons, cautions = 50.0, [], list(ev.warnings)
        if s.surface_type in recipe.preferred_surfaces:
            score += 12
            reasons.append(f"A {s.surface_type} is a natural home for a {recipe.name.lower()}.")
        pts, why = _proportion(ev.footprint_cm.width / s.available_width_cm)
        score += pts
        reasons.append(f"It {why}.")
        anchor = PlacementAnchor(offset_x_cm=0.0, offset_z_cm=0.0, rotation_deg=ev.rotation_deg)
        if mount == "wall":
            floor = s.height_from_floor_cm or 0.0
            lo = floor + dims.height / 2 + 1  # keep the piece inside the free wall area
            hi = floor + s.available_height_cm - dims.height / 2 - 2
            centre = min(max(EYE_LEVEL_CM, lo), hi) if hi >= lo else lo
            anchor.mount_height_cm = math.floor(centre * 10) / 10  # round down: never past the top clearance
            if abs(centre - EYE_LEVEL_CM) <= 10:
                score += 15
                reasons.append(f"Centred at eye level ({centre:.0f} cm above the floor).")
            else:
                score += 5
                reasons.append(f"Centred {centre:.0f} cm above the floor (eye level is about {EYE_LEVEL_CM:.0f} cm; "
                               "this is as close as the free wall allows).")
        else:
            h = s.height_from_floor_cm
            if s.surface_type == "floor":
                score -= 8
                cautions.append("Standing on the floor: keep it out of walkways.")
            elif h is not None and TABLE_BAND_CM[0] <= h <= TABLE_BAND_CM[1]:
                score += 12
                reasons.append(f"At a comfortable viewing height ({h:.0f} cm above the floor).")
            elif h is not None and h > 160:
                score += 2
                reasons.append(f"High up ({h:.0f} cm): visible across the room but hard to reach.")
                if plants:
                    score -= 6
                    cautions.append("Plants this high are hard to water and check.")
            elif h is not None:
                score += 6
            spare_d = s.available_depth_cm - ev.footprint_cm.depth - 2 * s.clearance_cm
            if glass or plants or lights:
                anchor.offset_z_cm = round(-max(0.0, spare_d) / 2, 1)  # push to the back, away from the edge
                reasons.append("Placed towards the back, away from the edge.")
            if glass and h is not None and h > 160:
                score -= 5
                cautions.append("Glass up high: make sure it cannot be knocked off.")
        if plants:
            cautions.append("Plants need daylight: a spot near a window works best.")
        if s.measurement_source in ("ar_scan", "user_confirmed"):
            score += 5
        else:
            cautions.append("Surface size is an estimate.")
        out.append(PlacementRecommendation(**base, compatible=True, fits=True, score=round(min(score, 100.0), 1),
                                           reasons=reasons, cautions=sorted(set(cautions), key=cautions.index),
                                           anchor=anchor, evaluation=ev))
    out.sort(key=lambda r: (-r.fits, -r.compatible, -r.score, r.surface_name))
    return out
