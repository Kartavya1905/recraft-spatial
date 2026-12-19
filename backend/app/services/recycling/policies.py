"""Residual waste intelligence: every inventoried unit gets an end state.

Municipal rules come only from curated JSON records in shared/recycling-policies, each with an
official source URL and verification date. Missing rules yield "Local guidance unavailable";
nothing is ever invented. "Not recyclable" is never assumed to mean "trash".
"""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import BaseModel

from app.core.config import settings
from app.schemas.design import DesignCandidate
from app.schemas.inventory import InventoryItem

EndState = Literal["allocated_to_design", "available_for_reuse", "recyclable", "compost", "donation_drop_off",
                   "regular_waste", "special_disposal", "unknown"]

STREAM_TO_STATE: dict[str, EndState] = {
    "recycling": "recyclable",
    "compost": "compost",
    "donation_drop_off": "donation_drop_off",
    "trash": "regular_waste",
    "special_drop_off": "special_disposal",
}


class PolicyRule(BaseModel):
    rule_id: str
    material: str
    labels: list[str]
    stream: str
    stream_label: str
    preparation: str
    exceptions: list[str] = []
    conditional: str | None = None
    source_title: str
    source_url: str


class Jurisdiction(BaseModel):
    jurisdiction_id: str
    name: str
    authority: str
    authority_contact: str
    verified_on: str
    rules: list[PolicyRule]


class Guidance(BaseModel):
    rule_id: str
    stream_label: str
    preparation: str
    exceptions: list[str]
    conditional: str | None
    source_title: str
    source_url: str
    verified_on: str


class Disposition(BaseModel):
    item_id: str
    display_name: str
    material: str
    quantity: int
    state: EndState
    summary: str
    design_id: str | None = None
    guidance: Guidance | None = None
    reuse_ideas: list[str] = []


class WastePlan(BaseModel):
    jurisdiction_id: str | None
    jurisdiction_name: str | None
    authority: str | None
    authority_contact: str | None
    selected_design_id: str | None
    dispositions: list[Disposition]
    totals: dict[str, int]
    accounted_units: int
    inventory_units: int


@lru_cache
def load_jurisdictions() -> dict[str, Jurisdiction]:
    out = {}
    for f in sorted(Path(settings.policy_dir).glob("*.json")):
        j = Jurisdiction.model_validate(json.loads(f.read_text(encoding="utf-8")))
        out[j.jurisdiction_id] = j
    return out


def match_rule(j: Jurisdiction, item: InventoryItem) -> PolicyRule | None:
    for r in j.rules:  # label-specific rules first
        if item.label in r.labels:
            return r
    for r in j.rules:  # then a material-wide rule without label restriction
        if not r.labels and r.material == item.material.value:
            return r
    return None


def _guidance(j: Jurisdiction, r: PolicyRule) -> Guidance:
    return Guidance(rule_id=r.rule_id, stream_label=r.stream_label, preparation=r.preparation,
                    exceptions=r.exceptions, conditional=r.conditional, source_title=r.source_title,
                    source_url=r.source_url, verified_on=j.verified_on)


def build_waste_plan(inventory: list[InventoryItem], jurisdiction_id: str | None,
                     design: DesignCandidate | None, reuse_ideas: dict[str, list[str]] | None = None) -> WastePlan:
    j = load_jurisdictions().get(jurisdiction_id or "")
    alloc = {r.item_id: r.allocated_quantity for r in design.allocation} if design else {}
    ideas = reuse_ideas or {}
    out: list[Disposition] = []
    for it in inventory:
        used = alloc.get(it.id, 0)
        if used:
            out.append(Disposition(item_id=it.id, display_name=it.display_name, material=it.material.value,
                                   quantity=used, state="allocated_to_design", design_id=design.design_id if design else None,
                                   summary=f"Reused in '{design.name}'." if design else "Reused."))
        left = it.quantity - used
        if left <= 0:
            continue
        guidance = None
        rule = match_rule(j, it) if j else None
        if rule and j:
            guidance = _guidance(j, rule)
        if it.reuse_status == "eligible" and ideas.get(it.id):
            out.append(Disposition(item_id=it.id, display_name=it.display_name, material=it.material.value,
                                   quantity=left, state="available_for_reuse", guidance=guidance,
                                   reuse_ideas=ideas[it.id],
                                   summary="Still reusable in another project; local guidance applies if you discard it."))
            continue
        if j is None:
            out.append(Disposition(item_id=it.id, display_name=it.display_name, material=it.material.value,
                                   quantity=left, state="unknown",
                                   summary="Select a municipality to get verified local guidance."))
        elif rule is None:
            out.append(Disposition(item_id=it.id, display_name=it.display_name, material=it.material.value,
                                   quantity=left, state="unknown",
                                   summary=f"Local guidance unavailable. Contact {j.authority}."))
        else:
            state = STREAM_TO_STATE.get(rule.stream, "unknown")
            summary = rule.stream_label + (f" - {rule.conditional}" if rule.conditional else "")
            out.append(Disposition(item_id=it.id, display_name=it.display_name, material=it.material.value,
                                   quantity=left, state=state, guidance=guidance, summary=summary))
    totals: dict[str, int] = {}
    for d in out:
        totals[d.state] = totals.get(d.state, 0) + d.quantity
    return WastePlan(
        jurisdiction_id=j.jurisdiction_id if j else None, jurisdiction_name=j.name if j else None,
        authority=j.authority if j else None, authority_contact=j.authority_contact if j else None,
        selected_design_id=design.design_id if design else None, dispositions=out, totals=totals,
        accounted_units=sum(d.quantity for d in out), inventory_units=sum(it.quantity for it in inventory),
    )
