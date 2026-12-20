/**
 * Spatial math for live AR placement, free of WebXR/DOM so it can be unit-tested.
 *
 * Conventions: metres, y up, 4x4 matrices column-major (like XRRigidTransform.matrix and XRView.projectionMatrix).
 * Normalized view coordinates (as used by XRCPUDepthInformation.getDepthInMeters) run 0..1 from the top-left.
 * Depth is the distance along the camera's viewing axis (view-space -z).
 *
 * Free-space results are best-effort: phone depth is noisy (a few cm at 1 m, worse further away), so they
 * flag obvious obstacles; they are not an architectural measurement and say nothing about load capacity.
 */
export type Vec3 = [number, number, number];
type M4 = ArrayLike<number>;

export function apply(m: M4, p: Vec3): Vec3 {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}

/** Inverse of a rigid transform (rotation + translation). */
export function invertRigid(m: M4): number[] {
  const r = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
  const t = [m[12], m[13], m[14]];
  // transpose rotation
  const out = [r[0], r[3], r[6], 0, r[1], r[4], r[7], 0, r[2], r[5], r[8], 0, 0, 0, 0, 1];
  out[12] = -(out[0] * t[0] + out[4] * t[1] + out[8] * t[2]);
  out[13] = -(out[1] * t[0] + out[5] * t[1] + out[9] * t[2]);
  out[14] = -(out[2] * t[0] + out[6] * t[1] + out[10] * t[2]);
  return out;
}

export function isFiniteVec(v: ArrayLike<number>): boolean {
  for (let i = 0; i < v.length; i++) if (!Number.isFinite(v[i])) return false;
  return true;
}

/** World point -> normalized view coords + depth. Null when the point is behind the camera. */
export function projectToView(p: Vec3, proj: M4, viewFromWorld: M4): { u: number; v: number; depth: number } | null {
  const [x, y, z] = apply(viewFromWorld, p);
  if (z >= -1e-4) return null;
  const d = -z;
  const ndcX = (proj[0] * x + proj[8] * z) / d;
  const ndcY = (proj[5] * y + proj[9] * z) / d;
  return { u: (ndcX + 1) / 2, v: (1 - ndcY) / 2, depth: d };
}

/** Normalized view coords + depth -> world point. */
export function unprojectFromView(u: number, v: number, depth: number, proj: M4, worldFromView: M4): Vec3 {
  const ndcX = 2 * u - 1, ndcY = 1 - 2 * v;
  const x = ((ndcX + proj[8]) * depth) / proj[0];
  const y = ((ndcY + proj[9]) * depth) / proj[5];
  return apply(worldFromView, [x, y, -depth]);
}

/**
 * A placement volume: origin on the supporting surface, `u`/`v` span the footprint (half-extents a, b),
 * `n` points away from the support (up for a table, out of the wall for a wall piece), extent 0..c.
 */
export type Volume = { origin: Vec3; u: Vec3; v: Vec3; n: Vec3; a: number; b: number; c: number };

export function volumeOnHorizontal(bottomCentre: Vec3, yawRad: number, w: number, d: number, h: number): Volume {
  return { origin: bottomCentre, u: [Math.cos(yawRad), 0, -Math.sin(yawRad)], v: [Math.sin(yawRad), 0, Math.cos(yawRad)],
    n: [0, 1, 0], a: w / 2, b: d / 2, c: h };
}

/** Wall piece: origin on the wall at the piece's centre height, n = the wall's outward normal (horizontal). */
export function volumeOnWall(centreOnWall: Vec3, normalYawRad: number, w: number, h: number, d: number): Volume {
  const n: Vec3 = [Math.sin(normalYawRad), 0, Math.cos(normalYawRad)];
  return { origin: centreOnWall, u: [n[2], 0, -n[0]], v: [0, 1, 0], n, a: w / 2, b: h / 2, c: d };
}

