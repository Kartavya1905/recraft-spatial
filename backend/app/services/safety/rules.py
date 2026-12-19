"""Deterministic material safety gate.

Safety is a hard constraint: an item whose status is not ``eligible`` never reaches the
design compiler. The LLM/vision layer cannot override these rules.
"""
from __future__ import annotations

from app.core.catalog import label_info
from app.schemas.inventory import InventoryItem, Material, ReuseStatus, SafetyFlag

LOW_CONFIDENCE = 0.35

HAZARD_MESSAGES = {
    "BATTERY": "Batteries can catch fire or explode. Never reuse them in DIY builds; use special disposal.",
    "ELECTRONIC_COMPONENT": "Electronics may contain batteries and hazardous parts. Not eligible for DIY reuse.",
    "PRESSURIZED_CONTAINER": "Pressurized containers can burst when cut or heated. Not eligible for DIY reuse.",
    "CHEMICAL_CONTAINER": "May hold chemical residue. Not eligible for creative reuse.",
    "SHARP_BROKEN_GLASS": "Broken glass is a cut hazard. Not eligible for reuse.",
    "MEDICAL_WASTE": "Medical/biohazard items are never reused. Use special disposal.",
    "ORGANIC_SPOILAGE": "Food scraps spoil and attract pests. Compost instead of reusing.",
}


def assess_item(item: InventoryItem) -> tuple[ReuseStatus, list[SafetyFlag]]:
    """Return the reuse status and the flags that explain it. Pure function."""
    flags: list[SafetyFlag] = []
    info = label_info(item.label)
    cf = set(item.condition_flags)

    def block(code: str, msg: str) -> None:
        flags.append(SafetyFlag(code=code, severity="block", message=msg))

    def confirm(code: str, msg: str) -> None:
        flags.append(SafetyFlag(code=code, severity="confirm", message=msg))

    # --- hard blocks -------------------------------------------------------------
    if info.hazard:
        block(info.hazard, HAZARD_MESSAGES[info.hazard])
    if item.material == Material.battery_electronic and not info.hazard:
        block("BATTERY", HAZARD_MESSAGES["BATTERY"])
    if "chemical_residue" in cf:
        block("CHEMICAL_RESIDUE", "Item has chemical residue. Not eligible for creative reuse.")
    if "mold" in cf:
        block("MOLD", "Mold-contaminated material is not reused.")
    if "pressurized" in cf:
        block("PRESSURIZED_CONTAINER", HAZARD_MESSAGES["PRESSURIZED_CONTAINER"])
    if "leaking" in cf:
        block("LEAKING", "Leaking containers are not reused.")
    if item.material == Material.glass and (item.condition == "damaged" or "sharp_edges" in cf):
        block("SHARP_BROKEN_GLASS", "Chipped or cracked glass is a cut hazard. Not eligible for reuse.")
    if not info.reusable_shape and not info.hazard and item.label != "other":
        flags.append(SafetyFlag(code="NO_SUPPORTED_RECIPE", severity="info",
                                message="No supported reuse recipe for this item type; it goes to the waste plan."))

    # --- requires confirmation ---------------------------------------------------
    if item.material == Material.unknown:
        confirm("UNKNOWN_MATERIAL", "Material is unknown. Confirm what it is made of.")
    if item.confidence is not None and item.confidence < LOW_CONFIDENCE and item.provenance.label == "model_predicted":
        confirm("LOW_CONFIDENCE", f"Detector confidence {item.confidence:.2f} is low. Confirm this item.")
    if item.provenance.material == "model_predicted" and not info.hazard:
        if item.material in (Material.plastic, Material.glass):
            confirm("MATERIAL_UNCONFIRMED", "Check the material: plastic or glass? In our TACO evaluation the detector "
                                            "labelled half of the glass bottles as plastic. Glass must never be cut.")
        else:
            confirm("MATERIAL_UNCONFIRMED", "Confirm the material the detector guessed.")
    if item.condition == "unknown":
        confirm("CONDITION_UNCONFIRMED", "Confirm the item is clean and undamaged.")
    elif item.condition == "dirty":
        confirm("NEEDS_CLEANING", "Clean and dry this item before reuse.")
    elif item.condition == "damaged" and item.material != Material.glass:
        confirm("DAMAGED", "Item is damaged. Confirm it is still structurally usable.")
    if item.material == Material.metal and not info.hazard and "smooth_edges" not in cf:
        confirm("CAN_EDGES", "Can rims can be sharp. Confirm the edges are smooth or taped.")
    if "sharp_edges" in cf and item.material != Material.glass:
        confirm("SHARP_EDGES", "Sharp edges must be smoothed or taped before reuse.")

    if any(f.severity == "block" for f in flags):
        return "blocked", flags
    if not info.reusable_shape:
        return "blocked", flags
    if any(f.severity == "confirm" for f in flags):
        return "requires_confirmation", flags
    return "eligible", flags


def apply_safety(items: list[InventoryItem]) -> list[InventoryItem]:
    out = []
    for it in items:
        status, flags = assess_item(it)
        out.append(it.model_copy(update={"reuse_status": status, "safety_flags": flags}))
    return out
