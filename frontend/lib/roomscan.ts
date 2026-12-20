/**
 * Room-capture math, kept free of WebXR/DOM so it can be unit-tested.
 *
 * Frame: the AR reference space ("local-floor" when the device grants it), metres, y up.
 * A detected plane arrives as a 4x4 pose (column-major, like XRRigidTransform.matrix) and a polygon
 * in the plane's own space (y = 0, the plane's +y is its normal). We turn it into a measured surface:
 * horizontal planes become floor/table/shelf tops, vertical planes become walls.
 */
import type { Surface } from "./schemas";

export type Vec3 = [number, number, number];
export const SEGMENTS = 12; // 30° slices of the 360° turn

// ----------------------------------------------------------------------------- coverage

/** Heading (radians, about +y) from a unit quaternion (x, y, z, w): where the camera looks (-z). */
export function yawFromQuaternion(q: { x: number; y: number; z: number; w: number }): number {
  // forward = q * (0,0,-1)
  const fx = -2 * (q.x * q.z + q.w * q.y);
  const fz = -(1 - 2 * (q.x * q.x + q.y * q.y));
  return Math.atan2(fx, -fz);
}

export function segmentOf(yawRad: number, segments = SEGMENTS): number {
  const t = ((yawRad % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  return Math.min(segments - 1, Math.floor((t / (2 * Math.PI)) * segments));
}

export function coverageDeg(seen: Iterable<number>, segments = SEGMENTS): number {
  return Math.round((new Set(seen).size / segments) * 360);
}

// ----------------------------------------------------------------------------- planes → surfaces

function apply(m: ArrayLike<number>, p: Vec3): Vec3 {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}

export type PlaneInput = {
  id: string;
  orientation: "horizontal" | "vertical";
  matrix: ArrayLike<number>; // plane pose in the reference space
  polygon: { x: number; z: number }[]; // plane-space points (y = 0)
  semanticLabel?: string;
};

export type MeasuredPlane = {
  id: string;
  kind: Surface["surface_type"];
  widthM: number;
  depthM: number; // horizontal: front-to-back size; vertical: 0
  heightM: number; // vertical: the wall's vertical extent; horizontal: 0
  centre: Vec3;
  bottomY: number; // lowest point (walls) / plane height (horizontal)
  yawDeg: number; // wall: direction of its normal; horizontal: direction of its long side
  areaM2: number;
  semanticLabel?: string;
};

/** Measure a plane in world terms. `floorY` is the floor height in the same frame (0 for local-floor). */
export function measurePlane(p: PlaneInput, floorY: number): MeasuredPlane | null {
  if (p.polygon.length < 3) return null;
  const world = p.polygon.map((q) => apply(p.matrix, [q.x, 0, q.z]));
  const centre: Vec3 = [0, 1, 2].map((k) => world.reduce((a, w) => a + w[k], 0) / world.length) as Vec3;
  const m = p.matrix;
  const normal: Vec3 = [m[4], m[5], m[6]];
  if (p.orientation === "vertical") {
    // horizontal tangent along the wall = up × normal
    let tx = normal[2], tz = -normal[0];
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    const along = world.map((w) => (w[0] - centre[0]) * tx + (w[2] - centre[2]) * tz);
    const ys = world.map((w) => w[1]);
    const widthM = Math.max(...along) - Math.min(...along);
    const heightM = Math.max(...ys) - Math.min(...ys);
    return {
      id: p.id, kind: "wall", widthM, depthM: 0, heightM, centre, bottomY: Math.min(...ys) - floorY,
      yawDeg: Math.round((Math.atan2(normal[0], normal[2]) * 180) / Math.PI), areaM2: widthM * heightM,
      semanticLabel: p.semanticLabel,
    };
  }
  // horizontal: size along the plane's own x and z axes (projected to the ground)
  const ax: Vec3 = [m[0], 0, m[2]], az: Vec3 = [m[8], 0, m[10]];
  const nx = Math.hypot(ax[0], ax[2]) || 1, nz = Math.hypot(az[0], az[2]) || 1;
  const u = world.map((w) => ((w[0] - centre[0]) * ax[0] + (w[2] - centre[2]) * ax[2]) / nx);
  const v = world.map((w) => ((w[0] - centre[0]) * az[0] + (w[2] - centre[2]) * az[2]) / nz);
  let widthM = Math.max(...u) - Math.min(...u), depthM = Math.max(...v) - Math.min(...v);
  let yaw = Math.atan2(ax[0], ax[2]);
  if (depthM > widthM) {
    [widthM, depthM] = [depthM, widthM];
    yaw = Math.atan2(az[0], az[2]);
  }
  const h = centre[1] - floorY;
  return {
    id: p.id, kind: classifyHorizontal(h, p.semanticLabel), widthM, depthM, heightM: 0, centre, bottomY: h,
    yawDeg: Math.round((yaw * 180) / Math.PI), areaM2: widthM * depthM, semanticLabel: p.semanticLabel,
  };
}

/** What a horizontal plane at height h (m above the floor) most likely is. */
export function classifyHorizontal(h: number, semantic?: string): Surface["surface_type"] {
  const s = semantic?.toLowerCase();
  if (s === "floor") return "floor";
  if (s === "table" || s === "desk") return "table";
  if (h < 0.15) return "floor";
  if (h < 0.45) return "shelf"; // low bench / TV unit / bottom shelf
  if (h <= 1.15) return "table"; // tables, desks, sideboards, windowsills
  return "shelf"; // high shelves
}

const KIND_NAME: Record<Surface["surface_type"], string> = {
  wall: "Wall", table: "Table / desk top", shelf: "Shelf", floor: "Floor spot", desk: "Desk", drawer: "Drawer",
};

/** Usable surfaces from measured planes: drop tiny ones, keep the biggest per kind, cap the list. */
export function planesToSurfaces(planes: MeasuredPlane[], max = 10): Surface[] {
  const usable = planes.filter((p) => (p.kind === "wall" ? p.widthM >= 0.3 && p.heightM >= 0.3
    : p.widthM >= 0.15 && p.depthM >= 0.1));
  usable.sort((a, b) => b.areaM2 - a.areaM2);
  const counts: Record<string, number> = {};
  const out: Surface[] = [];
  for (const p of usable) {
    if (out.length >= max) break;
    counts[p.kind] = (counts[p.kind] ?? 0) + 1;
    const cm = (m: number) => Math.round(m * 1000) / 10;
    const n = counts[p.kind];
    const name = `${KIND_NAME[p.kind]} ${n} (scanned)`;
    if (p.kind === "wall") {
      out.push({
        surface_id: null, name, surface_type: "wall",
        available_width_cm: clamp(cm(p.widthM), 2, 1000), available_height_cm: clamp(cm(p.heightM), 2, 400),
        available_depth_cm: 25, clearance_cm: 2, measurement_source: "ar_scan",
        height_from_floor_cm: clamp(cm(p.bottomY), 0, 400), scan_position_m: round3(p.centre), scan_yaw_deg: p.yawDeg,
        dimension_sources: { width: "measured", depth: "estimated", height: "measured", elevation: "measured" },
      });
    } else {
      // Free height above a horizontal plane is unknown from planes alone: use a cautious default.
      const free = p.kind === "floor" ? 150 : p.kind === "shelf" && p.bottomY > 1.15 ? 30 : 60;
      out.push({
        surface_id: null, name, surface_type: p.kind,
        available_width_cm: clamp(cm(p.widthM), 2, 1000), available_depth_cm: clamp(cm(p.depthM), 2, 1000),
        available_height_cm: free, clearance_cm: 1, measurement_source: "ar_scan",
        height_from_floor_cm: clamp(cm(p.bottomY), 0, 400), scan_position_m: round3(p.centre), scan_yaw_deg: p.yawDeg,
        dimension_sources: { width: "measured", depth: "measured", height: "estimated", elevation: "measured" },
      });
    }
  }
  return out;
}

/** A surface from two points the user marked on it (hit-test only devices): the span between them is the width. */
export function surfaceFromMarks(a: Vec3, b: Vec3, vertical: boolean, floorY: number, n: number, floorMeasured = true): Surface {
  const span = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const mid: Vec3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const yaw = Math.round((Math.atan2(b[0] - a[0], b[2] - a[2]) * 180) / Math.PI);
  const h = Math.max(0, mid[1] - floorY) * 100;
  const kind = vertical ? "wall" : classifyHorizontal(h / 100);
  return {
    surface_id: null, name: `${KIND_NAME[kind]} ${n} (marked in AR)`, surface_type: kind,
    available_width_cm: clamp(Math.round(span * 1000) / 10, 2, 1000),
    available_depth_cm: vertical ? 25 : 30, available_height_cm: vertical ? 100 : 60,
    clearance_cm: vertical ? 2 : 1, measurement_source: "ar_scan",
    height_from_floor_cm: clamp(Math.round(h * 10) / 10, 0, 400), scan_position_m: round3(mid),
    scan_yaw_deg: vertical ? yaw + 90 : yaw,
    // Only the span between the two taps is measured; depth and free height are defaults for the user to check.
    dimension_sources: { width: "measured", depth: "estimated", height: "estimated", elevation: floorMeasured ? "measured" : "estimated" },
    category_confidence: vertical ? 0.6 : 0.4,
  };
}

/** Pick the detected plane that best matches a recommended surface (for snapping the model in AR). */
export function matchPlane(planes: MeasuredPlane[], want: { type: string; widthCm: number; depthCm: number }) {
  const wanted = want.type === "desk" || want.type === "drawer" ? "table" : want.type;
  const ok = planes.filter((p) => p.kind === wanted && p.widthM * 100 >= want.widthCm
    && (p.kind === "wall" || p.depthM * 100 >= want.depthCm));
  ok.sort((a, b) => a.areaM2 - b.areaM2); // smallest plane that still fits = most specific
  return ok[0] ?? null;
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}

function round3(v: Vec3): [number, number, number] {
  return v.map((x) => Math.round(x * 1000) / 1000) as [number, number, number];
}
