"""Static catalog: object labels, their material, detector text queries and typical sizes.

Typical sizes are *suggestions* shown to the user; they are never applied to an item
unless the user explicitly accepts them (provenance then becomes user_confirmed).
"""
from __future__ import annotations

from dataclasses import dataclass, field

from app.schemas.inventory import Dimensions, Material


@dataclass(frozen=True)
class LabelInfo:
    label: str
    display_name: str
    material: Material
    queries: tuple[str, ...]
    typical: Dimensions | None
    hazard: str | None = None  # safety code that always blocks creative reuse
    reusable_shape: bool = True
    notes: tuple[str, ...] = field(default_factory=tuple)


def _cyl(d: float, h: float) -> Dimensions:
    return Dimensions(shape="cylinder", diameter=d, height=h)


def _box(w: float, d: float, h: float, shape: str = "box") -> Dimensions:
    return Dimensions(shape=shape, width=w, depth=d, height=h)  # type: ignore[arg-type]


LABELS: dict[str, LabelInfo] = {
    i.label: i
    for i in [
        LabelInfo("plastic_bottle", "Plastic bottle", Material.plastic,
                  ("a plastic bottle", "a plastic water bottle"), _cyl(6.5, 22)),
        LabelInfo("plastic_container", "Plastic container", Material.plastic,
                  ("a plastic food container", "a plastic tub"), _box(12, 12, 8)),
        LabelInfo("plastic_bag", "Plastic bag", Material.plastic,
                  ("a plastic bag",), None, reusable_shape=False),
        LabelInfo("cardboard_box", "Cardboard box", Material.cardboard,
                  ("a cardboard box", "a shipping box"), _box(30, 20, 15)),
        LabelInfo("paper_tube", "Cardboard tube", Material.cardboard,
                  ("a toilet paper roll", "a cardboard tube"), _cyl(4.5, 10)),
        LabelInfo("egg_carton", "Egg carton", Material.cardboard,
                  ("an egg carton",), _box(30, 10, 7), reusable_shape=False),
        LabelInfo("paper", "Paper / newspaper", Material.paper,
                  ("a newspaper", "a magazine", "a sheet of paper"), _box(28, 21, 0.5, "flat"),
                  reusable_shape=False),
        LabelInfo("glass_jar", "Glass jar", Material.glass,
                  ("a glass jar", "a mason jar"), _cyl(8, 12)),
        LabelInfo("glass_bottle", "Glass bottle", Material.glass,
                  ("a glass bottle", "a wine bottle"), _cyl(7.5, 30)),
        LabelInfo("metal_can", "Metal can", Material.metal,
                  ("a tin can", "an aluminum soda can", "a metal food can"), _cyl(7.5, 11)),
        LabelInfo("aerosol_can", "Aerosol can", Material.metal,
                  ("an aerosol spray can",), _cyl(6.5, 20), hazard="PRESSURIZED_CONTAINER"),
        LabelInfo("battery", "Battery", Material.battery_electronic,
                  ("a battery", "a lithium battery"), None, hazard="BATTERY"),
        LabelInfo("electronic_device", "Electronic device", Material.battery_electronic,
                  ("a mobile phone", "an electronic device", "a charging cable"), None,
                  hazard="ELECTRONIC_COMPONENT"),
        LabelInfo("textile", "Textile / fabric", Material.textile,
                  ("an old t-shirt", "a piece of fabric"), _box(40, 30, 1, "flat"),
                  reusable_shape=False),
        LabelInfo("food_waste", "Food scraps", Material.organic,
                  ("food scraps", "a banana peel", "an apple core"), None,
                  hazard="ORGANIC_SPOILAGE", reusable_shape=False),
        LabelInfo("chemical_container", "Chemical container", Material.plastic,
                  ("a bleach bottle", "a cleaning spray bottle"), _cyl(9, 25),
                  hazard="CHEMICAL_CONTAINER"),
        LabelInfo("broken_glass", "Broken glass", Material.glass,
                  ("broken glass", "a shattered glass"), None, hazard="SHARP_BROKEN_GLASS",
                  reusable_shape=False),
        LabelInfo("medical_item", "Medical item", Material.unknown,
                  ("a syringe", "a medicine bottle"), None, hazard="MEDICAL_WASTE",
                  reusable_shape=False),
        LabelInfo("other", "Other item", Material.unknown, (), None, reusable_shape=False),
    ]
}

# Ordered query list for the detector -> label lookup.
DETECTOR_QUERIES: list[tuple[str, str]] = [
    (q, info.label) for info in LABELS.values() for q in info.queries
]

TOOLS = {
    "scissors": "Scissors",
    "ruler": "Ruler / tape measure",
    "utility_knife": "Utility knife (adult use)",
    "pencil": "Pencil / marker",
}

SUPPLIES = {
    "glue": "White PVA glue or glue stick",
    "tape": "Tape (masking or packing)",
    "twine": "Twine / string",
    "potting_soil": "Potting soil",
    "paint": "Acrylic paint (optional finish)",
    "cord": "Strong cord or jute rope",
    "wall_hooks": "Wall hooks rated for the load",
    "led_tealight": "Battery LED tea lights",
}

# Decorative finishes. A finish changes the look and adds a supply; it never changes dimensions.
FINISHES: dict[str, dict[str, str | None]] = {
    "natural": {"name": "Natural (as found)", "color": None, "supply": None},
    "paint_sage": {"name": "Painted sage green", "color": "#8fae8b", "supply": "paint"},
    "paint_terracotta": {"name": "Painted terracotta", "color": "#c46a4a", "supply": "paint"},
    "paint_white": {"name": "Painted chalk white", "color": "#f1efe8", "supply": "paint"},
    "paint_navy": {"name": "Painted navy", "color": "#2c3e5c", "supply": "paint"},
    "twine": {"name": "Twine-wrapped", "color": None, "supply": "twine"},
}

GOALS = {
    "organize_desk": "Organize my study desk",
    "decorate_bedroom": "Decorate my bedroom",
    "plant_holder": "Create a small plant holder",
    "organize_kitchen": "Organize my kitchen",
    "storage_box": "Make a decorative storage box",
    "decorate_room": "Decorate a room or hall",
    "surprise": "Surprise me with useful ideas",
}


def label_info(label: str) -> LabelInfo:
    return LABELS.get(label, LABELS["other"])
