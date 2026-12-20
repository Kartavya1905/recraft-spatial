/**
 * Live AR placement math (pure): model poses at true physical scale, the placement volume, a live fit against
 * the measured plane outline, and which detected surface to suggest. The model is never scaled: when it does
 * not fit, the answer is a redesign, not a smaller model.
 *
 * Design geometry convention (lib/geometry): metres, origin at the centre of the footprint on the supporting
 * surface, +y up, +z the front. Wall pieces hang with their back on the wall, front facing out.
 */
import type { DesignSpec, Surface } from "./schemas";
import { footprint, footprintOnPlane, volumeOnHorizontal, volumeOnWall, type Vec3, type Volume } from "./freespace";
import type { SceneSurface } from "./spatialscene";

export type Mount = "surface" | "wall";
export type Pose = { position: Vec3; yaw: number; matrix: number[] };
export const WALL_GAP_M = 0.005;

/** Rigid pose matrix (column-major) from a position and a yaw about +y. Scale is always exactly 1. */
export function poseMatrix(position: Vec3, yaw: number): number[] {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, position[0], position[1], position[2], 1];
}

export function dimsM(spec: DesignSpec) {
  return { w: spec.dimensions_cm.width / 100, d: spec.dimensions_cm.depth / 100, h: spec.dimensions_cm.height / 100 };
}

/** Standing piece at a hit point, its front turned towards the viewer, plus any extra user rotation. */
export function poseOnHorizontal(hit: Vec3, viewer: Vec3 | null, extraYaw = 0): Pose {
  const face = viewer ? Math.atan2(viewer[0] - hit[0], viewer[2] - hit[2]) : 0;
  const yaw = face + extraYaw;
  return { position: hit, yaw, matrix: poseMatrix(hit, yaw) };
}

/** Wall piece centred on a hit point of a vertical surface (hit matrix +y = the wall's outward normal). */
export function poseOnWall(hitPos: Vec3, hitMatrix: ArrayLike<number>, spec: DesignSpec): Pose & { normalYaw: number } {
  const { d, h } = dimsM(spec);
  const normalYaw = Math.atan2(hitMatrix[4], hitMatrix[6]);
  const out = (d / 2) + WALL_GAP_M;
  const position: Vec3 = [hitPos[0] + Math.sin(normalYaw) * out, hitPos[1] - h / 2, hitPos[2] + Math.cos(normalYaw) * out];
  return { position, yaw: normalYaw, normalYaw, matrix: poseMatrix(position, normalYaw) };
}

/** The real-world space the model would occupy at this pose. */
export function placementVolume(mount: Mount, pose: Pose, spec: DesignSpec, wallPoint?: Vec3): Volume {
  const { w, d, h } = dimsM(spec);
  if (mount === "wall") {
    const centre: Vec3 = wallPoint ?? [pose.position[0] - Math.sin(pose.yaw) * (d / 2 + WALL_GAP_M), pose.position[1] + h / 2,
      pose.position[2] - Math.cos(pose.yaw) * (d / 2 + WALL_GAP_M)];
    return volumeOnWall(centre, pose.yaw, w, h, d);
  }
  return volumeOnHorizontal(pose.position, pose.yaw, w, d, h);
}

export type LiveFit = { status: "fits" | "outside" | "no_outline"; marginCm: number | null; text: string };

/** Does the footprint (wall: the back rectangle) lie inside the plane outline the device measured? */
export function liveFit(vol: Volume, plane: { matrix: ArrayLike<number>; polygon: { x: number; z: number }[] } | null, clearanceM = 0.01): LiveFit {
  if (!plane) return { status: "no_outline", marginCm: null, text: "No measured outline here: the fit is checked against your typed sizes." };
  const { inside, marginM } = footprintOnPlane(footprint(vol), plane.matrix, plane.polygon);
  const marginCm = Math.round((marginM - clearanceM) * 1000) / 10;
  if (inside && marginM >= clearanceM) return { status: "fits", marginCm, text: `Inside the measured outline (${marginCm} cm to the nearest edge).` };
  return { status: "outside", marginCm, text: inside ? "Too close to the edge of the measured outline." : "Part of it is past the edge of the measured surface." };
}

const TYPE_OK: Record<Mount, (s: SceneSurface, want?: Surface["surface_type"]) => boolean> = {
  wall: (s) => s.orientation === "vertical" && s.category !== "unknown_vertical",
  surface: (s, want) => s.orientation === "horizontal" && (s.category !== "floor" || want === "floor"),
};

/**
 * Detected surfaces ranked for this design: right orientation, big enough in some orientation (measured
 * extents only), the recommended type first, then the most confident, then the tightest fit.
 */
export function rankSurfaces(surfaces: SceneSurface[], mount: Mount, spec: DesignSpec, want?: Surface["surface_type"]) {
  const { w, d, h } = dimsM(spec);
  const big = (s: SceneSurface) => mount === "wall"
    ? s.widthM >= w + 0.04 && s.heightM >= h + 0.02
    : (s.widthM >= w + 0.02 && s.depthM >= d + 0.02) || (s.widthM >= d + 0.02 && s.depthM >= w + 0.02);
  const typeOf = (s: SceneSurface) => (s.category === "tabletop" ? "table" : s.category);
  return surfaces.filter((s) => TYPE_OK[mount](s, want) && big(s))
    .map((s) => ({ s, score: (want && typeOf(s) === want ? 2 : 0) + s.confidence - Math.min(1, s.areaM2 / 4) * 0.3 }))
    .sort((a, b) => b.score - a.score)
    .map((x) => x.s);
}
