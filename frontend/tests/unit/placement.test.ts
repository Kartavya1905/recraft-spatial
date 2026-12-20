import { describe, expect, it } from "vitest";
import { placementFits, placementRange } from "@/lib/placement";
import type { DesignSpec, Surface } from "@/lib/schemas";

const spec = (width: number, depth: number, height: number) => ({ dimensions_cm: { width, depth, height } }) as unknown as DesignSpec;
const wall = { surface_id: "w", name: "Wall", surface_type: "wall", available_width_cm: 120, available_depth_cm: 25,
  available_height_cm: 100, clearance_cm: 1, height_from_floor_cm: 90, measurement_source: "user_confirmed" } as unknown as Surface;
const table = { ...wall, surface_id: "t", surface_type: "table", available_width_cm: 80, available_depth_cm: 35,
  available_height_cm: 50, height_from_floor_cm: 75 } as unknown as Surface;

describe("placementRange", () => {
  it("keeps a wall piece inside the free area at both ends of every slider", () => {
    const s = spec(22, 6.5, 72);
    const r = placementRange(s, wall, 0);
    expect(r.y).toEqual([126, 152]);
    for (const x of r.x) for (const y of r.y) expect(placementFits(s, wall, { x, z: 0, rot: 0, y }).ok).toBe(true);
    expect(placementFits(s, wall, { x: 0, z: 0, rot: 0, y: r.y[1] + 1 }).ok).toBe(false);
  });

  it("swaps footprint limits when a tabletop piece is rotated", () => {
    const s = spec(30, 10, 14);
    const r0 = placementRange(s, table, 0), r90 = placementRange(s, table, 90);
    expect(r0.x).toEqual([-24, 24]);
    expect(r90.z).toEqual([-1.5, 1.5]);
    for (const x of r90.x) for (const z of r90.z) expect(placementFits(s, table, { x, z, rot: 90 }).ok).toBe(true);
  });

  it("falls back to the whole surface when the design is too big", () => {
    expect(placementRange(spec(200, 10, 10), table, 0).x).toEqual([-40, 40]);
  });
});
