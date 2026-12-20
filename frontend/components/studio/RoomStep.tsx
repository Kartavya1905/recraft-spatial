"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { RoomScan, Surface } from "@/lib/schemas";
import { useStudio } from "@/lib/store";
import { arSupported } from "@/lib/xrsession";
import { Section, Spinner } from "@/components/ui";
import SurfaceForm, { SURFACE_TYPES } from "@/components/room/SurfaceForm";
import type { Frame } from "@/components/room/Camera360";
import type { ScanResult } from "@/components/room/RoomScanner";
import ScanReview from "@/components/room/ScanReview";
import XrStatus from "@/components/room/XrStatus";
import { coverageText } from "@/lib/spatialscene";
import { useAct } from "./StudioApp";

const RoomScanner = dynamic(() => import("@/components/room/RoomScanner"), { ssr: false });
const Camera360 = dynamic(() => import("@/components/room/Camera360"), { ssr: false });
const Panorama = dynamic(() => import("@/components/room/Panorama"), {
  ssr: false, loading: () => <div className="flex h-[360px] items-center justify-center"><Spinner label="Loading 360° view" /></div>,
});
const RoomOverview = dynamic(() => import("@/components/three/RoomOverview"), { ssr: false });

type Mode = "choose" | "ar" | "review" | "camera" | "panorama";

const SOURCE: Record<Surface["measurement_source"], string> = {
  ar_scan: "AR measured", user_confirmed: "you measured", user_estimate: "estimate",
};

function SurfaceRow({ s, onChange, onRemove }: { s: Surface; onChange: (s: Surface) => void; onRemove: () => void }) {
  const wall = s.surface_type === "wall";
  // Typing a number means the user measured it: that dimension is now user-confirmed.
  const DIM: Partial<Record<keyof Surface, "width" | "depth" | "height" | "elevation">> = {
    available_width_cm: "width", available_depth_cm: "depth", available_height_cm: "height", height_from_floor_cm: "elevation",
  };
  const num = (k: keyof Surface) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = Number(e.target.value);
    if (!Number.isFinite(v)) return;
    const dim = DIM[k];
    onChange({ ...s, [k]: v, ...(dim && s.dimension_sources ? { dimension_sources: { ...s.dimension_sources, [dim]: "user_confirmed" } } : {}) });
  };
  const unverified = Object.entries(s.dimension_sources ?? {}).filter(([k, v]) => k !== "elevation" && (v === "estimated" || v === "unknown")).map(([k]) => k);
  return (
    <div className="rounded-xl border border-line p-3" data-testid="room-surface">
      <div className="flex flex-wrap items-center gap-2">
        <input className="input max-w-56 flex-1 py-1.5" value={s.name} aria-label="Surface name"
          onChange={(e) => onChange({ ...s, name: e.target.value })} />
        <select className="input w-28 py-1.5" value={s.surface_type} aria-label={`${s.name} type`}
          onChange={(e) => onChange({ ...s, surface_type: e.target.value as Surface["surface_type"] })}>
          {SURFACE_TYPES.map((t) => <option key={t}>{t}</option>)}
        </select>
        <span className={`chip ${s.measurement_source === "ar_scan" ? "bg-sky-soft text-ink" : s.measurement_source === "user_estimate" ? "bg-amber-soft text-amber" : "bg-leaf-soft text-leaf"}`}>
          {SOURCE[s.measurement_source]}</span>
        {unverified.length > 0 && <span className="chip bg-amber-soft text-amber" title="Edit these fields to confirm them">
          {unverified.join(" & ")} not measured</span>}
        <button className="ml-auto min-h-8 px-2 text-xs text-muted hover:text-danger" onClick={onRemove} aria-label={`Remove ${s.name}`}>✕ remove</button>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <label className="text-muted">{wall ? "Free width" : "Width"} (cm)<input className="input mt-0.5 py-1" type="number" value={s.available_width_cm} onChange={num("available_width_cm")} /></label>
        <label className="text-muted">{wall ? "Sticks out" : "Depth"} (cm)<input className="input mt-0.5 py-1" type="number" value={s.available_depth_cm} onChange={num("available_depth_cm")} /></label>
        <label className="text-muted">Free height (cm)<input className="input mt-0.5 py-1" type="number" value={s.available_height_cm} onChange={num("available_height_cm")} /></label>
        <label className="text-muted">{wall ? "Starts at" : "Above floor"} (cm)<input className="input mt-0.5 py-1" type="number" value={s.height_from_floor_cm ?? 0} onChange={num("height_from_floor_cm")} /></label>
      </div>
    </div>
  );
}

