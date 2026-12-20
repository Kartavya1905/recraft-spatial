/**
 * SpatialScene: the partial room model built from what one AR session actually observed.
 *
 * Every candidate surface keeps where each number came from:
 *  MEASURED        the AR runtime measured it (plane extent, height above a local-floor origin)
 *  ESTIMATED       derived or defaulted (free height above a tabletop, floor height without local-floor)
 *  USER_CONFIRMED  typed or confirmed by the user
 *  UNKNOWN         nothing observed it
 * Only surfaces that were seen are in the scene: unobserved parts of the room are not invented, and the
 * 360° coverage only says which directions the camera faced, not that the room was reconstructed.
 * Units: metres in the scene, centimetres when converted for the design API.
 */
import type { Surface } from "./schemas";
import { measurePlane, type MeasuredPlane, type PlaneInput, type Vec3 } from "./roomscan";

export type Provenance = "MEASURED" | "ESTIMATED" | "USER_CONFIRMED" | "UNKNOWN";
export type Category = "floor" | "tabletop" | "desk" | "shelf" | "wall" | "unknown_horizontal" | "unknown_vertical";
export type Tracking = "tracked" | "paused" | "lost";

export type SceneSurface = {
  id: string; // stable for the life of the session (follows the XRPlane object)
  orientation: "horizontal" | "vertical";
  category: Category;
  categorySource: "semantic_label" | "geometry" | "user";
  confidence: number; // 0..1, how sure the category is
  needsConfirmation: boolean;
  centre: Vec3;
  normal: Vec3;
  yawDeg: number;
  widthM: number;
  depthM: number; // horizontal: front-to-back; wall: how far a piece may stick out (not observable: ESTIMATED)
  heightM: number; // wall: vertical extent; horizontal: free height above (not observable from planes: ESTIMATED)
  elevationM: number; // horizontal: top above the floor; wall: bottom of the observed wall area
  sources: { width: Provenance; depth: Provenance; height: Provenance; elevation: Provenance };
  uncertaintyM: number; // rough ± on the measured extents
  areaM2: number;
  lastSeenMs: number;
  tracking: Tracking;
  anchorId?: string;
  semanticLabel?: string;
};

export type SpatialScene = {
  surfaces: SceneSurface[];
  floorSource: Provenance; // MEASURED with local-floor, ESTIMATED otherwise
  coverageDeg: number; // directions the camera faced, NOT room completeness
  partial: true; // a scan is always a partial room model
};

/** Free height above a horizontal surface cannot be seen by plane detection: a cautious default, marked ESTIMATED. */
export function defaultFreeHeightM(category: Category, elevationM: number): number {
  if (category === "floor") return 1.5;
  if (category === "shelf") return elevationM > 1.15 ? 0.3 : 0.35;
  return 0.6;
}

/**
 * Category of a horizontal plane from more than its height: semantic label first (when the runtime gives one),
 * then height, size and shape together. Ambiguous cases are marked for the user to confirm.
 */
