/** Client-side check of a manual placement on a measured surface (cm). The server evaluates the best orientation. */
import type { DesignSpec, Surface } from "./schemas";

// cm offsets from the surface centre; for a wall, y is the height of the piece's centre above the floor
export type Placement = { x: number; z: number; rot: 0 | 90; y?: number };
export const TOP_CLEARANCE_CM = 2;

export function placementFits(spec: DesignSpec, s: Surface, p: Placement) {
  if (s.surface_type === "wall") {
    const { width: w, depth: d, height: h } = spec.dimensions_cm;
    const c = s.clearance_cm, floor = s.height_from_floor_cm ?? 0;
    const y = p.y ?? floor + s.available_height_cm / 2;
    const inX = Math.abs(p.x) + w / 2 + c <= s.available_width_cm / 2 + 1e-6;
    const inZ = d <= s.available_depth_cm + 1e-6;
    const inH = y - h / 2 >= floor - 0.05 && y + h / 2 + TOP_CLEARANCE_CM <= floor + s.available_height_cm + 0.05;
    return { ok: inX && inZ && inH, inX, inZ, inH, w, d };
  }
  const w = p.rot === 90 ? spec.dimensions_cm.depth : spec.dimensions_cm.width;
  const d = p.rot === 90 ? spec.dimensions_cm.width : spec.dimensions_cm.depth;
  const c = s.clearance_cm;
  const inX = Math.abs(p.x) + w / 2 + c <= s.available_width_cm / 2 + 1e-6;
  const inZ = Math.abs(p.z) + d / 2 + c <= s.available_depth_cm / 2 + 1e-6;
  const inH = spec.dimensions_cm.height + TOP_CLEARANCE_CM <= s.available_height_cm + 1e-6;
  return { ok: inX && inZ && inH, inX, inZ, inH, w, d };
}

/** Slider limits that keep the design inside the free area (matching placementFits).
 * When the design is too big for the surface, the full surface range is returned so it can still be inspected. */
export function placementRange(spec: DesignSpec, s: Surface, rot: 0 | 90) {
  const span = (half: number, free: number): [number, number] => (half <= free ? [-free + half, free - half] : [-free, free]);
  const c = s.clearance_cm;
  if (s.surface_type === "wall") {
    const { width: w, height: h } = spec.dimensions_cm;
    const floor = s.height_from_floor_cm ?? 0, top = floor + s.available_height_cm;
    const lo = floor + h / 2, hi = top - TOP_CLEARANCE_CM - h / 2;
    return { x: span(w / 2 + c, s.available_width_cm / 2), z: [0, 0] as [number, number],
      y: (lo <= hi ? [Math.ceil(lo * 2) / 2, Math.floor(hi * 2) / 2] : [floor, top]) as [number, number] };
  }
  const w = rot === 90 ? spec.dimensions_cm.depth : spec.dimensions_cm.width;
  const d = rot === 90 ? spec.dimensions_cm.width : spec.dimensions_cm.depth;
  return { x: span(w / 2 + c, s.available_width_cm / 2), z: span(d / 2 + c, s.available_depth_cm / 2), y: [0, 0] as [number, number] };
}
