import { describe, expect, it } from "vitest";
import { capabilityLevel, probeAr, summarizeSession } from "@/lib/xrcaps";
import {
  classifyHorizontalPlane, classifyVerticalPlane, coverageText, observePlane, sceneToSurface, trackingState,
} from "@/lib/spatialscene";
import {
  assessFreeSpace, footprintOnPlane, invertRigid, apply, projectToView, unprojectFromView, viewRect, volumeOnHorizontal, volumeOnWall,
  type Vec3,
} from "@/lib/freespace";
import { liveFit, placementVolume, poseMatrix, poseOnHorizontal, poseOnWall, rankSurfaces } from "@/lib/arplace";
import { buildDesignGroup, measureGroupCm } from "@/lib/geometry";
import type { DesignSpec } from "@/lib/schemas";

const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const at = (x: number, y: number, z: number) => [...I.slice(0, 12), x, y, z, 1];
const wallFacingZ = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, x, y, z, 1];
const rect = (w: number, d: number) => [{ x: -w / 2, z: -d / 2 }, { x: w / 2, z: -d / 2 }, { x: w / 2, z: d / 2 }, { x: -w / 2, z: d / 2 }];

const spec = (w: number, d: number, h: number): DesignSpec => ({
  spec_version: "1.0", design_id: "d1", recipe_type: "vase_set",
  dimensions_cm: { width: w, depth: d, height: h },
  parts: [{ part_id: "p1", name: "body", role: "body", geometry_type: "box", material: "cardboard",
    dimensions_cm: { width: w, depth: d, height: h }, position_cm: [0, h / 2, 0], rotation_deg: [0, 0, 0],
    source_object_id: null, open_top: false }],
});

// A simple symmetric perspective camera: 90° vertical FOV, square aspect, near 0.01, far 50.
const f = 1; // cot(45°)
const P = [f, 0, 0, 0, 0, f, 0, 0, 0, 0, -1.0004, -1, 0, 0, -0.02, 0];

describe("capability detection", () => {
  it("never reports AR without HTTPS, WebXR and immersive-ar", async () => {
    expect((await probeAr(undefined, false)).immersiveAr).toBe(false);
    expect((await probeAr({}, true)).webxr).toBe(false);
    const no = await probeAr({ xr: { isSessionSupported: async () => false } }, true);
    expect(no).toMatchObject({ webxr: true, immersiveAr: false });
    const boom = await probeAr({ xr: { isSessionSupported: async () => { throw new Error("x"); } } }, true);
    expect(boom.immersiveAr).toBe(false);
    expect((await probeAr({ xr: { isSessionSupported: async () => true } }, true)).immersiveAr).toBe(true);
  });

  it("does not treat immersive-ar as proof of the advanced features", () => {
    const r = summarizeSession({ enabledFeatures: ["local-floor"], referenceSpace: "local-floor", hitSource: false, depthUsage: null });
    expect(r["plane-detection"].status).toBe("unavailable");
    expect(r.anchors.status).toBe("unavailable");
    expect(r["depth-sensing"].status).toBe("unavailable");
    expect(r["hit-test"].status).toBe("unavailable");
    expect(capabilityLevel(r)).toBe("C");
  });

  it("keeps features unknown when the browser hides enabledFeatures", () => {
    const r = summarizeSession({ enabledFeatures: null, hitSource: true });
    expect(r["plane-detection"].status).toBe("unknown");
    expect(r["depth-sensing"].status).toBe("unknown");
    expect(capabilityLevel(r)).toBe("B");
  });

  it("only calls depth active once it produced data, and level A needs planes + anchors + depth", () => {
    const base = { enabledFeatures: ["hit-test", "plane-detection", "anchors", "depth-sensing"], hitSource: true, planesObserved: 3,
      anchorApi: true, depthUsage: "cpu-optimized", depthFormat: "luminance-alpha" };
    const granted = summarizeSession({ ...base, depthFrames: 0 });
    expect(granted["depth-sensing"].status).toBe("granted");
    expect(capabilityLevel(granted)).toBe("B");
    const active = summarizeSession({ ...base, depthFrames: 4 });
    expect(active["depth-sensing"].status).toBe("active");
    expect(capabilityLevel(active)).toBe("A");
    expect(capabilityLevel(null)).toBe("C");
  });
});

