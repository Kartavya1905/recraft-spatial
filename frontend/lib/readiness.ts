/**
 * What an inventory item still needs before the design compiler may use it.
 * Mirrors the backend safety gate (backend/app/services/safety/rules.py): an item is used only
 * when its reuse status is "eligible" and it has a confirmed size. Nothing here can unlock an
 * item by itself; it only tells the user which confirmation is missing.
 */
import type { Item } from "./schemas";

export type Todo = "material" | "condition" | "edges" | "size" | "unsafe" | "no_recipe";

const MATERIAL_NAME: Record<string, string> = {
  plastic: "plastic", glass: "glass", metal: "metal", cardboard: "cardboard", paper: "paper",
  textile: "fabric", organic: "organic", battery_electronic: "electronic", unknown: "an unknown material",
};

export function itemTodo(item: Item): Todo[] {
  const codes = new Set(item.safety_flags.map((f) => f.code));
  const blocked = item.safety_flags.some((f) => f.severity === "block");
  if (blocked) return ["unsafe"];
  if (item.reuse_status === "blocked") return ["no_recipe"];
  const out: Todo[] = [];
  if (codes.has("UNKNOWN_MATERIAL") || codes.has("MATERIAL_UNCONFIRMED") || codes.has("LOW_CONFIDENCE")) out.push("material");
  if (codes.has("CONDITION_UNCONFIRMED") || codes.has("NEEDS_CLEANING") || codes.has("DAMAGED")) out.push("condition");
  if (codes.has("CAN_EDGES") || codes.has("SHARP_EDGES")) out.push("edges");
  if (!item.dimensions_cm) out.push("size");
  return out;
}

export function isReady(item: Item): boolean {
  return item.reuse_status === "eligible" && !!item.dimensions_cm;
}

/** The one-tap "it is X, clean and undamaged" confirmation is offered only when that is all that is missing
 * (plus size, which is accepted separately) and nothing about the item says otherwise. */
export function canQuickConfirm(item: Item): boolean {
  if (item.reuse_status !== "requires_confirmation") return false;
  if (item.material === "unknown" || item.condition === "damaged" || item.condition === "dirty") return false;
  if (item.condition_flags.includes("sharp_edges")) return false;
  const todo = itemTodo(item).filter((t) => t !== "size");
  return todo.length > 0 && todo.every((t) => t === "material" || t === "condition" || (t === "edges" && item.material === "metal"));
}

export function quickConfirmFields(item: Item): Record<string, unknown> {
  const fields: Record<string, unknown> = { confirm: true, condition: "clean" };
  if (item.material === "metal" && !item.condition_flags.includes("smooth_edges"))
    fields.condition_flags = [...item.condition_flags, "smooth_edges"];
  return fields;
}

export function quickConfirmLabel(item: Item): string {
  const m = MATERIAL_NAME[item.material] ?? item.material;
  return item.material === "metal" ? `Yes: it is ${m}, clean, undamaged and the rims are smooth`
    : `Yes: it is ${m}, clean and undamaged`;
}

/** The sentence shown on an item that cannot be used yet. */
export function unlockMessage(item: Item): string | null {
  const todo = itemTodo(item);
  if (todo.length === 0) return null;
  const name = item.display_name;
  const seen = item.source === "vision_model" ? "detected" : "added";
  if (todo[0] === "unsafe") return `${name} cannot be reused safely. It goes to the disposal plan instead.`;
  if (todo[0] === "no_recipe") return `${name} has no supported reuse recipe. It goes to the disposal plan instead.`;
  const m = MATERIAL_NAME[item.material] ?? item.material;
  const parts: string[] = [];
  if (todo.includes("material") || todo.includes("condition"))
    parts.push(`confirm that it is ${m}, clean, and undamaged`);
  if (todo.includes("edges")) parts.push(item.material === "metal" ? "confirm the rims are smooth or taped" : "smooth or tape the sharp edges");
  if (todo.includes("size")) parts.push(parts.length ? "then confirm its dimensions" : "confirm its dimensions");
  const text = parts.join(", ");
  return `${name} ${seen}. ${text[0].toUpperCase()}${text.slice(1)} to unlock designs.`;
}

/** Per-item lines for the Design step when nothing is ready. */
export function blockers(items: Item[]): { id: string; text: string }[] {
  return items.filter((i) => !isReady(i)).map((i) => ({ id: i.id, text: unlockMessage(i) ?? `${i.display_name} is not ready.` }));
}
