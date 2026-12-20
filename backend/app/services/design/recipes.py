"""Parametric recipe library for the Circular Design Compiler.

Each recipe turns a set of physical inventory *units* plus parameters into concrete parts
with real dimensions (cm), or returns an infeasibility reason. Geometry here is the single
source of truth: the 3D model, the fit check and the build steps all derive from it.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Callable, Iterable

from app.schemas.design import BuildStep, PartSpec
from app.schemas.inventory import Dimensions

CARDBOARD_T = 0.5  # cm, single-wall corrugated sheet thickness (approx.)
USABLE_CARDBOARD = 0.8  # fraction of a box's surface usable after removing folds/flaps
GAP = 1.0  # cm between modules


@dataclass(frozen=True)
class Unit:
    item_id: str
    unit: int
    label: str
    display_name: str
    material: str
    dims: Dimensions
    flags: frozenset[str] = frozenset()

    @property
    def key(self) -> tuple[str, int]:
        return (self.item_id, self.unit)

    @property
    def name(self) -> str:
        return f"{self.display_name} #{self.unit + 1}" if self.unit else self.display_name


@dataclass
class Built:
    parts: list[PartSpec]
    units: list[Unit]
    steps: list[BuildStep]
    tools: list[str]
    supplies: dict[str, str]  # supply key -> reason
    extra_needed: dict[str, str] = field(default_factory=dict)  # non-catalog additions
    safety_notes: list[str] = field(default_factory=list)
    name: str = ""
    description: str = ""


class Infeasible(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


# ----------------------------------------------------------------------------- helpers

def box_area(d: Dimensions) -> float:
    w, dp, h = d.width or 0, d.depth or 0, d.height
    return 2 * (w * dp + w * h + dp * h)


def faces(d: Dimensions) -> list[tuple[float, float]]:
    w, dp, h = d.width or 0, d.depth or 0, d.height
    return [(w, dp), (w, h), (dp, h)]


def panel_fits_face(pw: float, pd: float, boxes: Iterable[Unit]) -> bool:
    for u in boxes:
        for a, b in faces(u.dims):
            if (a >= pw and b >= pd) or (a >= pd and b >= pw):
                return True
    return False


def cup_height(u: Unit, cut_to: float | None) -> float:
    """Plastic bottles are cut down to a cup; cans/tubes/jars keep their height."""
    if u.label == "plastic_bottle" and cut_to is not None:
        return round(min(u.dims.height, cut_to), 1)
    return u.dims.height


class PartFactory:
    def __init__(self) -> None:
        self.n = 0
        self.parts: list[PartSpec] = []

    def add(self, **kw) -> PartSpec:
        self.n += 1
        p = PartSpec(part_id=f"part_{self.n:03d}", **kw)
        self.parts.append(p)
        return p


def grid_positions(n: int, rows: int, pitch_x: float, pitch_z: float, offset_rows: bool = False):
    cols = math.ceil(n / rows)
    out = []
    for i in range(n):
        r, c = divmod(i, cols)
        row_count = min(cols, n - r * cols)
        x0 = -(row_count - 1) * pitch_x / 2
        if offset_rows and r % 2 == 1:
            x0 = -(row_count - 1) * pitch_x / 2
        z = (r - (rows - 1) / 2) * pitch_z
        out.append((round(x0 + c * pitch_x, 2), round(z, 2)))
    return out, cols


def build_tray(pf: PartFactory, box: Unit, inner_w: float, inner_d: float, wall_h: float) -> tuple[float, float]:
    """Cardboard base plate + 4 low walls. Returns outer (width, depth)."""
    t = CARDBOARD_T
    ow, od = inner_w + 2 * t, inner_d + 2 * t
    need = ow * od + 2 * (ow + od) * wall_h
    have = box_area(box.dims) * USABLE_CARDBOARD
    if need > have:
        raise Infeasible("CARDBOARD_AREA",
                         f"Tray needs {need:.0f} cm² of cardboard but {box.name} supplies about {have:.0f} cm².")
    if not panel_fits_face(ow, od, [box]):
        raise Infeasible("PANEL_TOO_LARGE",
                         f"Tray base {ow:.1f}×{od:.1f} cm cannot be cut from one face of {box.name}.")
    common = dict(source_object_id=box.item_id, source_unit=box.unit, geometry_type="box", material="cardboard")
    pf.add(name="Tray base", role="tray", dimensions_cm={"width": ow - 2 * t, "depth": od - 2 * t, "height": t},
           position_cm=(0.0, t / 2, 0.0), **common)
    for side, (x, z, w, d) in {
        "left": (-(ow - t) / 2, 0.0, t, od), "right": ((ow - t) / 2, 0.0, t, od),
        "front": (0.0, (od - t) / 2, ow - 2 * t, t), "back": (0.0, -(od - t) / 2, ow - 2 * t, t),
    }.items():
        pf.add(name=f"Tray wall ({side})", role="tray", dimensions_cm={"width": w, "depth": d, "height": wall_h},
               position_cm=(round(x, 3), wall_h / 2, round(z, 3)), **common)
    return ow, od


def add_cylinder(pf: PartFactory, u: Unit, h: float, x: float, z: float, y0: float, role: str, name: str) -> None:
    mat = {"plastic": "plastic", "metal": "metal", "glass": "glass", "cardboard": "cardboard"}.get(u.material, "plastic")
    pf.add(name=name, role=role, source_object_id=u.item_id, source_unit=u.unit, geometry_type="cylinder",
           dimensions_cm={"diameter": u.dims.diameter or 0, "height": h}, position_cm=(x, round(y0 + h / 2, 3), z),
           material=mat, open_top=True)


def select_units(pool: list[Unit], n: int, mode: str) -> list[Unit]:
    """Deterministic selection. 'same_type' keeps the most common label; 'mixed' takes tallest first."""
    if mode == "same_type":
        counts: dict[str, int] = {}
        for u in pool:
            counts[u.label] = counts.get(u.label, 0) + 1
        best = sorted(counts, key=lambda k: (-counts[k], k))[0] if counts else None
        pool = [u for u in pool if u.label == best]
    ordered = sorted(pool, key=lambda u: (-u.dims.height, u.item_id, u.unit))
    if len(ordered) < n:
        raise Infeasible("NOT_ENOUGH_UNITS", f"Needs {n} suitable containers, {len(ordered)} available.")
    return ordered[:n]


def cyl_ok(u: Unit, dmin=4.0, dmax=11.0, hmin=6.0) -> bool:
    d = u.dims
    return d.shape == "cylinder" and d.diameter is not None and dmin <= d.diameter <= dmax and d.height >= hmin


# ----------------------------------------------------------------------------- recipes

@dataclass(frozen=True)
class Recipe:
    type: str
    name: str
    summary: str
    expected_use: str
    goals: dict[str, float]
    preferred_surfaces: tuple[str, ...]
    supports_redesign: bool
    param_grid: Callable[[dict[str, list[Unit]]], list[dict]]
    build: Callable[[dict[str, list[Unit]], dict], Built]
    mount: str = "surface"  # "surface" (stands on a desk/table/shelf) or "wall" (hangs on a wall)
    decorative: bool = False


def pools(units: list[Unit]) -> dict[str, list[Unit]]:
    return {
        "cups": [u for u in units if u.label in ("metal_can", "plastic_bottle", "paper_tube") and cyl_ok(u)],
        "jars": [u for u in units if u.label == "glass_jar" and cyl_ok(u, 5, 14, 6)],
        "boxes": [u for u in units if u.label == "cardboard_box" and u.dims.shape == "box"],
        "pots": [u for u in units if u.label in ("plastic_bottle", "metal_can", "glass_jar") and cyl_ok(u, 5, 14, 7)],
        "trays": [u for u in units if u.label == "plastic_container" and u.dims.shape == "box"],
        # Whole bottles/jars used uncut as vases (glass is never cut).
        "vases": [u for u in units if u.label in ("plastic_bottle", "glass_bottle", "glass_jar")
                  and cyl_ok(u, 4, 13, 10)],
        # Plastic bottles only: they are cut open on one side to hang as planters. Never glass.
        "hang": [u for u in units if u.label == "plastic_bottle" and cyl_ok(u, 5, 12, 18)],
        "lanterns": [u for u in units if u.label == "glass_jar" and cyl_ok(u, 5, 14, 7)],
        # Plastic bottles only: cut down to a wide-mouth jar so roots have room. Never glass.
        "prop": [u for u in units if u.label == "plastic_bottle" and cyl_ok(u, 5, 12, 15)],
    }


# 1. Cardboard desk organizer ------------------------------------------------------------

def _org_grid(p: dict[str, list[Unit]]) -> list[dict]:
    out = []
    if not p["boxes"]:
        return out
    for n in range(min(6, len(p["cups"])), 1, -1):
        for layout in ("row", "grid2"):
            if layout == "grid2" and n < 4:
                continue
            for mode in ("mixed", "same_type"):
                out.append({"modules": n, "layout": layout, "cup_pool": mode})
    return out


def _org_build(p: dict[str, list[Unit]], params: dict) -> Built:
    if not p["boxes"]:
        raise Infeasible("MISSING_CARDBOARD", "A cardboard box is required for the base tray.")
    n, rows = int(params["modules"]), (2 if params["layout"] == "grid2" else 1)
    cups = select_units(p["cups"], n, str(params["cup_pool"]))
    box = sorted(p["boxes"], key=lambda u: (-box_area(u.dims), u.item_id, u.unit))[0]
    maxd = max(u.dims.diameter or 0 for u in cups)
    pitch = maxd + GAP
    pos, cols = grid_positions(n, rows, pitch, pitch)
    margin = 1.0
    inner_w = cols * maxd + (cols - 1) * GAP + 2 * margin
    inner_d = rows * maxd + (rows - 1) * GAP + 2 * margin
    pf = PartFactory()
    build_tray(pf, box, inner_w, inner_d, wall_h=3.0)
    for i, (u, (x, z)) in enumerate(zip(cups, pos)):
        h = cup_height(u, 10.0)
        add_cylinder(pf, u, h, x, z, CARDBOARD_T, "cup", f"Cup {i + 1} ({u.display_name})")
    has_bottle = any(u.label == "plastic_bottle" for u in cups)
    has_can = any(u.label == "metal_can" for u in cups)
    steps = [
        BuildStep(n=1, text="Wash and fully dry every container and the cardboard box."),
        BuildStep(n=2, text=f"Measure and mark a {inner_w + 2 * CARDBOARD_T:.1f} × {inner_d + 2 * CARDBOARD_T:.1f} cm base "
                            f"and four 3 cm wall strips on the flattest face of the box.", caution=None),
        BuildStep(n=3, text="Cut the base and wall strips with scissors; glue the walls around the base edge.",
                  caution="Cut away from your body."),
    ]
    if has_bottle:
        steps.append(BuildStep(n=len(steps) + 1, text="Mark plastic bottles 10 cm from the bottom and cut them into cups.",
                               caution="Pierce plastic carefully with scissors; adult supervision recommended."))
    if has_can:
        steps.append(BuildStep(n=len(steps) + 1, text="Check every can rim is smooth; cover rims with tape if unsure.",
                               caution="Do not use cans with jagged rims."))
    steps.append(BuildStep(n=len(steps) + 1, text=f"Glue the {n} cups inside the tray in a "
                                                  f"{'single row' if rows == 1 else '2-row grid'} with 1 cm gaps."))
    steps.append(BuildStep(n=len(steps) + 1, text="Let the glue dry for at least 1 hour before use."))
    return Built(parts=pf.parts, units=[box, *cups], steps=steps, tools=["scissors", "ruler"],
                 supplies={"glue": "Joins tray walls and fixes cups"},
                 safety_notes=["Non-load-bearing desk accessory for pens and small tools."],
                 name=f"{n}-cup desk organizer" + (" (row)" if rows == 1 else " (2-row grid)"),
                 description=f"A cardboard tray holding {n} upcycled cups for pens, scissors and brushes.")


# 2. Clean-jar storage set ----------------------------------------------------------------

def _jar_grid(p: dict[str, list[Unit]]) -> list[dict]:
    out = []
    for n in range(min(4, len(p["jars"])), 0, -1):
        for layout in ("row", "grid2"):
            if layout == "grid2" and n < 4:
                continue
            for tray in (("yes", "no") if p["boxes"] else ("no",)):
                out.append({"modules": n, "layout": layout, "tray": tray})
    return out


def _jar_build(p: dict[str, list[Unit]], params: dict) -> Built:
    n, rows = int(params["modules"]), (2 if params["layout"] == "grid2" else 1)
    if len(p["jars"]) < n:
        raise Infeasible("NOT_ENOUGH_UNITS", f"Needs {n} clean, undamaged jars; {len(p['jars'])} eligible.")
    jars = sorted(p["jars"], key=lambda u: (-(u.dims.diameter or 0), u.item_id, u.unit))[:n]
    maxd = max(u.dims.diameter or 0 for u in jars)
    gap = 2.0
    pos, cols = grid_positions(n, rows, maxd + gap, maxd + gap)
    pf = PartFactory()
    units: list[Unit] = list(jars)
    y0 = 0.0
    tools: list[str] = []
    supplies: dict[str, str] = {}
    steps = [BuildStep(n=1, text="Remove labels by soaking jars in warm soapy water; wash and dry completely.")]
    if params.get("tray") == "yes":
        box = sorted(p["boxes"], key=lambda u: (-box_area(u.dims), u.item_id, u.unit))[0]
        build_tray(pf, box, cols * maxd + (cols - 1) * gap + 2, rows * maxd + (rows - 1) * gap + 2, wall_h=2.0)
        units.append(box)
        y0 = CARDBOARD_T
        tools = ["scissors", "ruler"]
        supplies = {"glue": "Joins the tray walls"}
        steps.append(BuildStep(n=2, text="Cut a cardboard base and 2 cm walls to the marked size; glue into a tray.",
                               caution="Cut away from your body."))
    for i, (u, (x, z)) in enumerate(zip(jars, pos)):
        add_cylinder(pf, u, u.dims.height, x, z, y0, "jar", f"Jar {i + 1}")
    steps.append(BuildStep(n=len(steps) + 1, text="Label each jar (paper tag or marker) with what it stores."))
    notes = ["Do not drill, cut or heat glass."]
    if not all("previously_food" in u.flags for u in jars):
        notes.append("Use for dry non-food items unless the jar originally held food and is washed.")
    return Built(parts=pf.parts, units=units, steps=steps, tools=tools, supplies=supplies, safety_notes=notes,
                 name=f"{n}-jar storage set" + (" with tray" if params.get("tray") == "yes" else ""),
                 description=f"{n} cleaned glass jars as a storage set for small items.")


# 3. Modular stationery holder ---------------------------------------------------------------

TIERS = (14.0, 11.0, 8.0)


def _stat_grid(p: dict[str, list[Unit]]) -> list[dict]:
    out = []
    for n in range(min(7, len(p["cups"])), 0, -1):
        for arrangement in (("tiered_row", "cluster") if n >= 3 else ("tiered_row",)):
            out.append({"modules": n, "arrangement": arrangement})
    return out


def _stat_build(p: dict[str, list[Unit]], params: dict) -> Built:
    n = int(params["modules"])
    rows = 2 if params["arrangement"] == "cluster" else 1
    cups = select_units(p["cups"], n, "mixed")
    maxd = max(u.dims.diameter or 0 for u in cups)
    pitch_x = maxd + 0.2  # modules touch and are bound together
    pitch_z = maxd * 0.87 if rows == 2 else maxd
    pos, _ = grid_positions(n, rows, pitch_x, pitch_z)
    if rows == 2:  # offset second row by half a pitch (honeycomb packing)
        cols = math.ceil(n / 2)
        pos = [(x + (pitch_x / 2 if i >= cols else 0.0), z) for i, (x, z) in enumerate(pos)]
        xs = [x for x, _ in pos]
        shift = (max(xs) + min(xs)) / 2
        pos = [(round(x - shift, 2), z) for x, z in pos]
    pf = PartFactory()
    for i, (u, (x, z)) in enumerate(zip(cups, pos)):
        tier = TIERS[min(i * len(TIERS) // n, len(TIERS) - 1)]
        add_cylinder(pf, u, cup_height(u, tier), x, z, 0.0, "module", f"Module {i + 1} ({u.display_name})")
    if n == 1:
        u = cups[0]
        h = cup_height(u, TIERS[0])
        steps = [BuildStep(n=1, text=f"Wash and dry the {u.display_name.lower()}.")]
        if u.label == "plastic_bottle":
            steps.append(BuildStep(n=2, text=f"Mark a line {h:g} cm from the bottom with the ruler and cut around it "
                                             "with scissors; recycle the cut-off top with plastics.",
                                   caution="Pierce plastic carefully with scissors; adult supervision recommended."))
            steps.append(BuildStep(n=3, text="Trim the cut rim until it is smooth to the touch.",
                                   caution="Never leave a jagged plastic edge."))
        elif u.label == "metal_can":
            steps.append(BuildStep(n=2, text="Tape over the rim if it is not perfectly smooth.",
                                   caution="Never use jagged rims."))
        steps.append(BuildStep(n=len(steps) + 1, text="Put 2-3 cm of small stones or coins in the bottom so the light "
                                                      "cup does not tip, then add pens and brushes."))
        return Built(parts=pf.parts, units=cups, steps=steps, tools=["scissors", "ruler"], supplies={},
                     safety_notes=["Lightweight cup; keep it away from table edges."],
                     name=f"Single {u.display_name.lower()} pen cup",
                     description=f"One {u.display_name.lower()} cut down to a {h:g} cm pen cup for a desk.")
    steps = [
        BuildStep(n=1, text="Wash and dry all containers."),
        BuildStep(n=2, text="Cut plastic bottles to tiered heights (14, 11 and 8 cm) so tall items sit at the back.",
                  caution="Pierce plastic carefully with scissors; adult supervision recommended."),
        BuildStep(n=3, text="Tape over any can rims that are not perfectly smooth.", caution="Never use jagged rims."),
        BuildStep(n=4, text=f"Stand the {n} modules {'in a honeycomb cluster' if rows == 2 else 'in a row'} and bind "
                            "them tightly with twine or tape around the middle."),
    ]
    return Built(parts=pf.parts, units=cups, steps=steps, tools=["scissors", "ruler"],
                 supplies={"twine": "Binds the modules together (tape also works)"},
                 safety_notes=["Lightweight holder; keep away from table edges."],
                 name=f"{n}-module stationery holder" + (" (cluster)" if rows == 2 else " (tiered row)"),
                 description=f"{n} upcycled containers bound into a tiered holder for pens, rulers and brushes.")


# 4. Tabletop planter ---------------------------------------------------------------------------

def _plant_grid(p: dict[str, list[Unit]]) -> list[dict]:
    out = []
    for n in range(min(3, len(p["pots"])), 0, -1):
        for tray in (("yes", "no") if p["trays"] else ("no",)):
            out.append({"modules": n, "tray": tray})
    return out


def _plant_build(p: dict[str, list[Unit]], params: dict) -> Built:
    n = int(params["modules"])
    if len(p["pots"]) < n:
        raise Infeasible("NOT_ENOUGH_UNITS", f"Needs {n} containers for pots; {len(p['pots'])} eligible.")
    pots = sorted(p["pots"], key=lambda u: (u.label == "glass_jar", -(u.dims.diameter or 0), u.item_id, u.unit))[:n]
    maxd = max(u.dims.diameter or 0 for u in pots)
    gap = 2.0
    pos, _ = grid_positions(n, 1, maxd + gap, maxd + gap)
    pf = PartFactory()
    units: list[Unit] = list(pots)
    y0 = 0.0
    if params.get("tray") == "yes":
        tray = sorted(p["trays"], key=lambda u: (-(u.dims.width or 0), u.item_id, u.unit))[0]
        need_w = n * maxd + (n - 1) * gap
        if (tray.dims.width or 0) < need_w or (tray.dims.depth or 0) < maxd:
            raise Infeasible("TRAY_TOO_SMALL", f"{tray.name} ({tray.dims.width}×{tray.dims.depth} cm) is smaller "
                                               f"than the pots' footprint ({need_w:.1f}×{maxd:.1f} cm).")
        th = 3.0
        pf.add(name="Drip tray", role="tray", source_object_id=tray.item_id, source_unit=tray.unit, geometry_type="box",
               dimensions_cm={"width": tray.dims.width or 0, "depth": tray.dims.depth or 0, "height": th},
               position_cm=(0.0, th / 2, 0.0), material="plastic", open_top=True)
        units.append(tray)
        y0 = 0.6  # pots sit on the tray floor
    glass = False
    for i, (u, (x, z)) in enumerate(zip(pots, pos)):
        h = cup_height(u, 12.0)
        d = u.dims.diameter or 0
        add_cylinder(pf, u, h, x, z, y0, "pot", f"Pot {i + 1} ({u.display_name})")
        pf.add(name=f"Soil {i + 1}", role="soil", source_object_id=None, geometry_type="cylinder",
               dimensions_cm={"diameter": round(d - 0.6, 2), "height": round(h - 2.0, 2)},
               position_cm=(x, round(y0 + (h - 2.0) / 2, 3), z), material="soil")
        pf.add(name=f"Plant {i + 1} (placeholder size)", role="plant", source_object_id=None, geometry_type="cylinder",
               dimensions_cm={"diameter": round(d * 0.7, 2), "height": 8.0},
               position_cm=(x, round(y0 + h - 2.0 + 4.0, 3), z), material="plant")
        glass = glass or u.label == "glass_jar"
    steps = [BuildStep(n=1, text="Wash and dry each container.")]
    if any(u.label == "plastic_bottle" for u in pots):
        steps.append(BuildStep(n=len(steps) + 1, text="Cut plastic bottles 12 cm from the bottom; poke 3 small drainage "
                                                      "holes in the base with the scissors tip.",
                               caution="Adult supervision recommended when piercing plastic."))
    if any(u.label == "metal_can" for u in pots):
        steps.append(BuildStep(n=len(steps) + 1, text="Tape can rims if they are not perfectly smooth.",
                               caution="Do not hammer or drill cans."))
    if glass:
        steps.append(BuildStep(n=len(steps) + 1, text="For glass jars add a 2 cm layer of pebbles first instead of "
                                                      "drainage holes; water sparingly.", caution="Never drill glass."))
    steps.append(BuildStep(n=len(steps) + 1, text="Fill with potting soil to 2 cm below the rim and plant."))
    return Built(parts=pf.parts, units=units, steps=steps, tools=["scissors"],
                 supplies={"potting_soil": "Growing medium"},
                 extra_needed={"plant_cutting": "Small plant, seeds or cutting"},
                 safety_notes=["Decorative planter for ornamental plants; not for edible plants unless the container "
                               "previously held food.", "Place on a waterproof surface."],
                 name=f"{n}-pot tabletop planter" + (" with drip tray" if params.get("tray") == "yes" else ""),
                 description=f"{n} upcycled pots for small ornamental plants.")


# 5. Lightweight cardboard shelf insert --------------------------------------------------------

SHELF_WIDTHS = (40.0, 35.0, 30.0, 25.0, 20.0, 15.0)


def _shelf_grid(p: dict[str, list[Unit]]) -> list[dict]:
    if not p["boxes"]:
        return []
    return [{"width_cm": w, "depth_cm": d, "height_cm": h, "compartments": k}
            for w in SHELF_WIDTHS for d in (20.0, 15.0) for h in (10.0, 7.0) for k in (3, 2) if w / k >= 6]


def _shelf_build(p: dict[str, list[Unit]], params: dict) -> Built:
    if not p["boxes"]:
        raise Infeasible("MISSING_CARDBOARD", "A cardboard box is required.")
    w, d, h, k = (float(params["width_cm"]), float(params["depth_cm"]), float(params["height_cm"]),
                  int(params["compartments"]))
    t = CARDBOARD_T
    boxes = sorted(p["boxes"], key=lambda u: (-box_area(u.dims), u.item_id, u.unit))
    if not panel_fits_face(w, d, boxes[:1]):
        raise Infeasible("PANEL_TOO_LARGE", f"Base {w:.0f}×{d:.0f} cm cannot be cut from one face of {boxes[0].name}.")
    need = w * d + w * h + 2 * d * h + (k - 1) * (d - t) * h
    used, have = [], 0.0
    for b in boxes:
        used.append(b)
        have += box_area(b.dims) * USABLE_CARDBOARD
        if have >= need:
            break
    if have < need:
        raise Infeasible("CARDBOARD_AREA", f"Insert needs {need:.0f} cm² of cardboard; boxes supply about {have:.0f} cm².")
    pf = PartFactory()
    main = used[0]
    c = dict(geometry_type="box", material="cardboard")
    pf.add(name="Base", role="panel", source_object_id=main.item_id, source_unit=main.unit,
           dimensions_cm={"width": w, "depth": d, "height": t}, position_cm=(0.0, t / 2, 0.0), **c)
    src = used[-1]
    pf.add(name="Back wall", role="panel", source_object_id=src.item_id, source_unit=src.unit,
           dimensions_cm={"width": w, "depth": t, "height": h}, position_cm=(0.0, h / 2, -(d - t) / 2), **c)
    for side, x in (("left", -(w - t) / 2), ("right", (w - t) / 2)):
        pf.add(name=f"Side wall ({side})", role="panel", source_object_id=src.item_id, source_unit=src.unit,
               dimensions_cm={"width": t, "depth": d - t, "height": h}, position_cm=(round(x, 3), h / 2, t / 2), **c)
    inner = w - 2 * t
    for i in range(1, k):
        x = -inner / 2 + inner * i / k
        pf.add(name=f"Divider {i}", role="panel", source_object_id=src.item_id, source_unit=src.unit,
               dimensions_cm={"width": t, "depth": d - t, "height": h}, position_cm=(round(x, 3), h / 2, t / 2), **c)
    steps = [
        BuildStep(n=1, text="Flatten the box(es); remove tape and staples."),
        BuildStep(n=2, text=f"Mark and cut: base {w:.0f}×{d:.0f} cm, back {w:.0f}×{h:.0f} cm, two sides "
                            f"{d - t:.1f}×{h:.0f} cm and {k - 1} divider(s) {d - t:.1f}×{h:.0f} cm.",
                  caution="Cut away from your body."),
        BuildStep(n=3, text="Glue the back and sides onto the base edges; hold with tape while drying."),
        BuildStep(n=4, text=f"Glue the dividers at equal spacing to form {k} compartments."),
        BuildStep(n=5, text="Dry for 2 hours before use."),
    ]
    return Built(parts=pf.parts, units=used, steps=steps, tools=["scissors", "ruler", "pencil"],
                 supplies={"glue": "Joins the panels", "tape": "Holds panels while the glue dries"},
                 safety_notes=["Non-load-bearing: for light items such as papers and small accessories. "
                               "Not load-tested; do not stack heavy objects or wall-mount."],
                 name=f"{k}-compartment shelf insert ({w:.0f} cm)",
                 description=f"A {w:.0f}×{d:.0f}×{h:.0f} cm cardboard organizer with {k} compartments.")


# 6. Decorative bottle vase set -----------------------------------------------------------------

DECOR_FINISHES = ("paint_sage", "twine", "natural")


def _vase_grid(p: dict[str, list[Unit]]) -> list[dict]:
    out = []
    for n in range(min(5, len(p["vases"])), 0, -1):
        for layout in ("row", "cluster"):
            if layout == "cluster" and n < 3:
                continue
            for finish in DECOR_FINISHES:
                out.append({"modules": n, "layout": layout, "finish": finish})
    return out


def _vase_build(p: dict[str, list[Unit]], params: dict) -> Built:
    n = int(params["modules"])
    if len(p["vases"]) < n:
        raise Infeasible("NOT_ENOUGH_UNITS", f"Needs {n} whole bottles or jars; {len(p['vases'])} eligible.")
    vases = sorted(p["vases"], key=lambda u: (-u.dims.height, u.item_id, u.unit))[:n]
    # Tallest in the middle reads as a composed arrangement.
    order = sorted(range(n), key=lambda i: abs(i - (n - 1) / 2))
    arranged: list[Unit] = [vases[0]] * n
    for rank, slot in enumerate(order):
        arranged[slot] = vases[rank]
    pf = PartFactory()
    gap = 2.0
    if params["layout"] == "cluster":
        maxd = max(u.dims.diameter or 0 for u in arranged)
        back = arranged[: (n + 1) // 2]
        front = arranged[(n + 1) // 2:]
        rows = [(back, -(maxd + gap) / 2), (front, (maxd + gap) / 2)]
    else:
        rows = [(arranged, 0.0)]
    for row, z in rows:
        widths = [u.dims.diameter or 0 for u in row]
        total = sum(widths) + gap * (len(row) - 1)
        x = -total / 2
        for u, w in zip(row, widths):
            x += w / 2
            pf.add(name=f"Vase ({u.name})", role="vase", source_object_id=u.item_id, source_unit=u.unit,
                   geometry_type="cylinder", dimensions_cm={"diameter": w, "height": u.dims.height},
                   position_cm=(round(x, 3), round(u.dims.height / 2, 3), round(z, 3)),
                   material="glass" if u.material == "glass" else "plastic", open_top=True)
            x += w / 2 + gap
    glass = any(u.material == "glass" for u in vases)
    plastic = any(u.material != "glass" for u in vases)
    steps = [BuildStep(n=1, text="Soak in warm soapy water, peel off the label and dry completely.")]
    if n > 1:
        steps.append(BuildStep(n=2, text="Arrange them with the tallest in the middle, 2 cm apart."))
    if plastic:
        steps.append(BuildStep(n=len(steps) + 1, text="Pour in water to about a third of the height (or a few clean "
                                                      "pebbles for dried stems) so the light plastic does not tip."))
    steps.append(BuildStep(n=len(steps) + 1, text="Add dried stems, grasses or a single fresh flower."))
    single = vases[0].display_name.lower()
    return Built(parts=pf.parts, units=vases, steps=steps, tools=[], supplies={},
                 safety_notes=(["Glass is used whole and uncut. Never cut or drill glass bottles."] if glass else [])
                 + ["Decorative only; keep fresh-flower water topped up and away from electronics."],
                 name=(f"Single {single} bud vase" if n == 1 else
                       f"{n}-piece bottle vase set" + (" (cluster)" if params["layout"] == "cluster" else "")),
                 description=(f"One cleaned {single}, used whole with no cutting, as a bud vase." if n == 1 else
                              f"{n} cleaned bottles and jars turned into a matching set of bud vases."))


# 7. Hanging bottle wall garden --------------------------------------------------------------

def _wall_grid(p: dict[str, list[Unit]]) -> list[dict]:
    out = []
    for n in range(min(6, len(p["hang"])), 1, -1):
        for cols in (1, 2):
            if cols == 2 and (n < 4 or n % 2):
                continue
            for finish in ("paint_terracotta", "paint_white", "natural"):
                out.append({"modules": n, "columns": cols, "finish": finish})
    return out


ROW_GAP = 12.0  # cm of cord between hanging bottles (room for the plant to grow)
TOP_CORD = 10.0  # cm of cord above the top bottle up to the hook


def _wall_build(p: dict[str, list[Unit]], params: dict) -> Built:
    n, cols = int(params["modules"]), int(params["columns"])
    if len(p["hang"]) < n:
        raise Infeasible("NOT_ENOUGH_UNITS", f"Needs {n} plastic bottles (18 cm or taller); {len(p['hang'])} eligible.")
    bottles = sorted(p["hang"], key=lambda u: (-u.dims.height, u.item_id, u.unit))[:n]
    rows = n // cols
    length = max(u.dims.height for u in bottles)
    maxd = max(u.dims.diameter or 0 for u in bottles)
    col_gap = 8.0
    pf = PartFactory()
    total_h = rows * maxd + (rows - 1) * ROW_GAP + TOP_CORD
    for c in range(cols):
        cx = (c - (cols - 1) / 2) * (length + col_gap)
        for r in range(rows):
            u = bottles[c * rows + r]
            d = u.dims.diameter or 0
            y = (rows - 1 - r) * (maxd + ROW_GAP) + d / 2
            pf.add(name=f"Hanging planter {c * rows + r + 1} ({u.name})", role="hanging_pot",
                   source_object_id=u.item_id, source_unit=u.unit, geometry_type="cylinder",
                   dimensions_cm={"diameter": d, "height": u.dims.height}, position_cm=(round(cx, 3), round(y, 3), 0.0),
                   rotation_deg=(0.0, 0.0, 90.0), material="plastic")
            pf.add(name=f"Plant {c * rows + r + 1} (placeholder size)", role="plant", source_object_id=None,
                   geometry_type="cylinder", dimensions_cm={"diameter": round(min(d, u.dims.height * 0.5), 2), "height": 6.0},
                   position_cm=(round(cx, 3), round(y + d / 2 + 3.0 - 1.0, 3), 0.0), material="plant")
        for side in (-1, 1):
            x = cx + side * (length / 2 - 2.0)
            pf.add(name=f"Cord (column {c + 1}, {'left' if side < 0 else 'right'})", role="cord", source_object_id=None,
                   geometry_type="box", dimensions_cm={"width": 0.4, "depth": 0.4, "height": round(total_h, 2)},
                   position_cm=(round(x, 3), round(total_h / 2, 3), 0.0), material="cord")
    steps = [
        BuildStep(n=1, text="Wash and dry the bottles; keep the caps on."),
        BuildStep(n=2, text=f"Lay each bottle on its side and cut a window about {round(length * 0.6)} × "
                            f"{round(maxd * 0.6)} cm in the upper side.",
                  caution="Pierce plastic carefully with the scissors tip; adult supervision recommended."),
        BuildStep(n=3, text="Poke 3 small drainage holes in the underside of each bottle."),
        BuildStep(n=4, text="Pierce two holes near each end and thread the cords through, tying a knot under every "
                            f"bottle so they hang {ROW_GAP:.0f} cm apart."),
        BuildStep(n=5, text="Fill with potting soil and plant small trailing plants or herbs."),
        BuildStep(n=6, text="Hang each cord pair from wall hooks and water with a spray bottle.",
                  caution="Use hooks rated for at least 5 kg; check the wall type first."),
    ]
    return Built(parts=pf.parts, units=bottles, steps=steps, tools=["scissors", "ruler"],
                 supplies={"cord": "Hangs the bottles", "wall_hooks": "Hold the cords on the wall",
                           "potting_soil": "Growing medium"},
                 extra_needed={"plant_cutting": "Small trailing plants, herbs or cuttings"},
                 safety_notes=["Plastic bottles only; never hang glass.",
                               "Do not hang above beds, sofas, doorways or electrical outlets.",
                               "Wet soil is heavy (about 0.5 kg per bottle): use hooks rated for the total load."],
                 name=f"{n}-bottle hanging wall garden" + (f" ({cols} columns)" if cols > 1 else ""),
                 description=f"{n} plastic bottles hung on cords as a vertical garden for a wall.")


# 8. Jar lanterns -----------------------------------------------------------------------------

def _lantern_grid(p: dict[str, list[Unit]]) -> list[dict]:
    out = []
    for n in range(min(4, len(p["lanterns"])), 0, -1):
        for finish in ("twine", "paint_white", "natural"):
            out.append({"modules": n, "finish": finish})
    return out


def _lantern_build(p: dict[str, list[Unit]], params: dict) -> Built:
    n = int(params["modules"])
    if len(p["lanterns"]) < n:
        raise Infeasible("NOT_ENOUGH_UNITS", f"Needs {n} glass jars; {len(p['lanterns'])} eligible.")
    jars = sorted(p["lanterns"], key=lambda u: (-u.dims.height, u.item_id, u.unit))[:n]
    pf = PartFactory()
    gap = 3.0
    widths = [u.dims.diameter or 0 for u in jars]
    x = -(sum(widths) + gap * (n - 1)) / 2
    for i, (u, w) in enumerate(zip(jars, widths)):
        x += w / 2
        pf.add(name=f"Lantern {i + 1} ({u.name})", role="lantern", source_object_id=u.item_id, source_unit=u.unit,
               geometry_type="cylinder", dimensions_cm={"diameter": w, "height": u.dims.height},
               position_cm=(round(x, 3), round(u.dims.height / 2, 3), 0.0), material="glass", open_top=True)
        pf.add(name=f"LED tea light {i + 1}", role="light", source_object_id=None, geometry_type="cylinder",
               dimensions_cm={"diameter": 3.8, "height": 1.5}, position_cm=(round(x, 3), 1.25, 0.0), material="led")
        x += w / 2 + gap
    steps = [
        BuildStep(n=1, text="Remove labels and wash the jars; dry fully."),
        BuildStep(n=2, text="Place one battery LED tea light in each jar and arrange them in a row."),
    ]
    return Built(parts=pf.parts, units=jars, steps=steps, tools=[], supplies={},
                 extra_needed={"led_tealight": "Battery LED tea lights (one per jar)"},
                 safety_notes=["Use battery LED lights only. Never put candles in decorated or twine-wrapped jars.",
                               "Glass is used whole and uncut."],
                 name=f"{n}-jar lantern set", description=f"{n} glass jars made into soft LED lanterns.")


# 9. Water propagation jar ----------------------------------------------------------------------

def _prop_grid(p: dict[str, list[Unit]]) -> list[dict]:
    return [{"modules": n} for n in range(min(3, len(p["prop"])), 0, -1)]


def _prop_build(p: dict[str, list[Unit]], params: dict) -> Built:
    n = int(params["modules"])
    if len(p["prop"]) < n:
        raise Infeasible("NOT_ENOUGH_UNITS", f"Needs {n} plastic bottles at least 15 cm tall; {len(p['prop'])} eligible.")
    jars = sorted(p["prop"], key=lambda u: (-(u.dims.diameter or 0), -u.dims.height, u.item_id, u.unit))[:n]
    gap = 2.0
    maxd = max(u.dims.diameter or 0 for u in jars)
    pos, _ = grid_positions(n, 1, maxd + gap, maxd + gap)
    pf = PartFactory()
    cuts = []
    for i, (u, (x, z)) in enumerate(zip(jars, pos)):
        d = u.dims.diameter or 0
        h = round(min(u.dims.height, max(10.0, min(16.0, u.dims.height * 0.6))), 1)
        cuts.append(h)
        add_cylinder(pf, u, h, x, z, 0.0, "jar", f"Jar {i + 1} ({u.display_name})")
        w = round(h * 0.5, 2)
        pf.add(name=f"Water {i + 1}", role="water", source_object_id=None, geometry_type="cylinder",
               dimensions_cm={"diameter": round(d - 0.6, 2), "height": w}, position_cm=(x, round(w / 2 + 0.3, 3), z),
               material="water")
        pf.add(name=f"Cutting {i + 1} (placeholder size)", role="plant", source_object_id=None,
               geometry_type="cylinder", dimensions_cm={"diameter": round(d * 0.5, 2), "height": 12.0},
               position_cm=(x, round(h * 0.3 + 6.0, 3), z), material="plant")
    cut_txt = ", ".join(f"{c:g}" for c in cuts)
    steps = [
        BuildStep(n=1, text="Wash the bottle" + ("s" if n > 1 else "") + " and peel off the label."),
        BuildStep(n=2, text=f"Mark a line {cut_txt} cm from the bottom with the ruler and cut around it with "
                            "scissors; recycle the cut-off top with plastics.",
                  caution="Pierce plastic carefully with scissors; adult supervision recommended."),
        BuildStep(n=3, text="Trim the cut rim until it is smooth to the touch.", caution="Never leave a jagged edge."),
        BuildStep(n=4, text="Fill with tap water to half the height and stand a cutting in it with one or two leaf "
                            "nodes under water and no leaves below the water line."),
        BuildStep(n=5, text="Keep it in bright, indirect light and change the water every week; pot it up once "
                            "the roots are 3-5 cm long."),
    ]
    return Built(parts=pf.parts, units=jars, steps=steps, tools=["scissors", "ruler"], supplies={},
                 extra_needed={"plant_cutting": "A houseplant cutting, e.g. pothos or tradescantia"},
                 safety_notes=["Change the water weekly so it does not go stagnant or breed mosquitoes.",
                               "Place on a waterproof surface away from electronics.",
                               "For ornamental cuttings; not a drinking-water container."],
                 name=("Bottle water propagation jar" if n == 1 else f"{n}-jar water propagation set"),
                 description=f"{n} plastic bottle{'s' if n > 1 else ''} cut down to wide-mouth jar"
                             f"{'s' if n > 1 else ''} for rooting plant cuttings in water.")


RECIPES: dict[str, Recipe] = {r.type: r for r in [
    Recipe("desk_organizer", "Cardboard desk organizer",
           "Cardboard tray with upcycled can/bottle/tube cups.", "Holds pens, scissors and brushes on a desk.",
           {"organize_desk": 1.0, "decorate_bedroom": 0.5, "plant_holder": 0.1, "organize_kitchen": 0.5,
            "storage_box": 0.6, "surprise": 0.8, "decorate_room": 0.2}, ("desk", "table", "shelf"), True, _org_grid,
           _org_build),
    Recipe("jar_storage", "Clean-jar storage set",
           "Washed glass jars, optionally on a cardboard tray.", "Stores small dry items such as clips or cotton.",
           {"organize_desk": 0.6, "decorate_bedroom": 0.8, "plant_holder": 0.3, "organize_kitchen": 1.0,
            "storage_box": 0.7, "surprise": 0.7, "decorate_room": 0.4}, ("shelf", "desk", "table"), True, _jar_grid,
           _jar_build),
    Recipe("stationery_holder", "Modular stationery holder",
           "Tiered cups bound together into a compact holder.", "Sorts pens and tools by height.",
           {"organize_desk": 0.95, "decorate_bedroom": 0.5, "plant_holder": 0.1, "organize_kitchen": 0.4,
            "storage_box": 0.4, "surprise": 0.7, "decorate_room": 0.2}, ("desk", "shelf"), True, _stat_grid,
           _stat_build),
    Recipe("planter", "Tabletop planter",
           "Upcycled pots for small ornamental plants.", "Brings a small plant to a desk or windowsill.",
           {"organize_desk": 0.3, "decorate_bedroom": 0.9, "plant_holder": 1.0, "organize_kitchen": 0.4,
            "storage_box": 0.1, "surprise": 0.8, "decorate_room": 0.8}, ("table", "desk", "shelf"), True, _plant_grid,
           _plant_build),
    Recipe("shelf_insert", "Cardboard shelf insert",
           "Compartment organizer cut from cardboard boxes.", "Separates papers and light items on a shelf.",
           {"organize_desk": 0.7, "decorate_bedroom": 0.5, "plant_holder": 0.1, "organize_kitchen": 0.7,
            "storage_box": 1.0, "surprise": 0.7, "decorate_room": 0.1}, ("shelf", "drawer", "desk"), True, _shelf_grid,
           _shelf_build),
    Recipe("bottle_vases", "Bottle vase set",
           "Whole cleaned bottles and jars arranged as bud vases.", "Decorates a table, shelf or windowsill.",
           {"organize_desk": 0.2, "decorate_bedroom": 1.0, "plant_holder": 0.3, "organize_kitchen": 0.4,
            "storage_box": 0.1, "surprise": 0.8, "decorate_room": 1.0}, ("table", "shelf", "desk"), True, _vase_grid,
           _vase_build, decorative=True),
    Recipe("wall_garden", "Hanging bottle wall garden",
           "Plastic bottles hung on cords as a vertical garden.", "Turns a bare wall into a small green wall.",
           {"organize_desk": 0.0, "decorate_bedroom": 0.8, "plant_holder": 0.9, "organize_kitchen": 0.5,
            "storage_box": 0.0, "surprise": 0.7, "decorate_room": 1.0}, ("wall",), True, _wall_grid, _wall_build,
           mount="wall", decorative=True),
    Recipe("jar_lanterns", "Jar lantern set",
           "Glass jars with battery LED tea lights.", "Soft accent lighting for a table or shelf.",
           {"organize_desk": 0.1, "decorate_bedroom": 1.0, "plant_holder": 0.0, "organize_kitchen": 0.3,
            "storage_box": 0.0, "surprise": 0.7, "decorate_room": 0.95}, ("table", "shelf"), True, _lantern_grid,
           _lantern_build, decorative=True),
    Recipe("propagation_jar", "Water propagation jar",
           "Plastic bottles cut down to wide-mouth jars for rooting cuttings.", "Roots houseplant cuttings in water.",
           {"organize_desk": 0.2, "decorate_bedroom": 0.6, "plant_holder": 0.95, "organize_kitchen": 0.4,
            "storage_box": 0.0, "surprise": 0.7, "decorate_room": 0.5}, ("table", "desk", "shelf"), True, _prop_grid,
           _prop_build),
]}
