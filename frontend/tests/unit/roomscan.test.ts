import { describe, expect, it } from "vitest";
import {
  classifyHorizontal, coverageDeg, matchPlane, measurePlane, planesToSurfaces, segmentOf, surfaceFromMarks,
  yawFromQuaternion,
} from "@/lib/roomscan";

const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const at = (x: number, y: number, z: number) => [...I.slice(0, 12), x, y, z, 1];
// vertical plane facing +z (normal = +z): rotate +y onto +z (rotation -90° about x)
const wallFacingZ = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, x, y, z, 1];
const rect = (w: number, d: number) => [
  { x: -w / 2, z: -d / 2 }, { x: w / 2, z: -d / 2 }, { x: w / 2, z: d / 2 }, { x: -w / 2, z: d / 2 },
];

describe("coverage", () => {
  it("splits the turn into 12 slices and reports degrees", () => {
    expect(segmentOf(0)).toBe(0);
    expect(segmentOf(Math.PI)).toBe(6);
    expect(segmentOf(-0.01)).toBe(11);
    expect(coverageDeg([0, 1, 2, 2, 3])).toBe(120);
    expect(coverageDeg(Array.from({ length: 12 }, (_, i) => i))).toBe(360);
  });
  it("reads heading from the camera quaternion", () => {
    expect(yawFromQuaternion({ x: 0, y: 0, z: 0, w: 1 })).toBeCloseTo(0);
    const q = { x: 0, y: Math.sin(Math.PI / 4), z: 0, w: Math.cos(Math.PI / 4) }; // turned 90° left
    expect(Math.abs(yawFromQuaternion(q))).toBeCloseTo(Math.PI / 2);
  });
});

describe("planes", () => {
  it("measures a table top and classifies it by height", () => {
    const m = measurePlane({ id: "a", orientation: "horizontal", matrix: at(1, 0.74, -2), polygon: rect(0.9, 0.5) }, 0)!;
    expect(m.kind).toBe("table");
    expect(m.widthM).toBeCloseTo(0.9);
    expect(m.depthM).toBeCloseTo(0.5);
    expect(m.bottomY).toBeCloseTo(0.74);
  });
  it("puts the long side first", () => {
    const m = measurePlane({ id: "a", orientation: "horizontal", matrix: at(0, 1.6, 0), polygon: rect(0.25, 0.8) }, 0)!;
    expect(m.widthM).toBeCloseTo(0.8);
    expect(m.kind).toBe("shelf");
  });
  it("measures a wall's width and vertical extent", () => {
    const poly = rect(2, 1.2); // plane space x = along wall, z = vertical (after rotation)
    const m = measurePlane({ id: "w", orientation: "vertical", matrix: wallFacingZ(0, 1.4, -3), polygon: poly }, 0)!;
    expect(m.kind).toBe("wall");
    expect(m.widthM).toBeCloseTo(2);
    expect(m.heightM).toBeCloseTo(1.2);
    expect(m.bottomY).toBeCloseTo(0.8);
    expect(m.yawDeg).toBe(0);
  });
  it("classifies heights and semantic labels", () => {
    expect(classifyHorizontal(0.02)).toBe("floor");
    expect(classifyHorizontal(0.3)).toBe("shelf");
    expect(classifyHorizontal(0.75)).toBe("table");
    expect(classifyHorizontal(1.8)).toBe("shelf");
    expect(classifyHorizontal(0.3, "table")).toBe("table");
  });
  it("turns planes into ar_scan surfaces, dropping tiny ones", () => {
    const planes = [
      measurePlane({ id: "t", orientation: "horizontal", matrix: at(0, 0.74, 0), polygon: rect(0.9, 0.5) }, 0)!,
      measurePlane({ id: "s", orientation: "horizontal", matrix: at(0, 0.74, 0), polygon: rect(0.05, 0.05) }, 0)!,
      measurePlane({ id: "w", orientation: "vertical", matrix: wallFacingZ(0, 1.4, -3), polygon: rect(2, 1.2) }, 0)!,
    ];
    const s = planesToSurfaces(planes);
    expect(s).toHaveLength(2);
    const wall = s.find((x) => x.surface_type === "wall")!;
    expect(wall.available_width_cm).toBe(200);
    expect(wall.available_height_cm).toBe(120);
    expect(wall.height_from_floor_cm).toBe(80);
    expect(s.every((x) => x.measurement_source === "ar_scan")).toBe(true);
  });
  it("builds a surface from two marked points and matches planes for snapping", () => {
    const s = surfaceFromMarks([0, 0.75, 0], [0.6, 0.75, 0], false, 0, 1);
    expect(s.surface_type).toBe("table");
    expect(s.available_width_cm).toBe(60);
    const planes = [
      measurePlane({ id: "big", orientation: "horizontal", matrix: at(0, 0.74, 0), polygon: rect(1.6, 0.8) }, 0)!,
      measurePlane({ id: "small", orientation: "horizontal", matrix: at(0, 0.74, 0), polygon: rect(0.5, 0.4) }, 0)!,
    ];
    expect(matchPlane(planes, { type: "table", widthCm: 30, depthCm: 20 })?.id).toBe("small");
    expect(matchPlane(planes, { type: "desk", widthCm: 90, depthCm: 50 })?.id).toBe("big");
    expect(matchPlane(planes, { type: "wall", widthCm: 30, depthCm: 10 })).toBeNull();
  });
});