describe("surface identification", () => {
  it("prefers the runtime's semantic label over height", () => {
    expect(classifyHorizontalPlane({ elevationM: 0.05, widthM: 1, depthM: 1, areaM2: 1, semanticLabel: "table" }, true).category).toBe("tabletop");
    expect(classifyHorizontalPlane({ elevationM: 0.9, widthM: 1, depthM: 1, areaM2: 1, semanticLabel: "floor" }, true).category).toBe("floor");
    expect(classifyVerticalPlane({ heightM: 0.3, widthM: 0.5, elevationM: 1, semanticLabel: "wall" }).category).toBe("wall");
  });

  it("uses size and shape too, and leaves ambiguous surfaces for the user", () => {
    expect(classifyHorizontalPlane({ elevationM: 0.75, widthM: 0.8, depthM: 0.6, areaM2: 0.48 }, true).category).toBe("tabletop");
    expect(classifyHorizontalPlane({ elevationM: 0.9, widthM: 1.2, depthM: 0.25, areaM2: 0.3 }, true).category).toBe("shelf");
    expect(classifyHorizontalPlane({ elevationM: 0.6, widthM: 2.0, depthM: 1.9, areaM2: 3.8 }, true).category).toBe("unknown_horizontal");
    expect(classifyHorizontalPlane({ elevationM: 0.2, widthM: 0.5, depthM: 0.4, areaM2: 0.2 }, true).category).toBe("unknown_horizontal");
    expect(classifyVerticalPlane({ heightM: 0.35, widthM: 0.5, elevationM: 0.9 }).category).toBe("unknown_vertical");
    const s = observePlane({ id: "p", orientation: "horizontal", matrix: at(0, 0.2, 0), polygon: rect(0.5, 0.4) }, 0, true, 0)!;
    expect(s.needsConfirmation).toBe(true);
    expect(sceneToSurface(s, "x")).toBeNull(); // unknown: never saved without a user-chosen type
    expect(sceneToSurface(s, "x", "shelf")?.surface_type).toBe("shelf");
    expect(sceneToSurface(s, "x", "shelf")?.category_confidence).toBe(1);
  });

  it("lowers confidence without a measured floor", () => {
    const a = classifyHorizontalPlane({ elevationM: 0.75, widthM: 0.8, depthM: 0.6, areaM2: 0.48 }, true);
    const b = classifyHorizontalPlane({ elevationM: 0.75, widthM: 0.8, depthM: 0.6, areaM2: 0.48 }, false);
    expect(b.confidence).toBeLessThan(a.confidence);
  });
});

describe("scene model and measurement provenance", () => {
  it("marks what planes cannot observe as ESTIMATED, in physical units", () => {
    const top = observePlane({ id: "t", orientation: "horizontal", matrix: at(1, 0.75, -1), polygon: rect(0.9, 0.5) }, 0, true, 10)!;
    expect(top.sources).toEqual({ width: "MEASURED", depth: "MEASURED", height: "ESTIMATED", elevation: "MEASURED" });
    expect(top.widthM).toBeCloseTo(0.9);
    const s = sceneToSurface(top, "Desk")!;
    expect(s.available_width_cm).toBeCloseTo(90);
    expect(s.dimension_sources).toEqual({ width: "measured", depth: "measured", height: "estimated", elevation: "measured" });

    const wall = observePlane({ id: "w", orientation: "vertical", matrix: wallFacingZ(0, 1.2, -2), polygon: rect(2, 1.6) }, 0, false, 10)!;
    expect(wall.category).toBe("wall");
    expect(wall.sources.depth).toBe("ESTIMATED");
    expect(wall.sources.elevation).toBe("ESTIMATED"); // no local-floor
  });

  it("rejects non-finite plane data and reports tracking honestly", () => {
    const bad = observePlane({ id: "b", orientation: "horizontal", matrix: at(NaN, 0.7, 0), polygon: rect(1, 1) }, 0, true, 0);
    expect(bad).toBeNull();
    expect(trackingState(false, 0, 100)).toBe("lost");
    expect(trackingState(true, 0, 100)).toBe("tracked");
    expect(trackingState(true, 0, 5000)).toBe("paused");
  });

  it("describes coverage as directions faced, not a reconstructed room", () => {
    const t = coverageText(360, 2);
    expect(t).toContain("partial room model");
    expect(t).not.toMatch(/complete|full room|reconstructed the/i);
  });
});