export function volumeCorners(vol: Volume, includeTop = true): Vec3[] {
  const out: Vec3[] = [];
  for (const su of [-1, 1]) for (const sv of [-1, 1]) for (const sn of includeTop ? [0, 1] : [0]) {
    out.push([0, 1, 2].map((k) => vol.origin[k] + su * vol.a * vol.u[k] + sv * vol.b * vol.v[k] + sn * vol.c * vol.n[k]) as Vec3);
  }
  return out;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export type FreeSpace = {
  verdict: "clear" | "obstacle" | "not_observed";
  observed: number; // depth points that landed on the support inside the footprint, or inside the volume
  inside: number; // depth points inside the volume (something real occupies the space)
  below: number; // points below the support inside the footprint (the surface may not extend there)
  note: string;
};

/**
 * Classify depth points (xyz triples, world frame) against a placement volume.
 * tol: how far from the support a point may be and still count as the support itself (depth noise).
 */
export function assessFreeSpace(points: ArrayLike<number>, vol: Volume,
  opts: { tol?: number; minObserved?: number; minInside?: number } = {}): FreeSpace {
  const tol = opts.tol ?? 0.025, minObserved = opts.minObserved ?? 12, minInside = opts.minInside ?? 6;
  let observed = 0, inside = 0, below = 0;
  for (let i = 0; i + 2 < points.length; i += 3) {
    const d: Vec3 = [points[i] - vol.origin[0], points[i + 1] - vol.origin[1], points[i + 2] - vol.origin[2]];
    if (!isFiniteVec(d)) continue;
    if (Math.abs(dot(d, vol.u)) > vol.a || Math.abs(dot(d, vol.v)) > vol.b) continue;
    const h = dot(d, vol.n);
    if (Math.abs(h) <= tol) observed++;
    else if (h > tol && h <= vol.c) {
      inside++;
      observed++;
    } else if (h < -tol) below++; // e.g. the floor seen past a table edge
  }
  if (observed < minObserved) {
    return { verdict: "not_observed", observed, inside, below, note: "Depth has not seen this spot clearly yet. Point the phone at it." };
  }
  if (inside >= minInside && inside / observed >= 0.08) {
    return { verdict: "obstacle", observed, inside, below, note: "Depth sees something inside this space. Move the model or clear the spot." };
  }
  return { verdict: "clear", observed, inside, below,
    note: below > observed / 3 ? "No obstacle seen, but part of the footprint may hang over an edge." : "No obstacle seen in this space (best effort)." };
}

/** Normalized-view rectangle covering the volume, or null when any corner is behind the camera. */
export function viewRect(vol: Volume, proj: M4, viewFromWorld: M4) {
  let u0 = 1, v0 = 1, u1 = 0, v1 = 0;
  for (const c of volumeCorners(vol)) {
    const p = projectToView(c, proj, viewFromWorld);
    if (!p) return null;
    u0 = Math.min(u0, p.u); v0 = Math.min(v0, p.v); u1 = Math.max(u1, p.u); v1 = Math.max(v1, p.v);
  }
  u0 = Math.max(0, u0); v0 = Math.max(0, v0); u1 = Math.min(1, u1); v1 = Math.min(1, v1);
  return u1 > u0 && v1 > v0 ? { u0, v0, u1, v1 } : null;
}

// ------------------------------------------------------------------------ footprint vs. a detected plane

/** Ray-casting point-in-polygon on (x, z). */
export function pointInPolygon(x: number, z: number, poly: { x: number; z: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.z > z) !== (b.z > z) && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

function distToSegment(x: number, z: number, a: { x: number; z: number }, b: { x: number; z: number }) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - (a.x + t * dx), z - (a.z + t * dz));
}

/**
 * Does the footprint lie on the measured plane? Corners (world) are moved into the plane's own space,
 * where the plane outline is a polygon on y = 0. Returns the smallest corner-to-edge margin (negative = outside).
 */
export function footprintOnPlane(corners: Vec3[], planeMatrix: M4, polygon: { x: number; z: number }[]) {
  const inv = invertRigid(planeMatrix);
  let margin = Infinity;
  let allIn = true;
  for (const c of corners) {
    const [x, , z] = apply(inv, c);
    const inPoly = pointInPolygon(x, z, polygon);
    let edge = Infinity;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) edge = Math.min(edge, distToSegment(x, z, polygon[i], polygon[j]));
    const m = inPoly ? edge : -edge;
    margin = Math.min(margin, m);
    if (!inPoly) allIn = false;
  }
  return { inside: allIn, marginM: Number.isFinite(margin) ? margin : 0 };
}

/** Footprint corners of a volume on its support (no height). */
export const footprint = (vol: Volume) => volumeCorners(vol, false);
