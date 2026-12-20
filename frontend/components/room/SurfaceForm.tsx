"use client";

import { useState } from "react";
import type { Surface } from "@/lib/schemas";

export const SURFACE_TYPES: Surface["surface_type"][] = ["wall", "table", "desk", "shelf", "floor", "drawer"];

const EMPTY: Surface = { surface_id: null, name: "", surface_type: "table", available_width_cm: 60, available_depth_cm: 35,
  available_height_cm: 50, clearance_cm: 1, measurement_source: "user_confirmed", height_from_floor_cm: 75 };

/** A surface the user measured with a tape (or estimated). For a wall: width and height of the free area. */
export default function SurfaceForm({ onAdd, initial, title = "Add a surface you measured", yawDeg }: {
  onAdd: (s: Surface) => void; initial?: Partial<Surface>; title?: string; yawDeg?: number;
}) {
  const [f, setF] = useState<Surface>({ ...EMPTY, ...initial });
  const wall = f.surface_type === "wall";
  const num = (k: keyof Surface) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: Number(e.target.value) });
  const setType = (t: Surface["surface_type"]) =>
    setF(t === "wall"
      ? { ...f, surface_type: t, available_width_cm: 120, available_height_cm: 100, available_depth_cm: 25, clearance_cm: 2, height_from_floor_cm: 90 }
      : { ...f, surface_type: t, available_depth_cm: f.surface_type === "wall" ? 35 : f.available_depth_cm,
        available_height_cm: f.surface_type === "wall" ? 50 : f.available_height_cm,
        height_from_floor_cm: t === "floor" ? 0 : f.surface_type === "wall" ? 75 : f.height_from_floor_cm, clearance_cm: 1 });
  const valid = f.name.trim().length > 0 && [f.available_width_cm, f.available_depth_cm, f.available_height_cm].every((v) => v > 1 && v <= 1000);
  return (
    <div className="card space-y-3 p-4" data-testid="surface-form">
      <h3 className="text-sm font-semibold">{title}</h3>
      <div className="grid grid-cols-2 gap-2">
        <label className="col-span-2"><span className="label">Name</span>
          <input className="input" value={f.name} placeholder={wall ? "e.g. Wall beside the window" : "e.g. Side table"}
            onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Surface name" /></label>
        <label><span className="label">Type</span>
          <select className="input" value={f.surface_type} onChange={(e) => setType(e.target.value as Surface["surface_type"])} aria-label="Surface type">
            {SURFACE_TYPES.map((t) => <option key={t}>{t}</option>)}
          </select></label>
        <label><span className="label">{wall ? "Bottom of free area above floor (cm)" : "Height above floor (cm)"}</span>
          <input className="input" type="number" min={0} max={400} value={f.height_from_floor_cm ?? 0} onChange={num("height_from_floor_cm")} /></label>
        <label><span className="label">{wall ? "Free width (cm)" : "Width (cm)"}</span><input className="input" type="number" value={f.available_width_cm} onChange={num("available_width_cm")} aria-label="Width in cm" /></label>
        <label><span className="label">{wall ? "May stick out (cm)" : "Depth (cm)"}</span><input className="input" type="number" value={f.available_depth_cm} onChange={num("available_depth_cm")} aria-label="Depth in cm" /></label>
        <label><span className="label">{wall ? "Free height (cm)" : "Free height above (cm)"}</span><input className="input" type="number" value={f.available_height_cm} onChange={num("available_height_cm")} aria-label="Free height in cm" /></label>
        <label className="flex items-end gap-2 pb-2 text-xs"><input type="checkbox" checked={f.measurement_source === "user_estimate"}
          onChange={(e) => setF({ ...f, measurement_source: e.target.checked ? "user_estimate" : "user_confirmed" })} />Rough estimate</label>
      </div>
      <button className="btn-secondary w-full" disabled={!valid}
        onClick={() => { onAdd({ ...f, scan_yaw_deg: yawDeg ?? f.scan_yaw_deg ?? null }); setF({ ...EMPTY, ...initial }); }}>
        Add surface</button>
      <p className="text-[11px] text-muted">Measure with a tape. A normal photo cannot give reliable real-world sizes, so these numbers come from you.</p>
    </div>
  );
}
