"""Inventory mutations with provenance tracking. User corrections are never silently overwritten."""
from __future__ import annotations

from app.core.catalog import label_info
from app.schemas.inventory import InventoryItem, Provenance
from app.schemas.project import InventoryPatch, ItemFields, OpAdd, OpRemove, OpUpdate, ProjectState
from app.services.safety.rules import apply_safety


class InventoryError(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _apply_fields(item: InventoryItem, f: ItemFields) -> InventoryItem:
    upd: dict = {}
    prov = item.provenance.model_copy()
    if f.label is not None and f.label != item.label:
        info = label_info(f.label)
        upd["label"] = info.label
        upd["display_name"] = info.display_name
        prov.label = "user_corrected"
        if f.material is None:
            upd["material"] = info.material
            prov.material = "user_corrected"
    if f.display_name is not None:
        upd["display_name"] = f.display_name
        prov.label = "user_corrected" if prov.label == "model_predicted" else prov.label
    if f.material is not None and f.material != item.material:
        upd["material"] = f.material
        prov.material = "user_corrected"
    if f.quantity is not None:
        upd["quantity"] = f.quantity
        prov.quantity = "user_corrected"
    if f.clear_dimensions:
        upd["dimensions_cm"] = None
        prov.dimensions = None
    if f.dimensions_cm is not None:
        upd["dimensions_cm"] = f.dimensions_cm
        prov.dimensions = "user_confirmed"
    if f.condition is not None:
        upd["condition"] = f.condition
        prov.condition = "user_confirmed"
    if f.condition_flags is not None:
        upd["condition_flags"] = f.condition_flags
        prov.condition = "user_confirmed"
    if f.confirm:
        if prov.label == "model_predicted":
            prov.label = "user_confirmed"
        if prov.material == "model_predicted":
            prov.material = "user_confirmed"
        if prov.quantity == "model_predicted":
            prov.quantity = "user_confirmed"
    upd["provenance"] = prov
    return InventoryItem.model_validate({**item.model_dump(), **{k: (v.model_dump() if hasattr(v, "model_dump") else v)
                                                                  for k, v in upd.items()}})


def new_item(state: ProjectState, f: ItemFields) -> InventoryItem:
    info = label_info(f.label or "other")
    oid = f"obj_{state.next_object_seq:03d}"
    state.next_object_seq += 1
    item = InventoryItem(
        id=oid, label=info.label, display_name=f.display_name or info.display_name,
        material=f.material or info.material, quantity=f.quantity or 1, dimensions_cm=f.dimensions_cm,
        condition=f.condition or "unknown", condition_flags=f.condition_flags or [], source="user_added",
        provenance=Provenance(label="user_confirmed", material="user_confirmed", quantity="user_confirmed",
                              dimensions="user_confirmed" if f.dimensions_cm else None,
                              condition="user_confirmed" if f.condition else None),
    )
    return item


def mark_plan_changed(state: ProjectState) -> None:
    """Inventory/constraint change -> new plan version; existing designs become stale."""
    state.plan_version += 1
    for d in state.designs.values():
        d.status = "stale"


def apply_patch(state: ProjectState, patch: InventoryPatch) -> ProjectState:
    items = {it.id: it for it in state.inventory}
    order = [it.id for it in state.inventory]
    for op in patch.operations:
        if isinstance(op, OpUpdate):
            if op.id not in items:
                raise InventoryError("ITEM_NOT_FOUND", f"No inventory item {op.id}.")
            items[op.id] = _apply_fields(items[op.id], op.fields)
        elif isinstance(op, OpAdd):
            if len(items) >= 60:
                raise InventoryError("INVENTORY_FULL", "An inventory can hold at most 60 entries.")
            it = new_item(state, op.fields)
            items[it.id] = it
            order.append(it.id)
        elif isinstance(op, OpRemove):
            if op.id not in items:
                raise InventoryError("ITEM_NOT_FOUND", f"No inventory item {op.id}.")
            del items[op.id]
            order.remove(op.id)
    state.inventory = apply_safety([items[i] for i in order])
    mark_plan_changed(state)
    return state


def merge_detections(state: ProjectState, detected: list[InventoryItem]) -> ProjectState:
    """Replace unedited model items with new detections; keep user-added and user-edited items."""
    def edited(it: InventoryItem) -> bool:
        p = it.provenance
        return it.source == "user_added" or any(
            v in ("user_corrected", "user_confirmed") for v in (p.label, p.material, p.dimensions, p.condition))

    kept = [it for it in state.inventory if edited(it)]
    renumbered = []
    for it in detected:
        renumbered.append(it.model_copy(update={"id": f"obj_{state.next_object_seq:03d}"}))
        state.next_object_seq += 1
    state.inventory = apply_safety(kept + renumbered)
    mark_plan_changed(state)
    return state
