"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { Placement as Eval, Redesign, Surface } from "@/lib/schemas";
import { selectedDesign, useStudio } from "@/lib/store";
import { fmtCm } from "@/lib/units";
import { Section, Spinner } from "@/components/ui";
import type { Placement } from "@/components/three/RoomPreview";
import { useAct } from "./StudioApp";

const RoomPreview = dynamic(() => import("@/components/three/RoomPreview"), {
  ssr: false, loading: () => <div className="flex h-[420px] items-center justify-center"><Spinner label="Loading room" /></div>,
});
const ArLauncher = dynamic(() => import("@/components/three/ArLauncher"), { ssr: false });
const DesignViewer = dynamic(() => import("@/components/three/DesignViewer"), { ssr: false });

const EMPTY: Surface = { surface_id: null, name: "", surface_type: "desk", available_width_cm: 40, available_depth_cm: 25,
  available_height_cm: 35, clearance_cm: 1, measurement_source: "user_confirmed" };

function SurfaceForm({ onAdd }: { onAdd: (s: Surface) => void }) {
  const [f, setF] = useState<Surface>(EMPTY);
  const num = (k: keyof Surface) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: Number(e.target.value) });
  const valid = f.name.trim().length > 0 && [f.available_width_cm, f.available_depth_cm, f.available_height_cm].every((v) => v > 1 && v <= 500);
  return (
    <div className="card space-y-3 p-4">
      <h3 className="text-sm font-semibold">Add a surface you measured</h3>
      <div className="grid grid-cols-2 gap-2">
        <label className="col-span-2"><span className="label">Name</span>
          <input className="input" value={f.name} placeholder="e.g. Desk left corner" onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label><span className="label">Type</span>
          <select className="input" value={f.surface_type} onChange={(e) => setF({ ...f, surface_type: e.target.value as Surface["surface_type"] })}>
            {["desk", "shelf", "table", "drawer", "floor"].map((t) => <option key={t}>{t}</option>)}
          </select></label>
        <label><span className="label">Clearance (cm)</span><input className="input" type="number" min={0} max={20} value={f.clearance_cm} onChange={num("clearance_cm")} /></label>
        <label><span className="label">Width (cm)</span><input className="input" type="number" value={f.available_width_cm} onChange={num("available_width_cm")} /></label>
        <label><span className="label">Depth (cm)</span><input className="input" type="number" value={f.available_depth_cm} onChange={num("available_depth_cm")} /></label>
        <label><span className="label">Height free (cm)</span><input className="input" type="number" value={f.available_height_cm} onChange={num("available_height_cm")} /></label>
        <label className="flex items-end gap-2 pb-2 text-xs"><input type="checkbox" checked={f.measurement_source === "user_estimate"}
          onChange={(e) => setF({ ...f, measurement_source: e.target.checked ? "user_estimate" : "user_confirmed" })} />Rough estimate</label>
      </div>
      <button className="btn-secondary w-full" disabled={!valid} onClick={() => { onAdd(f); setF(EMPTY); }}>Add surface</button>
      <p className="text-[11px] text-muted">Measure with a tape. A normal photo cannot give reliable real-world sizes, so these numbers come from you.</p>
    </div>
  );
}

