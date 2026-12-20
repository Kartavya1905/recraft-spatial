"use client";

import { useEffect, useRef, useState } from "react";
import type { RoomScan, Surface } from "@/lib/schemas";
import { SEGMENTS, surfaceFromMarks, type Vec3 } from "@/lib/roomscan";
import type { SceneSurface } from "@/lib/spatialscene";
import { summarizeSession, type FeatureName, type FeatureReport } from "@/lib/xrcaps";
import { startXr, type XrHandle } from "@/lib/xrsession";
import XrStatus from "./XrStatus";

/** Coverage ring: 12 slices of the turn, filled as the camera FACES each direction (not room completeness). */
export function CoverageRing({ seen, size = 120 }: { seen: number; size?: number }) {
  const filled = Math.round((seen / 360) * SEGMENTS);
  const r = size / 2 - 8;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Camera faced ${seen} of 360 degrees`}>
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

type Live = { coverage: number; walls: number; tops: number; floors: number; unsure: number; hit: boolean; tracking: string; marks: number };

export type ScanResult = { candidates: SceneSurface[]; marked: Surface[]; scan: RoomScan; report: Record<FeatureName, FeatureReport> };

/**
 * Guided AR room scan (WebXR). The user turns slowly; detected planes become candidate surfaces with measured
 * extents. Devices without plane detection can still mark a free space by tapping its two ends with the reticle.
 * The result is a partial room model that the user reviews before it is saved.
 */
export default function RoomScanner({ onDone, onCancel }: { onDone: (r: ScanResult) => void; onCancel: () => void }) {
  const overlay = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const xr = useRef<XrHandle | null>(null);
  const marks = useRef<{ pts: { p: Vec3; vertical: boolean }[]; surfaces: Surface[] }>({ pts: [], surfaces: [] });
  const [live, setLive] = useState<Live>({ coverage: 0, walls: 0, tops: 0, floors: 0, unsure: 0, hit: false, tracking: "lost", marks: 0 });
  const [report, setReport] = useState<Record<FeatureName, FeatureReport> | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = useRef(false);

  useEffect(() => {
    const el = controls.current;
    // Taps on our buttons must not also count as an AR "select" (which marks a point).
    const stop = (e: Event) => e.preventDefault();
    el?.addEventListener("beforexrselect", stop);
    return () => {
      el?.removeEventListener("beforexrselect", stop);
      xr.current?.end(); // never leave the camera running after the scanner goes away
    };
  }, []);

  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => {
      const h = xr.current;
      if (!h) return;
      const s = h.surfaces();
      setLive({
        coverage: h.coverage(), walls: s.filter((p) => p.category === "wall").length,
        tops: s.filter((p) => ["tabletop", "desk", "shelf"].includes(p.category)).length,
        floors: s.filter((p) => p.category === "floor").length, unsure: s.filter((p) => p.needsConfirmation).length,
        hit: !!h.hit(), tracking: h.viewerTracking(), marks: marks.current.surfaces.length,
      });
      setReport(summarizeSession(h.facts()));
    }, 300);
    return () => window.clearInterval(t);
  }, [running]);

  const finish = () => {
    const h = xr.current;
    if (!h || done.current) return;
    done.current = true;
    const candidates = h.surfaces().map((s) => ({ ...s }));
    const facts = h.facts();
    const rep = summarizeSession(facts);
    const scan: RoomScan = {
      method: (facts.planesObserved ?? 0) > 0 ? "webxr_planes" : "webxr_hit_test", coverage_deg: h.coverage(),
      planes_detected: facts.planesObserved ?? 0, frames_captured: 0,
      note: `${h.floorMeasured() ? "Heights measured from the floor." : "Floor height estimated (no local-floor)."} Partial room model: only observed surfaces.`,
    };
    onDone({ candidates, marked: marks.current.surfaces, scan, report: rep });
    h.end();
  };

  const start = async () => {
    setError(null);
    done.current = false;
    marks.current = { pts: [], surfaces: [] };
    try {
      xr.current = await startXr({
        overlay: overlay.current!,
        depth: false, // planes give sizes; depth is used during placement, where it matters
        onSelect: () => {
          const h = xr.current;
          const hit = h?.hit();
          if (!h || !hit) return;
          const m = marks.current;
          m.pts.push({ p: hit.position, vertical: hit.vertical });
          if (m.pts.length === 2) {
            const [a, b] = m.pts;
            m.surfaces.push(surfaceFromMarks(a.p, b.p, a.vertical, h.floorY(), m.surfaces.length + 1, h.floorMeasured()));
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

  const found = live.walls + live.tops + live.floors;
  return (
    <div>
      <style>{`.xr-root{display:none}.xr-root:xr-overlay{display:flex}`}</style>
      <div className="space-y-3">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
          <li>Stand near the middle of the room and hold your phone at chest height.</li>
          <li>Turn slowly. Point at the floor, table tops, shelves and bare walls you might decorate.</li>
          <li>Faint outlines appear on surfaces the phone has measured: green tops, blue walls, grey unsure.</li>
          <li>No outlines? Tap the two ends of a free space (the white ring shows where).</li>
        </ol>
        <p className="text-xs text-muted">Only what the phone sees is measured. You review every surface before it is saved.</p>
        <div className="flex flex-wrap gap-2">
          <button className="btn-primary" onClick={start} disabled={running}>Start AR room scan</button>
          <button className="btn-ghost" onClick={onCancel}>Back</button>
        </div>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      </div>

      <div ref={overlay} className="xr-root fixed inset-0 flex-col justify-between p-4 text-white">
        <div className="rounded-2xl bg-black/50 p-3 text-sm">
          <div className="font-semibold">{live.tracking === "tracked" ? "Turn slowly" : "Hold still: tracking is limited"}</div>
          <div className="text-white/85">
            {found > 0
              ? `${live.walls} wall${live.walls === 1 ? "" : "s"} · ${live.tops} top${live.tops === 1 ? "" : "s"} · ${live.floors ? "floor" : "no floor yet"}${live.unsure ? ` · ${live.unsure} unsure` : ""}`
              : live.hit ? "Tap both ends of a free space to measure it." : "Move the phone slowly so it can find surfaces..."}
            {live.marks > 0 && ` · ${live.marks} marked`}
          </div>
        </div>
        <div ref={controls} className="flex items-end justify-between gap-3">
          <div className="flex flex-col gap-2">
            <div className="w-fit rounded-full bg-black/40 p-1"><CoverageRing seen={live.coverage} size={96} /></div>
            <details className="max-w-56 rounded-xl bg-black/50 p-2">
              <summary className="text-xs">Device features</summary>
              <XrStatus report={report} dark />
            </details>
          </div>
          <div className="flex flex-col gap-2">
            <button className="rounded-xl bg-white px-4 py-3 font-semibold text-ink" onClick={finish}>Review {found + live.marks} found</button>
            <button className="rounded-xl bg-black/55 px-4 py-2 text-sm" onClick={() => { done.current = true; xr.current?.end(); onCancel(); }}>Cancel</button>
          </div>
        </div>
      </div>
    </div>
  );
}