export default function RoomStep() {
  const s = useStudio();
  const { act, busy } = useAct();
  const p = s.project!;
  const [mode, setMode] = useState<Mode>("choose");
  const [ar, setAr] = useState<boolean | null>(null);
  const [edits, setEdits] = useState<Surface[] | null>(null); // unsaved edits; otherwise the saved surfaces
  const draft = edits ?? p.surfaces;
  const dirty = edits !== null;
  const [frames, setFrames] = useState<Frame[]>([]);
  const [pickYaw, setPickYaw] = useState<number | null>(null);
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);

  useEffect(() => {
    arSupported().then(setAr);
  }, []);

  const save = (list: Surface[], scan?: RoomScan) =>
    act("Saving your room", async () => {
      s.setProject(await api.putContext(s.projectId!, s.token!, { surfaces: list.slice(0, 16), ...(scan ? { room_scan: scan } : {}) }));
      setEdits(null);
    });

  const edit = (list: Surface[]) => setEdits(list);

  const plan = () =>
    act("Finding the best decorations for your room", async () => {
      if (dirty) {
        s.setProject(await api.putContext(s.projectId!, s.token!, { surfaces: draft }));
        setEdits(null);
      }
      const res = await api.roomPlan(s.projectId!, s.token!);
      s.setRoomPlan(res);
      s.setCandidates(s.candidates, res.rejections);
      s.setProject(await api.getProject(s.projectId!, s.token!));
      s.setStep("design");
    });

  const scanned = p.room_scan;
  const marks = draft.filter((x) => x.scan_yaw_deg != null && x.measurement_source !== "ar_scan")
    .map((x) => ({ yaw: x.scan_yaw_deg!, label: x.name }));

  return (
    <div className="space-y-6">
      <Section eyebrow="Step 3" title="Capture your room"
        actions={<div className="flex flex-wrap gap-2">
          {draft.length === 0 && (
            <button className="btn-secondary" onClick={() => s.setStep("design")} disabled={!!busy} data-testid="skip-room">
              Skip: design without a room →</button>
          )}
          <button className="btn-primary" onClick={plan} disabled={!!busy || draft.length === 0}>
            Find the best decorations →</button>
        </div>}>
        <p className="max-w-3xl text-sm text-muted">
          Show ReCraft the space you want to decorate. It finds the walls, tables and shelves, then picks designs
          from your materials that fit them and the best spot for each.
        </p>
        {scanned && (
          <p className="text-xs text-muted">
            Last capture (partial room model): {scanned.method === "webxr_planes" ? "AR plane scan" : scanned.method === "webxr_hit_test" ? "AR marked points"
              : scanned.method === "camera_360" ? "camera 360°" : "manual"} · camera faced {scanned.coverage_deg}°
            {scanned.planes_detected ? ` · ${scanned.planes_detected} planes` : ""}{scanned.frames_captured ? ` · ${scanned.frames_captured} frames` : ""}
            {scanned.note ? ` · ${scanned.note}` : ""}
          </p>
        )}
      </Section>

      {mode === "choose" && (
        <div className="grid gap-4 md:grid-cols-3">
          <button className="card p-5 text-left transition-shadow hover:shadow-md disabled:opacity-60" onClick={() => setMode("ar")}
            disabled={ar === false} data-testid="method-ar">
            <div className="text-xs font-semibold uppercase tracking-wide text-leaf">Best · measures sizes</div>
            <div className="mt-1 font-semibold">AR room scan</div>
            <p className="mt-1 text-sm text-muted">Turn around with your phone. The surfaces it sees (walls, tops, floor) are measured in 3D; you confirm each one.</p>
            <p className="mt-2 text-xs text-muted">
              {ar === null ? "Checking this device..." : ar ? "AR is available on this device." : "Not available here: needs Android Chrome with ARCore (open this page on your phone)."}
            </p>
          </button>
          <button className="card p-5 text-left transition-shadow hover:shadow-md" onClick={() => setMode("camera")} data-testid="method-camera">
            <div className="text-xs font-semibold uppercase tracking-wide text-muted">Any camera</div>
            <div className="mt-1 font-semibold">Camera 360° capture</div>
            <p className="mt-1 text-sm text-muted">Take a frame every 30° as you turn, then click where each surface is and enter its size.</p>
            <p className="mt-2 text-xs text-muted">Photos cannot measure distance, so you type the sizes.</p>
          </button>
          <div className="card p-5">
            <div className="text-xs font-semibold uppercase tracking-wide text-muted">No camera</div>
            <div className="mt-1 font-semibold">Measure by hand</div>
            <p className="mt-1 text-sm text-muted">Add each wall, table or shelf with a tape measure, using the form below.</p>
          </div>
        </div>
      )}

      {mode === "ar" && (
        <div className="card p-5">
          <RoomScanner onCancel={() => setMode("choose")}
            onDone={(r) => {
              setScanResult(r);
              setMode("review");
            }} />
        </div>
      )}

      {mode === "review" && scanResult && (
        <div className="card grid gap-5 p-5 lg:grid-cols-[1.6fr_1fr]">
          <ScanReview candidates={scanResult.candidates} marked={scanResult.marked}
            coverageNote={coverageText(scanResult.scan.coverage_deg, scanResult.candidates.length + scanResult.marked.length)}
            onCancel={() => { setScanResult(null); setMode("choose"); }}
            onSave={(found) => {
              const keep = draft.filter((x) => x.measurement_source !== "ar_scan");
              save([...keep.map((x) => ({ ...x })), ...found], scanResult.scan);
              setScanResult(null);
              setMode("choose");
            }} />
          <div className="rounded-xl border border-line p-3"><XrStatus report={scanResult.report} /></div>
        </div>
      )}

      {mode === "camera" && (
        <div className="card p-5">
          <Camera360 onCancel={() => setMode("choose")} onDone={(f) => {
            setFrames(f);
            setMode("panorama");
            const scan: RoomScan = { method: "camera_360", coverage_deg: Math.round((f.length / 12) * 360), planes_detected: 0,
              frames_captured: f.length, note: "Frames kept on this device; sizes entered by the user." };
            save(draft, scan);
          }} />
        </div>
      )}

      {mode === "panorama" && frames.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
          <Panorama frames={frames} marks={marks} activeYaw={pickYaw} onPick={setPickYaw} />
          {pickYaw != null ? (
            <SurfaceForm key={pickYaw} yawDeg={Math.round(pickYaw)} title={`Surface at ${Math.round(pickYaw)}° in your 360° view`}
              initial={{ name: `Spot at ${Math.round(pickYaw)}°`, measurement_source: "user_estimate" }}
              onAdd={(f) => { save([...draft, f]); setPickYaw(null); }} />
          ) : (
            <div className="card p-5 text-sm text-muted">
              Click a wall, table or shelf in the 360° view to mark it, then enter its size.
              <button className="btn-ghost mt-3 block" onClick={() => setMode("choose")}>Done marking</button>
            </div>
          )}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold">Surfaces in your room ({draft.length})</h3>
            {dirty && <button className="btn-secondary px-3 py-1.5 text-xs" onClick={() => save(draft)} disabled={!!busy}>Save changes</button>}
          </div>
          {draft.length === 0 && <div className="card p-5 text-sm text-muted">No surfaces yet. Scan your room or add one by hand.</div>}
          {draft.map((x, i) => (
            <SurfaceRow key={x.surface_id ?? `new-${i}`} s={x}
              onChange={(n) => edit(draft.map((y, j) => (j === i ? n : y)))}
              onRemove={() => { save(draft.filter((_, j) => j !== i)); }} />
          ))}
          {draft.some((x) => x.measurement_source === "ar_scan") && (
            <p className="text-xs text-muted">AR widths and depths are what the phone measured (planes grow as more is seen). Free height above
              tops and how far a wall piece may stick out cannot be seen by plane detection: those are defaults, and fits that depend on them
              are marked provisional until you edit them.</p>
          )}
          {draft.length > 0 && <RoomOverview surfaces={draft} />}
        </div>
        <SurfaceForm onAdd={(f) => { save([...draft, f]); }} />
      </div>
    </div>
  );
}