export default function PlaceStep() {
  const s = useStudio();
  const { act, busy } = useAct();
  const p = s.project!;
  const design = selectedDesign(p);
  const surfaces = p.surfaces;
  const active = surfaces.find((x) => x.surface_id === s.activeSurfaceId) ?? surfaces[0] ?? null;
  const [evaluation, setEvaluation] = useState<Eval | null>(null);
  const [ranking, setRanking] = useState<Eval[]>([]);
  const [redesign, setRedesign] = useState<Redesign | null>(null);
  const [placement, setPlacement] = useState<Placement>({ x: 0, z: 0, rot: 0 });
  const [arState, setArState] = useState<string>("checking");

  const [fitError, setFitError] = useState<string | null>(null);
  const designId = design?.design_id;
  const surfaceId = active?.surface_id;
  useEffect(() => {
    if (!designId || !surfaceId) return;
    let alive = true;
    api.evaluateFit(s.projectId!, s.token!, designId, surfaceId)
      .then((res) => {
        if (!alive) return;
        setFitError(null);
        setEvaluation(res.evaluation);
        setRanking(res.ranking);
        setPlacement({ x: 0, z: 0, rot: res.evaluation.rotation_deg });
      })
      .catch((e) => alive && setFitError(e?.message ?? "Fit check failed."));
    return () => {
      alive = false;
    };
  }, [designId, surfaceId, s.projectId, s.token]);

  const saveSurfaces = (list: Surface[]) =>
    act("Saving surfaces", async () => {
      const proj = await api.putContext(s.projectId!, s.token!, { surfaces: list });
      s.setProject(proj);
      const last = proj.surfaces.at(-1);
      if (last?.surface_id) s.setActiveSurface(last.surface_id);
    });

  const doRedesign = () =>
    design && active?.surface_id && act("Redesigning with your materials", async () => {
      const res = await api.redesign(s.projectId!, s.token!, design.design_id, active.surface_id!);
      setRedesign(res);
      s.setProject(await api.getProject(s.projectId!, s.token!));
    });

  if (!design) {
    return (
      <Section eyebrow="Step 4" title="Place it in your room">
        <div className="card p-6 text-sm text-muted">Select a design first.
          <button className="btn-secondary ml-3" onClick={() => s.setStep("design")}>Go to designs</button></div>
      </Section>
    );
  }

  return (
    <div className="space-y-6">
      <Section eyebrow="Step 4" title="Place it in your room"
        actions={<button className="btn-primary" onClick={() => s.setStep("build")}>Continue to build →</button>}>
        <p className="text-sm text-muted">
          <strong className="text-ink">{design.name}</strong> · {fmtCm(design.spec.dimensions_cm.width)} × {fmtCm(design.spec.dimensions_cm.depth)} × {fmtCm(design.spec.dimensions_cm.height)}
          {design.origin === "redesign" && <span className="chip ml-2 bg-leaf-soft text-leaf">redesigned for your space</span>}
        </p>
      </Section>

      <div className="grid gap-6 lg:grid-cols-[1fr_1.5fr]">
        <div className="space-y-4">
          <div className="card space-y-2 p-4">
            <h3 className="text-sm font-semibold">Your surfaces</h3>
            {surfaces.length === 0 && <p className="text-sm text-muted">No surfaces yet. Add one below.</p>}
            {surfaces.map((x) => {
              const r = ranking.find((e) => e.surface_id === x.surface_id);
              return (
                <div key={x.surface_id} className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-sm ${active?.surface_id === x.surface_id ? "border-leaf bg-leaf-soft" : "border-line"}`}>
                  <button className="flex-1 text-left" onClick={() => s.setActiveSurface(x.surface_id ?? null)}>
                    <div className="font-medium">{x.name}</div>
                    <div className="text-xs text-muted">{x.surface_type} · {x.available_width_cm}×{x.available_depth_cm}×{x.available_height_cm} cm{x.measurement_source === "user_estimate" ? " · estimate" : ""}</div>
                  </button>
                  {r && <span className={`chip ${r.fits ? "bg-leaf-soft text-leaf" : "bg-danger-soft text-danger"}`}>{r.fits ? `fits${r.rotation_deg ? " (90°)" : ""}` : "too big"}</span>}
                  <button className="text-xs text-muted hover:text-danger" aria-label={`Remove ${x.name}`}
                    onClick={() => saveSurfaces(surfaces.filter((y) => y.surface_id !== x.surface_id))}>✕</button>
                </div>
              );
            })}
          </div>
          <SurfaceForm onAdd={(f) => saveSurfaces([...surfaces, f])} />
        </div>

        <div className="space-y-4">
          {active && (
            <>
              <RoomPreview spec={design.spec} surface={active} placement={placement} arAvailable={arState === "supported"} />
              <div className="card grid gap-3 p-4 sm:grid-cols-3">
                <label className="text-xs"><span className="label">Move left / right</span>
                  <input type="range" className="w-full accent-leaf" min={-active.available_width_cm / 2} max={active.available_width_cm / 2} step={0.5}
                    value={placement.x} onChange={(e) => setPlacement({ ...placement, x: Number(e.target.value) })} aria-label="Move model left or right" /></label>
                <label className="text-xs"><span className="label">Move back / front</span>
                  <input type="range" className="w-full accent-leaf" min={-active.available_depth_cm / 2} max={active.available_depth_cm / 2} step={0.5}
                    value={placement.z} onChange={(e) => setPlacement({ ...placement, z: Number(e.target.value) })} aria-label="Move model back or front" /></label>
                <div className="flex items-end gap-2">
                  <button className="btn-secondary flex-1" onClick={() => setPlacement({ ...placement, rot: placement.rot === 0 ? 90 : 0 })}>Rotate 90°</button>
                  <button className="btn-ghost" onClick={() => setPlacement({ x: 0, z: 0, rot: evaluation?.rotation_deg ?? 0 })}>Reset</button>
                </div>
              </div>
            </>
          )}

          {fitError && <p role="alert" className="text-sm text-danger">{fitError}</p>}
          {evaluation && evaluation.surface_id === surfaceId && (
            <div className={`card space-y-2 p-4 ${evaluation.fits ? "border-leaf/40" : "border-danger/40"}`} data-testid="fit-result">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">{evaluation.fits ? `Fits ${evaluation.surface_name}` : `Does not fit ${evaluation.surface_name}`}</h3>
                {evaluation.fits && <span className="text-xs text-muted">best orientation: {evaluation.rotation_deg}°</span>}
              </div>
              {evaluation.violations.map((v) => (
                <p key={v.dimension} className="text-sm text-danger">
                  {v.dimension[0].toUpperCase() + v.dimension.slice(1)} needs {fmtCm(v.required_cm)} (incl. clearance) but only {fmtCm(v.available_cm)} is available: {fmtCm(v.excess_cm)} too much.
                </p>
              ))}
              {evaluation.fits && (
                <p className="text-sm text-muted">Spare: {fmtCm(evaluation.margins_cm.width)} wide, {fmtCm(evaluation.margins_cm.depth)} deep, {fmtCm(evaluation.margins_cm.height)} above.</p>
              )}
              {evaluation.warnings.map((w) => <p key={w} className="text-xs text-amber">⚠ {w}</p>)}
              {!evaluation.fits && (
                <button className="btn-primary" onClick={doRedesign} disabled={!!busy}>Redesign for this surface</button>
              )}
            </div>
          )}

          {redesign && (
            <div className="card space-y-3 p-4" data-testid="redesign-result">
              <h3 className="font-semibold">{redesign.outcome === "redesigned" ? "Adaptive redesign" : redesign.outcome === "no_feasible_design" ? "No feasible design" : "No redesign needed"}</h3>
              <p className={`text-sm ${redesign.outcome === "no_feasible_design" ? "text-danger" : "text-ink"}`}>{redesign.message}</p>
              {redesign.design && <DesignViewer spec={redesign.design.spec} height={260} />}
              <details>
                <summary className="cursor-pointer text-xs text-muted">Alternatives tried ({redesign.attempts.length})</summary>
                <ul className="mt-2 max-h-48 space-y-0.5 overflow-auto font-mono text-[11px] text-muted">
                  {redesign.attempts.map((a, i) => (
                    <li key={i}>{a.recipe_type} {JSON.stringify(a.params)} → {a.outcome}</li>
                  ))}
                </ul>
              </details>
            </div>
          )}

          <div className="card space-y-2 p-4">
            <h3 className="text-sm font-semibold">Camera AR</h3>
            <ArLauncher spec={design.spec} onState={setArState} />
          </div>
        </div>
      </div>
    </div>
  );
}