export function classifyHorizontalPlane(p: { elevationM: number; widthM: number; depthM: number; areaM2: number; semanticLabel?: string },
  floorMeasured: boolean): { category: Category; confidence: number; source: SceneSurface["categorySource"] } {
  const s = p.semanticLabel?.toLowerCase();
  if (s === "floor") return { category: "floor", confidence: 0.95, source: "semantic_label" };
  if (s === "table") return { category: "tabletop", confidence: 0.9, source: "semantic_label" };
  if (s === "desk") return { category: "desk", confidence: 0.9, source: "semantic_label" };
  if (s === "shelf") return { category: "shelf", confidence: 0.9, source: "semantic_label" };
  const h = p.elevationM;
  const penalty = floorMeasured ? 0 : 0.15; // heights are less certain without a floor origin
  if (h < 0.12) return { category: "floor", confidence: (p.areaM2 > 0.5 ? 0.85 : 0.65) - penalty, source: "geometry" };
  if (h < 0.3) return { category: "unknown_horizontal", confidence: 0.3, source: "geometry" }; // step, low bench, rug pile?
  const narrow = p.depthM < 0.45 && p.widthM / Math.max(p.depthM, 0.01) > 2.2;
  if (h < 0.5) return { category: "shelf", confidence: (narrow ? 0.55 : 0.4) - penalty, source: "geometry" };
  if (h <= 1.15) {
    if (p.areaM2 > 3) return { category: "unknown_horizontal", confidence: 0.3, source: "geometry" }; // bed? counter run?
    if (narrow) return { category: "shelf", confidence: 0.45 - penalty, source: "geometry" }; // sill, sideboard ledge
    return { category: "tabletop", confidence: 0.6 - penalty, source: "geometry" };
  }
  if (h <= 2.2) return { category: "shelf", confidence: (narrow ? 0.55 : 0.4) - penalty, source: "geometry" };
  return { category: "unknown_horizontal", confidence: 0.25, source: "geometry" };
}

export function classifyVerticalPlane(p: { heightM: number; widthM: number; elevationM: number; semanticLabel?: string }) {
  const s = p.semanticLabel?.toLowerCase();
  if (s === "wall") return { category: "wall" as Category, confidence: 0.95, source: "semantic_label" as const };
  if (s && s !== "wall") return { category: "unknown_vertical" as Category, confidence: 0.6, source: "semantic_label" as const };
  // Real walls are tall and usually start near the floor; a short vertical patch may be a cabinet side or door.
  if (p.heightM >= 0.8 || (p.heightM >= 0.5 && p.elevationM < 0.6)) {
    return { category: "wall" as Category, confidence: p.heightM >= 1.2 ? 0.75 : 0.55, source: "geometry" as const };
  }
  return { category: "unknown_vertical" as Category, confidence: 0.3, source: "geometry" as const };
}

export const CONFIRM_BELOW = 0.6;

/** One measured plane -> scene surface with provenance. */
export function toSceneSurface(m: MeasuredPlane, normal: Vec3, floorMeasured: boolean, nowMs: number): SceneSurface {
  const vertical = m.kind === "wall";
  const elev = m.bottomY;
  const cls = vertical
    ? classifyVerticalPlane({ heightM: m.heightM, widthM: m.widthM, elevationM: elev, semanticLabel: m.semanticLabel })
    : classifyHorizontalPlane({ elevationM: elev, widthM: m.widthM, depthM: m.depthM, areaM2: m.areaM2, semanticLabel: m.semanticLabel },
      floorMeasured);
  const confidence = Math.max(0.05, Math.min(1, cls.confidence));
  return {
    id: m.id, orientation: vertical ? "vertical" : "horizontal", category: cls.category, categorySource: cls.source,
    confidence, needsConfirmation: confidence < CONFIRM_BELOW || cls.category.startsWith("unknown"),
    centre: m.centre, normal, yawDeg: m.yawDeg, widthM: m.widthM,
    depthM: vertical ? 0.25 : m.depthM,
    heightM: vertical ? m.heightM : defaultFreeHeightM(cls.category, elev),
    elevationM: elev,
    sources: {
      width: "MEASURED",
      depth: vertical ? "ESTIMATED" : "MEASURED",
      height: vertical ? "MEASURED" : "ESTIMATED",
      elevation: floorMeasured ? "MEASURED" : "ESTIMATED",
    },
    uncertaintyM: Math.max(0.02, 0.03 * Math.max(m.widthM, m.depthM, m.heightM)),
    areaM2: m.areaM2, lastSeenMs: nowMs, tracking: "tracked", semanticLabel: m.semanticLabel,
  };
}

