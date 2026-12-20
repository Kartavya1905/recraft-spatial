"use client";

import { useEffect, useRef, useState } from "react";
import type { RoomScan, Surface } from "@/lib/schemas";
import { planesToSurfaces, SEGMENTS, surfaceFromMarks, type Vec3 } from "@/lib/roomscan";
import { startXr, type XrHandle } from "@/lib/xrsession";

/** Coverage ring: 12 slices of the 360° turn, filled as the camera faces each direction. */
export function CoverageRing({ seen, size = 120 }: { seen: number; size?: number }) {
  const filled = Math.round((seen / 360) * SEGMENTS);
  const r = size / 2 - 8;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${seen} of 360 degrees covered`}>
      {Array.from({ length: SEGMENTS }, (_, i) => {
        const a0 = (i / SEGMENTS) * 2 * Math.PI - Math.PI / 2, a1 = ((i + 1) / SEGMENTS) * 2 * Math.PI - Math.PI / 2 - 0.06;
        const c = size / 2;
        return (
          <path key={i} d={`M ${c + r * Math.cos(a0)} ${c + r * Math.sin(a0)} A ${r} ${r} 0 0 1 ${c + r * Math.cos(a1)} ${c + r * Math.sin(a1)}`}
            stroke={i < filled ? "#5fbf8a" : "rgba(255,255,255,0.35)"} strokeWidth={10} fill="none" strokeLinecap="round" />
        );
      })}
      <text x="50%" y="54%" textAnchor="middle" fill="white" fontSize={size / 5} fontWeight={600}>{seen}°</text>
    </svg>
  );
}

type Live = { coverage: number; walls: number; tops: number; floors: number; hit: boolean; planes: boolean; marks: number };

/**
 * Guided 360° room scan in WebXR. The user turns slowly in a full circle; detected planes become measured
 * surfaces (walls, table/desk tops, shelves, floor). Devices without plane detection can still mark
 * surfaces by tapping both ends of a free space with the hit-test reticle.
 */
export default function RoomScanner({ onDone, onCancel }: {
  onDone: (surfaces: Surface[], scan: RoomScan) => void; onCancel: () => void;
}) {
  const overlay = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const xr = useRef<XrHandle | null>(null);
  const marks = useRef<{ pts: { p: Vec3; vertical: boolean }[]; surfaces: Surface[] }>({ pts: [], surfaces: [] });
  const [live, setLive] = useState<Live>({ coverage: 0, walls: 0, tops: 0, floors: 0, hit: false, planes: false, marks: 0 });
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = useRef(false);

  useEffect(() => {
    const el = controls.current;
    // Taps on our buttons must not also count as an AR "select" (which marks a point).
    const stop = (e: Event) => e.preventDefault();
    el?.addEventListener("beforexrselect", stop);
    return () => el?.removeEventListener("beforexrselect", stop);
  }, []);

  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => {
      const h = xr.current;
      if (!h) return;
      const planes = h.planes();
      setLive({
        coverage: h.coverage(), walls: planes.filter((p) => p.kind === "wall").length,
        tops: planes.filter((p) => p.kind === "table" || p.kind === "shelf").length,
        floors: planes.filter((p) => p.kind === "floor").length, hit: !!h.hit(), planes: h.planesSupported(),
        marks: marks.current.surfaces.length,
      });
    }, 250);
    return () => window.clearInterval(t);
  }, [running]);

  const finish = () => {
    const h = xr.current;
    if (!h || done.current) return;
    done.current = true;
    const planes = h.planes();
    const surfaces = [...planesToSurfaces(planes), ...marks.current.surfaces].slice(0, 14);
    const scan: RoomScan = {
      method: h.planesSupported() ? "webxr_planes" : "webxr_hit_test", coverage_deg: h.coverage(),
      planes_detected: planes.length, frames_captured: 0,
      note: h.floorMeasured() ? "Heights measured from the floor (local-floor)." : "Floor height estimated (device did not provide local-floor).",
    };
    onDone(surfaces, scan);
    h.end();
  };

  const start = async () => {
    setError(null);
    done.current = false;
    marks.current = { pts: [], surfaces: [] };
    try {
      xr.current = await startXr({
        overlay: overlay.current!,
        onSelect: () => {
          const h = xr.current;
          const hit = h?.hit();
          if (!h || !hit) return;
          const m = marks.current;
          m.pts.push({ p: hit.position, vertical: hit.vertical });
          if (m.pts.length === 2) {
            const [a, b] = m.pts;
            m.surfaces.push(surfaceFromMarks(a.p, b.p, a.vertical, h.floorY(), m.surfaces.length + 1));
            m.pts = [];
          }
        },
        onEnd: () => {
          setRunning(false);
          if (!done.current) finish();
        },
      });
      setRunning(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start the AR camera.");
    }
  };

  return (
    <div>
      <style>{`.xr-root{display:none}.xr-root:xr-overlay{display:flex}`}</style>
      <div className="space-y-3">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
          <li>Stand near the middle of the room and hold your phone at chest height.</li>
          <li>Turn slowly in a full circle (360°). Point at the floor, tables, shelves and bare walls.</li>
          <li>Coloured outlines appear on surfaces the phone has measured: green tops, blue walls.</li>
          <li>No outlines on your phone? Tap the two ends of a free space (the white ring shows where).</li>
        </ol>
        <div className="flex flex-wrap gap-2">
          <button className="btn-primary" onClick={start} disabled={running}>Start 360° AR room scan</button>
          <button className="btn-ghost" onClick={onCancel}>Back</button>
        </div>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      </div>

      <div ref={overlay} className="xr-root fixed inset-0 flex-col justify-between p-4 text-white">
        <div className="rounded-2xl bg-black/55 p-3 text-sm">
          <div className="font-semibold">Turn slowly in a full circle</div>
          <div className="text-white/80">
            {live.planes
              ? `${live.walls} wall${live.walls === 1 ? "" : "s"}, ${live.tops} table/shelf top${live.tops === 1 ? "" : "s"}, ${live.floors ? "floor found" : "looking for the floor"}`
              : live.hit ? "Tap both ends of a free space to measure it." : "Move the phone slowly so it can find surfaces..."}
            {live.marks > 0 && ` · ${live.marks} marked`}
          </div>
        </div>
        <div ref={controls} className="flex items-end justify-between gap-3">
          <div className="rounded-full bg-black/45 p-1"><CoverageRing seen={live.coverage} /></div>
          <div className="flex flex-col gap-2">
            <button className="rounded-xl bg-white px-4 py-3 font-semibold text-ink" onClick={finish}>
              {live.coverage >= 300 ? "Finish scan ✓" : "Finish early"}
            </button>
            <button className="rounded-xl bg-black/55 px-4 py-2 text-sm" onClick={() => { done.current = true; xr.current?.end(); }}>Cancel</button>
          </div>
        </div>
      </div>
    </div>
  );
}