describe("coordinate transforms and free space", () => {
  it("inverts rigid transforms", () => {
    const m = poseMatrix([0.3, 1.1, -2], 0.7);
    const p: Vec3 = [0.1, 0.2, 0.3];
    const back = apply(invertRigid(m), apply(m, p));
    back.forEach((v, i) => expect(v).toBeCloseTo(p[i]));
  });

  it("projects and unprojects view coordinates consistently (and rejects points behind the camera)", () => {
    const cam = poseMatrix([0, 1.4, 0], 0.4); // camera pose in the world
    const vfw = invertRigid(cam);
    const p: Vec3 = [-0.5, 0.9, -1.8];
    const pr = projectToView(p, P, vfw)!;
    expect(pr.u).toBeGreaterThan(0);
    expect(pr.u).toBeLessThan(1);
    const w = unprojectFromView(pr.u, pr.v, pr.depth, P, cam);
    w.forEach((v, i) => expect(v).toBeCloseTo(p[i], 6));
    expect(projectToView([0, 1.4, 5], P, invertRigid(poseMatrix([0, 1.4, 0], 0)))).toBeNull();
    // centre of view = straight ahead
    const c = unprojectFromView(0.5, 0.5, 2, P, I);
    expect(c).toEqual([0, 0, -2]);
  });

  const table = volumeOnHorizontal([0, 0.75, -1], 0, 0.3, 0.2, 0.25);
  const grid = (fn: (x: number, z: number) => number | null) => {
    const pts: number[] = [];
    for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) {
      const x = -0.14 + (i * 0.28) / 9, z = -1 - 0.09 + (j * 0.18) / 9;
      const y = fn(x, z);
      if (y !== null) pts.push(x, y, z);
    }
    return pts;
  };

  it("sees a clear table top as clear", () => {
    expect(assessFreeSpace(grid(() => 0.75), table).verdict).toBe("clear");
  });
  it("flags an obstacle inside the placement volume", () => {
    const r = assessFreeSpace(grid((x) => (x > 0 ? 0.9 : 0.75)), table);
    expect(r.verdict).toBe("obstacle");
    expect(r.inside).toBeGreaterThan(10);
  });
  it("says not observed when depth has not seen the spot", () => {
    expect(assessFreeSpace([0, 0.75, -1, 0.01, 0.75, -1], table).verdict).toBe("not_observed");
    expect(assessFreeSpace([], table).verdict).toBe("not_observed");
  });
  it("notices a footprint hanging over an edge", () => {
    const r = assessFreeSpace(grid((x) => (x > 0.02 ? 0.0 : 0.75)), table);
    expect(r.below).toBeGreaterThan(0);
    expect(r.note).toMatch(/edge/);
  });
  it("computes the on-screen rectangle of a volume in front of the camera", () => {
    const r = viewRect(table, P, invertRigid(at(0, 1.4, 0.5)));
    expect(r).not.toBeNull();
    expect(r!.u0).toBeLessThan(0.5);
    expect(r!.u1).toBeGreaterThan(0.5);
  });
});

