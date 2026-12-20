import { describe, expect, it } from "vitest";
import {
  blockers, canQuickConfirm, isReady, itemTodo, quickConfirmFields, quickConfirmLabel, unlockMessage,
} from "@/lib/readiness";
import type { Item } from "@/lib/schemas";
import { webglAvailable } from "@/lib/webgl";

const flag = (code: string, severity: "block" | "confirm" | "info" = "confirm") => ({ code, severity, message: code });

/** A bottle exactly as /analyze returns it: model-predicted, condition unknown, no size. */
function detected(over: Partial<Item> = {}): Item {
  return {
    id: "obj_001", label: "plastic_bottle", display_name: "Plastic bottle", material: "plastic", confidence: 0.77,
    bbox: null, instance_bboxes: [], quantity: 1, dimensions_cm: null, condition: "unknown", condition_flags: [],
    source: "vision_model",
    provenance: { label: "model_predicted", material: "model_predicted", dimensions: null, condition: null, quantity: "model_predicted" },
    reuse_status: "requires_confirmation", safety_flags: [flag("MATERIAL_UNCONFIRMED"), flag("CONDITION_UNCONFIRMED")],
    ...over,
  };
}

describe("item readiness", () => {
  it("explains exactly what a detected bottle needs, in one sentence", () => {
    const b = detected();
    expect(itemTodo(b)).toEqual(["material", "condition", "size"]);
    expect(unlockMessage(b)).toBe(
      "Plastic bottle detected. Confirm that it is plastic, clean, and undamaged, then confirm its dimensions to unlock designs.");
    expect(isReady(b)).toBe(false);
  });

  it("offers a one-tap confirmation that sets material, clean and undamaged but never the size", () => {
    const b = detected();
    expect(canQuickConfirm(b)).toBe(true);
    expect(quickConfirmFields(b)).toEqual({ confirm: true, condition: "clean" });
    expect(quickConfirmLabel(b)).toBe("Yes: it is plastic, clean and undamaged");
  });

  it("does not offer the shortcut for dirty, damaged, sharp or unknown-material items", () => {
    expect(canQuickConfirm(detected({ condition: "dirty", safety_flags: [flag("NEEDS_CLEANING")] }))).toBe(false);
    expect(canQuickConfirm(detected({ condition: "damaged", safety_flags: [flag("DAMAGED")] }))).toBe(false);
    expect(canQuickConfirm(detected({ condition_flags: ["sharp_edges"], safety_flags: [flag("SHARP_EDGES")] }))).toBe(false);
    expect(canQuickConfirm(detected({ material: "unknown", safety_flags: [flag("UNKNOWN_MATERIAL")] }))).toBe(false);
  });

  it("never unlocks an unsafe bottle and says why", () => {
    const b = detected({ reuse_status: "blocked", safety_flags: [flag("CHEMICAL_RESIDUE", "block")] });
    expect(itemTodo(b)).toEqual(["unsafe"]);
    expect(canQuickConfirm(b)).toBe(false);
    expect(unlockMessage(b)).toMatch(/cannot be reused safely/);
  });

  it("only the size is left after the one-tap confirmation", () => {
    const b = detected({ condition: "clean", reuse_status: "eligible", safety_flags: [],
      provenance: { label: "user_confirmed", material: "user_confirmed", dimensions: null, condition: "user_confirmed", quantity: "user_confirmed" } });
    expect(itemTodo(b)).toEqual(["size"]);
    expect(unlockMessage(b)).toBe("Plastic bottle detected. Confirm its dimensions to unlock designs.");
    expect(isReady(b)).toBe(false);
    const sized = { ...b, dimensions_cm: { shape: "cylinder" as const, diameter: 6.5, height: 22 } };
    expect(isReady(sized)).toBe(true);
    expect(unlockMessage(sized)).toBeNull();
    expect(blockers([sized, detected({ id: "obj_002" })]).map((x) => x.id)).toEqual(["obj_002"]);
  });

  it("cans also confirm smooth rims in the same tap", () => {
    const can = detected({ label: "metal_can", display_name: "Metal can", material: "metal",
      safety_flags: [flag("MATERIAL_UNCONFIRMED"), flag("CONDITION_UNCONFIRMED"), flag("CAN_EDGES")] });
    expect(canQuickConfirm(can)).toBe(true);
    expect(quickConfirmFields(can)).toEqual({ confirm: true, condition: "clean", condition_flags: ["smooth_edges"] });
  });
});

describe("WebGL detection", () => {
  it("reports unavailable without a DOM or when no context can be created", () => {
    expect(webglAvailable(undefined)).toBe(false);
    const doc = { createElement: () => ({ getContext: () => null }) } as unknown as Document;
    expect(webglAvailable(doc)).toBe(false);
    const throwing = { createElement: () => { throw new Error("blocked"); } } as unknown as Document;
    expect(webglAvailable(throwing)).toBe(false);
  });

  it("reports available when a context exists", () => {
    const gl = { getExtension: () => ({ loseContext: () => undefined }) };
    const doc = { createElement: () => ({ getContext: (k: string) => (k === "webgl2" ? gl : null) }) } as unknown as Document;
    expect(webglAvailable(doc)).toBe(true);
  });
});