/** Plane input -> scene surface (null for degenerate planes). Normal is the plane's +y axis. */
export function observePlane(p: PlaneInput, floorY: number, floorMeasured: boolean, nowMs: number): SceneSurface | null {
  if (!isFinitePlane(p)) return null;
  const m = measurePlane(p, floorY);
  if (!m) return null;
  return toSceneSurface(m, [p.matrix[4], p.matrix[5], p.matrix[6]], floorMeasured, nowMs);
}

export function isFinitePlane(p: PlaneInput): boolean {
  for (let i = 0; i < 16; i++) if (!Number.isFinite(p.matrix[i])) return false;
  return p.polygon.length >= 3 && p.polygon.every((q) => Number.isFinite(q.x) && Number.isFinite(q.z));
}

/** Tracking state from the runtime's tracked set and how recently the plane was updated. */
export function trackingState(inTrackedSet: boolean, lastSeenMs: number, nowMs: number, pauseAfterMs = 1500): Tracking {
  if (!inTrackedSet) return "lost";
  return nowMs - lastSeenMs > pauseAfterMs ? "paused" : "tracked";
}

/** Usable size thresholds: tiny fragments are not offered as placement candidates. */
export function usable(s: SceneSurface): boolean {
  return s.orientation === "vertical" ? s.widthM >= 0.3 && s.heightM >= 0.3 : s.widthM >= 0.15 && s.depthM >= 0.1;
}

const CATEGORY_TYPE: Record<Category, Surface["surface_type"] | null> = {
  floor: "floor", tabletop: "table", desk: "desk", shelf: "shelf", wall: "wall", unknown_horizontal: null, unknown_vertical: null,
};
export const CATEGORY_LABEL: Record<Category, string> = {
  floor: "Floor", tabletop: "Table top", desk: "Desk", shelf: "Shelf", wall: "Wall",
  unknown_horizontal: "Unknown flat surface", unknown_vertical: "Unknown upright surface",
};

const cm = (m: number) => Math.round(m * 1000) / 10;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const r3 = (v: Vec3) => v.map((x) => Math.round(x * 1000) / 1000) as [number, number, number];
const SRC: Record<Provenance, "measured" | "estimated" | "user_confirmed" | "unknown"> = {
  MEASURED: "measured", ESTIMATED: "estimated", USER_CONFIRMED: "user_confirmed", UNKNOWN: "unknown",
};

/**
 * Scene surface -> design-API surface. `type` overrides the category (the user's confirmation).
 * Returns null when the category is unknown and the user has not chosen a type.
 */
export function sceneToSurface(s: SceneSurface, name: string, type?: Surface["surface_type"]): Surface | null {
  const t = type ?? CATEGORY_TYPE[s.category];
  if (!t) return null;
  const confirmed = !!type || s.categorySource === "user";
  const wall = t === "wall";
  return {
    surface_id: null, name: name.slice(0, 60), surface_type: t,
    available_width_cm: clamp(cm(s.widthM), 2, 1000),
    available_depth_cm: clamp(cm(s.depthM), 2, 1000),
    available_height_cm: clamp(cm(s.heightM), 2, wall ? 400 : 500),
    clearance_cm: wall ? 2 : 1, measurement_source: "ar_scan",
    height_from_floor_cm: clamp(cm(s.elevationM), 0, 400), scan_position_m: r3(s.centre), scan_yaw_deg: clamp(s.yawDeg, -360, 360),
    dimension_sources: {
      width: SRC[s.sources.width], depth: SRC[s.sources.depth], height: SRC[s.sources.height], elevation: SRC[s.sources.elevation],
    },
    category_confidence: confirmed ? 1 : Math.round(s.confidence * 100) / 100,
  };
}

/** Coverage wording that never implies a full reconstruction. */
export function coverageText(coverageDeg: number, surfaces: number): string {
  return `Camera faced ${coverageDeg}° of directions · ${surfaces} surface${surfaces === 1 ? "" : "s"} observed. `
    + "This is a partial room model: only what the phone saw is included.";
}
