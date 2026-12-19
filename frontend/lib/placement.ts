/** Client-side check of a manual placement on a measured surface (cm). The server evaluates the best orientation. */
import type { DesignSpec, Surface } from "./schemas";

export type Placement = { x: number; z: number; rot: 0 | 90 }; // cm offsets from surface centre
export const TOP_CLEARANCE_CM = 2;

export function placementFits(spec: DesignSpec, s: Surface, p: Placement) {
  const w = p.rot === 90 ? spec.dimensions_cm.depth : spec.dimensions_cm.width;
  const d = p.rot === 90 ? spec.dimensions_cm.width : spec.dimensions_cm.depth;
  const c = s.clearance_cm;
  const inX = Math.abs(p.x) + w / 2 + c <= s.available_width_cm / 2 + 1e-6;
  const inZ = Math.abs(p.z) + d / 2 + c <= s.available_depth_cm / 2 + 1e-6;
  const inH = spec.dimensions_cm.height + TOP_CLEARANCE_CM <= s.available_height_cm + 1e-6;
  return { ok: inX && inZ && inH, inX, inZ, inH, w, d };
}
