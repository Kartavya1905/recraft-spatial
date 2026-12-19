import { describe, expect, it } from "vitest";
import * as THREE from "three";
import fixtures from "../fixtures/specs.json";
import { DesignSpecZ, type DesignSpec } from "@/lib/schemas";
import { buildDesignGroup, disposeGroup, measureGroupCm } from "@/lib/geometry";
import { cmToM, fmtCm, mToCm } from "@/lib/units";
import { placementFits } from "@/lib/placement";

const specs = Object.entries(fixtures as Record<string, unknown>).map(([k, v]) => [k, DesignSpecZ.parse(v)] as const);

describe("units", () => {
  it("converts cm <-> m exactly", () => {
    expect(cmToM(100)).toBe(1);
    expect(cmToM(36)).toBeCloseTo(0.36, 12);
    expect(mToCm(0.105)).toBeCloseTo(10.5, 12);
    expect(mToCm(cmToM(19.3))).toBeCloseTo(19.3, 12);
  });
  it("rejects non-finite input", () => {
    expect(() => cmToM(Number.NaN)).toThrow(RangeError);
    expect(() => mToCm(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
  it("formats to one decimal", () => expect(fmtCm(10.46)).toBe("10.5 cm"));
});

describe("parametric geometry from real compiler output", () => {
  it("has fixtures for every recipe", () => {
    expect(specs.map(([k]) => k).sort()).toEqual(
      ["desk_organizer", "jar_storage", "planter", "shelf_insert", "stationery_holder"]);
  });

  for (const [recipe, spec] of specs) {
    it(`${recipe}: rendered bounding box equals DesignSpec dimensions`, () => {
      const g = buildDesignGroup(spec);
      const m = measureGroupCm(g);
      expect(m.width).toBeCloseTo(spec.dimensions_cm.width, 1);
      expect(m.depth).toBeCloseTo(spec.dimensions_cm.depth, 1);
      expect(m.height).toBeCloseTo(spec.dimensions_cm.height, 1);
      disposeGroup(g);
    });

    it(`${recipe}: scene is in metres and sits on the surface`, () => {
      const g = buildDesignGroup(spec);
      const box = new THREE.Box3().setFromObject(g);
      expect(box.min.y).toBeCloseTo(0, 4);
      expect(box.max.y).toBeCloseTo(cmToM(spec.dimensions_cm.height), 4);
      // footprint centred on the origin
      expect((box.min.x + box.max.x) / 2).toBeCloseTo(0, 3);
      expect((box.min.z + box.max.z) / 2).toBeCloseTo(0, 3);
      disposeGroup(g);
    });

    it(`${recipe}: every mesh is traceable to a part`, () => {
      const g = buildDesignGroup(spec);
      const meshes: THREE.Mesh[] = [];
      g.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
      const ids = new Set(meshes.map((x) => x.userData.partId));
      for (const p of spec.parts) expect(ids.has(p.part_id)).toBe(true);
      for (const mesh of meshes) {
        const part = spec.parts.find((p) => p.part_id === mesh.userData.partId)!;
        expect(mesh.userData.sourceObjectId ?? null).toBe(part.source_object_id ?? null);
      }
      disposeGroup(g);
    });
  }
});

describe("manual placement check", () => {
  const spec = specs.find(([k]) => k === "desk_organizer")![1] as DesignSpec; // 36 x 10.5 x 11.5
  const desk = { surface_id: "s1", name: "Desk", surface_type: "desk" as const, available_width_cm: 40,
    available_depth_cm: 25, available_height_cm: 35, clearance_cm: 1, measurement_source: "user_confirmed" as const };
  it("fits centred", () => expect(placementFits(spec, desk, { x: 0, z: 0, rot: 0 }).ok).toBe(true));
  it("overflows when pushed past the edge", () => {
    const r = placementFits(spec, desk, { x: 2, z: 0, rot: 0 });
    expect(r.ok).toBe(false);
    expect(r.inX).toBe(false);
  });
  it("rotation swaps the footprint", () => {
    const r = placementFits(spec, desk, { x: 0, z: 0, rot: 90 });
    expect(r.w).toBe(spec.dimensions_cm.depth);
    expect(r.ok).toBe(false); // 36 cm deep does not fit a 25 cm deep desk
  });
  it("respects top clearance", () => {
    const low = { ...desk, available_height_cm: spec.dimensions_cm.height + 1 };
    expect(placementFits(spec, low, { x: 0, z: 0, rot: 0 }).inH).toBe(false);
  });
});