describe("placement poses: true scale, plane boundaries", () => {
  it("pose matrices are rigid with scale exactly 1", () => {
    for (const yaw of [0, 0.3, Math.PI / 2, 2.5]) {
      const m = poseMatrix([1, 2, 3], yaw);
      expect(Math.hypot(m[0], m[1], m[2])).toBeCloseTo(1, 12);
      expect(Math.hypot(m[4], m[5], m[6])).toBeCloseTo(1, 12);
      expect(Math.hypot(m[8], m[9], m[10])).toBeCloseTo(1, 12);
    }
  });

  it("the generated model keeps the design's physical size (no rescaling)", () => {
    const g = buildDesignGroup(spec(32, 6.5, 22));
    expect(g.scale.toArray()).toEqual([1, 1, 1]);
    expect(measureGroupCm(g)).toEqual({ width: 32, depth: 6.5, height: 22 });
  });

  it("turns standing pieces towards the viewer", () => {
    const p = poseOnHorizontal([0, 0.75, -1], [0, 1.4, 0]);
    // local +z (front) should point at the viewer: +z world
    expect(p.matrix[8]).toBeCloseTo(0);
    expect(p.matrix[10]).toBeCloseTo(1);
  });

  it("hangs wall pieces with their back on the wall, centred on the tap", () => {
    const s = spec(22, 6.5, 72);
    const hit = wallFacingZ(0.2, 1.45, -2); // wall at z = -2 facing +z
    const p = poseOnWall([0.2, 1.45, -2], hit, s);
    expect(p.position[2]).toBeCloseTo(-2 + 0.0325 + 0.005);
    expect(p.position[1]).toBeCloseTo(1.45 - 0.36);
    const vol = placementVolume("wall", p, s);
    expect(vol.origin[2]).toBeCloseTo(-2);
    expect(vol.origin[1]).toBeCloseTo(1.45);
  });

  it("checks the footprint against the measured plane outline", () => {
    const s = spec(30, 20, 25);
    const plane = { matrix: at(0, 0.75, -1), polygon: rect(0.6, 0.35) };
    const ok = liveFit(placementVolume("surface", poseOnHorizontal([0, 0.75, -1], null), s), plane);
    expect(ok.status).toBe("fits");
    const edge = liveFit(placementVolume("surface", poseOnHorizontal([0.25, 0.75, -1], null), s), plane);
    expect(edge.status).toBe("outside");
    expect(liveFit(placementVolume("surface", poseOnHorizontal([0, 0.75, -1], null), s), null).status).toBe("no_outline");
    // a rotated plane
    const rot = { matrix: poseMatrix([0, 0.75, -1], Math.PI / 2), polygon: rect(0.6, 0.35) };
    expect(footprintOnPlane([[0, 0.75, -1 + 0.25]], rot.matrix, rot.polygon).inside).toBe(true);
    expect(footprintOnPlane([[0.25, 0.75, -1]], rot.matrix, rot.polygon).inside).toBe(false);
  });

  it("suggests surfaces that fit in the right orientation, recommended type first", () => {
    const top = observePlane({ id: "t", orientation: "horizontal", matrix: at(0, 0.75, -1), polygon: rect(0.6, 0.35) }, 0, true, 0)!;
    const shelf = observePlane({ id: "s", orientation: "horizontal", matrix: at(1, 1.5, -1), polygon: rect(1.2, 0.3) }, 0, true, 0)!;
    const tiny = observePlane({ id: "x", orientation: "horizontal", matrix: at(2, 0.75, -1), polygon: rect(0.2, 0.15) }, 0, true, 0)!;
    const wall = observePlane({ id: "w", orientation: "vertical", matrix: wallFacingZ(0, 1.2, -2), polygon: rect(2, 1.6) }, 0, true, 0)!;
    const s = spec(26, 7.5, 17);
    expect(rankSurfaces([tiny, shelf, top, wall], "surface", s, "shelf").map((x) => x.id)).toEqual(["s", "t"]);
    expect(rankSurfaces([tiny, shelf, top, wall], "surface", s, "table")[0].id).toBe("t");
    expect(rankSurfaces([tiny, shelf, top, wall], "wall", spec(22, 6.5, 72)).map((x) => x.id)).toEqual(["w"]);
    expect(volumeOnWall([0, 1, 0], 0, 0.2, 0.5, 0.1).n).toEqual([0, 0, 1]);
  });
});
