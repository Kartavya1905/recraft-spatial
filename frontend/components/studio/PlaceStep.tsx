"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { Placement as Eval, Recommendation, Redesign, Surface } from "@/lib/schemas";
import { selectedDesign, useStudio } from "@/lib/store";
import { fmtCm } from "@/lib/units";
import { Section, Spinner } from "@/components/ui";
import type { Placement } from "@/components/three/RoomPreview";
import { placementRange } from "@/lib/placement";
import { useAct } from "./StudioApp";

const RoomPreview = dynamic(() => import("@/components/three/RoomPreview"), {
  ssr: false, loading: () => <div className="flex h-[420px] items-center justify-center"><Spinner label="Loading room" /></div>,
});
const RoomOverview = dynamic(() => import("@/components/three/RoomOverview"), { ssr: false });
const ArLauncher = dynamic(() => import("@/components/three/ArLauncher"), { ssr: false });
const ArPlacer = dynamic(() => import("@/components/room/ArPlacer"), { ssr: false });
const DesignViewer = dynamic(() => import("@/components/three/DesignViewer"), { ssr: false });

function initialPlacement(s: Surface, rec: Recommendation | undefined, rot: 0 | 90): Placement {
  const a = rec?.fits ? rec.anchor : null;
  if (s.surface_type === "wall") {
    return { x: a?.offset_x_cm ?? 0, z: 0, rot: 0, y: a?.mount_height_cm ?? (s.height_from_floor_cm ?? 0) + s.available_height_cm / 2 };
  }
  return { x: a?.offset_x_cm ?? 0, z: a?.offset_z_cm ?? 0, rot: a ? a.rotation_deg : rot };
}

export default function PlaceStep() {
  const s = useStudio();
  const { act, busy } = useAct();
  const p = s.project!;
  const design = selectedDesign(p);
  const surfaces = p.surfaces;
  const [recs, setRecs] = useState<Recommendation[]>([]);
  const best = recs[0]?.fits ? recs[0] : null;
  const active = surfaces.find((x) => x.surface_id === s.activeSurfaceId) ?? surfaces[0] ?? null;
  const activeRec = recs.find((r) => r.surface_id === active?.surface_id);
  const [evaluation, setEvaluation] = useState<Eval | null>(null);
  const [redesign, setRedesign] = useState<Redesign | null>(null);
  const [moved, setMoved] = useState<{ key: string; p: Placement } | null>(null);
  const [arState, setArState] = useState<string>("checking");
  const [fitError, setFitError] = useState<string | null>(null);
  const designId = design?.design_id;
  const surfaceId = active?.surface_id;
  const { setActiveSurface, projectId, token } = s;
  // A redesign was made for the spot the user picked: stay there instead of jumping to the best spot.
  const autoJump = design?.origin !== "redesign";

  // Where does this design look and work best? Jump to that spot when the design changes.
  useEffect(() => {
    if (!designId || surfaces.length === 0) return;
    let alive = true;
    api.recommendPlacement(projectId!, token!, designId).then((r) => {
      if (!alive) return;
      setRecs(r);
      if (autoJump && r[0]?.fits && r[0].surface_id) setActiveSurface(r[0].surface_id);
    }).catch(() => alive && setRecs([]));
    return () => {
      alive = false;
    };
  }, [designId, surfaces, projectId, token, setActiveSurface, autoJump]);

  useEffect(() => {
    if (!designId || !surfaceId) return;
    let alive = true;
    api.evaluateFit(projectId!, token!, designId, surfaceId)
      .then((res) => {
        if (!alive) return;
        setFitError(null);
        setEvaluation(res.evaluation);
      })
      .catch((e) => alive && setFitError(e?.message ?? "Fit check failed."));
    return () => {
      alive = false;
    };
  }, [designId, surfaceId, projectId, token]);

  // The recommended placement for the active spot, unless the user has moved the model there.
  const placementKey = `${designId}:${surfaceId}`;
  const base = active ? initialPlacement(active, activeRec, (evaluation?.rotation_deg ?? 0) as 0 | 90) : { x: 0, z: 0, rot: 0 as const };
  const placement = moved?.key === placementKey ? moved.p : base;
  const setPlacement = (np: Placement) => setMoved({ key: placementKey, p: np });

  const doRedesign = () =>
    design && active?.surface_id && act("Redesigning with your materials", async () => {
      const res = await api.redesign(s.projectId!, s.token!, design.design_id, active.surface_id!);
      setRedesign(res);
      s.setProject(await api.getProject(s.projectId!, s.token!));
    });

  if (!design) {
    return (
      <Section eyebrow="Step 5" title="Place it in your room">
        <div className="card p-6 text-sm text-muted">Select a design first.
          <button className="btn-secondary ml-3" onClick={() => s.setStep("design")}>Go to designs</button></div>
      </Section>
    );
  }

  const wall = active?.surface_type === "wall";
  const mismatch = activeRec && !activeRec.compatible;
  const others = recs.filter((r) => r.fits && r !== best);
  const range = active ? placementRange(design.spec, active, placement.rot) : null;

  return (
    <div className="space-y-6">
      <Section eyebrow="Step 5" title="Place it in your room"
        actions={<button className="btn-primary" onClick={() => s.setStep("build")}>Continue to build →</button>}>
        <p className="text-sm text-muted">
          <strong className="text-ink">{design.name}</strong> · {fmtCm(design.spec.dimensions_cm.width)} × {fmtCm(design.spec.dimensions_cm.depth)} × {fmtCm(design.spec.dimensions_cm.height)}
          {" "}· {design.mount === "wall" ? "hangs on a wall" : "stands on a surface"}
          {design.origin === "redesign" && <span className="chip ml-2 bg-leaf-soft text-leaf">redesigned for your space</span>}
        </p>
      </Section>

      {surfaces.length === 0 ? (
        <div className="card p-6 text-sm text-muted">No room captured yet.
          <button className="btn-primary ml-3" onClick={() => s.setStep("room")}>Capture your room</button></div>
      ) : (
        <>
          {best ? (
            <div className="card grid gap-4 border-leaf/40 p-5 lg:grid-cols-[1fr_1.3fr]" data-testid="best-spot">
              <div className="space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wide text-leaf">Recommended spot · {best.score.toFixed(0)}/100</div>
                <h3 className="text-lg font-semibold">{best.surface_name}</h3>
                <ul className="space-y-1 text-sm">
                  {best.reasons.map((r) => <li key={r}>✓ {r}</li>)}
                </ul>
                {best.cautions.map((c) => <p key={c} className="text-xs text-amber">⚠ {c}</p>)}
                {others.length > 0 && (
                  <p className="text-xs text-muted">Also fits: {others.map((r) => `${r.surface_name} (${r.score.toFixed(0)})`).join(", ")}</p>
                )}
              </div>
              <RoomOverview surfaces={surfaces} spec={design.spec} rec={best} height={300} />
            </div>
          ) : recs.length > 0 && (
            <div className="card space-y-2 border-amber/40 p-5">
              <h3 className="font-semibold">No captured spot fits this design as it is</h3>
              {recs.slice(0, 4).map((r) => <p key={r.surface_id} className="text-sm text-muted">{r.surface_name}: {r.reasons[0]}</p>)}
              <p className="text-sm">Pick a surface below and use <strong>Redesign</strong>, or capture another spot.</p>
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-[1fr_1.5fr]">
            <div className="space-y-4">
              <div className="card space-y-2 p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Spots in your room</h3>
                  <button className="btn-ghost px-2 py-1 text-xs" onClick={() => s.setStep("room")}>Add / rescan</button>
                </div>
                {surfaces.map((x) => {
                  const r = recs.find((e) => e.surface_id === x.surface_id);
                  return (
                    <button key={x.surface_id} onClick={() => s.setActiveSurface(x.surface_id ?? null)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-sm ${active?.surface_id === x.surface_id ? "border-leaf bg-leaf-soft" : "border-line"}`}>
                      <span>
                        <span className="block font-medium">{x.name}{best?.surface_id === x.surface_id ? " ★" : ""}</span>
                        <span className="text-xs text-muted">{x.surface_type} · {x.available_width_cm}×{x.surface_type === "wall" ? x.available_height_cm : x.available_depth_cm} cm
                          {x.measurement_source === "ar_scan" ? " · AR measured" : x.measurement_source === "user_estimate" ? " · estimate" : ""}</span>
                      </span>
                      {r && <span className={`chip ${!r.compatible ? "bg-paper text-muted" : r.fits ? "bg-leaf-soft text-leaf" : "bg-danger-soft text-danger"}`}>
                        {!r.compatible ? "not suitable" : r.fits ? `${r.score.toFixed(0)}` : "too big"}</span>}
                    </button>
                  );
                })}
              </div>

              <div className="card space-y-3 p-4">
                <h3 className="text-sm font-semibold">See it in your real room</h3>
                <ArPlacer key={design.design_id} design={design} rec={best} saved={(best && surfaces.find((x) => x.surface_id === best.surface_id)) || active} />
                <details>
                  <summary className="cursor-pointer text-xs text-muted">Quick AR viewer (model-viewer: place by hand, no fit check)</summary>
                  <div className="mt-2"><ArLauncher spec={design.spec} mount={design.mount === "wall" ? "wall" : "surface"} onState={setArState} /></div>
                </details>
              </div>
            </div>

            <div className="space-y-4">
              {active && !mismatch && (
                <>
                  <RoomPreview spec={design.spec} surface={active} placement={placement} arAvailable={arState === "supported"} />
                  <div className="card grid gap-3 p-4 sm:grid-cols-3">
                    <label className="text-xs"><span className="label">Move left / right</span>
                      <input type="range" className="w-full accent-leaf" min={range!.x[0]} max={range!.x[1]} step={0.5}
                        value={placement.x} onChange={(e) => setPlacement({ ...placement, x: Number(e.target.value) })} aria-label="Move model left or right" /></label>
                    {wall ? (
                      <label className="text-xs"><span className="label">Height of centre: {Math.round(placement.y ?? 0)} cm</span>
                        <input type="range" className="w-full accent-leaf" min={range!.y[0]} max={range!.y[1]} step={0.5}
                          value={placement.y ?? 0} onChange={(e) => setPlacement({ ...placement, y: Number(e.target.value) })} aria-label="Move model up or down" /></label>
                    ) : (
                      <label className="text-xs"><span className="label">Move back / front</span>
                        <input type="range" className="w-full accent-leaf" min={range!.z[0]} max={range!.z[1]} step={0.5}
                          value={placement.z} onChange={(e) => setPlacement({ ...placement, z: Number(e.target.value) })} aria-label="Move model back or front" /></label>
                    )}
                    <div className="flex items-end gap-2">
                      {!wall && <button className="btn-secondary flex-1" onClick={() => {
                        const rot = placement.rot === 0 ? 90 : 0;
                        const r = placementRange(design.spec, active, rot);
                        const clamp = (v: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, v));
                        setPlacement({ ...placement, rot, x: clamp(placement.x, r.x), z: clamp(placement.z, r.z) });
                      }}>Rotate 90°</button>}
                      <button className="btn-ghost" onClick={() => setMoved(null)}>{activeRec?.fits ? "Back to best spot" : "Reset"}</button>
                    </div>
                  </div>
                </>
              )}
              {mismatch && <div className="card p-5 text-sm text-muted">{activeRec!.reasons[0]} Choose another spot.</div>}

              {fitError && <p role="alert" className="text-sm text-danger">{fitError}</p>}
              {evaluation && evaluation.surface_id === surfaceId && !mismatch && (
                <div className={`card space-y-2 p-4 ${evaluation.fits ? "border-leaf/40" : "border-danger/40"}`} data-testid="fit-result">
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold">{evaluation.fits ? `Fits ${evaluation.surface_name}` : `Does not fit ${evaluation.surface_name}`}
                      {evaluation.provisional && <span className="chip ml-2 bg-amber-soft text-amber" title={`Not measured: ${evaluation.unverified.join(", ")}`}>provisional</span>}</h3>
                    {evaluation.fits && !wall && <span className="text-xs text-muted">best orientation: {evaluation.rotation_deg}°</span>}
                  </div>
                  {evaluation.violations.map((v) => (
                    <p key={v.dimension} className="text-sm text-danger">
                      {v.dimension[0].toUpperCase() + v.dimension.slice(1)} needs {fmtCm(v.required_cm)} (incl. clearance) but only {fmtCm(v.available_cm)} is available: {fmtCm(v.excess_cm)} too much.
                    </p>
                  ))}
                  {evaluation.fits && (
                    <p className="text-sm text-muted">Spare: {fmtCm(evaluation.margins_cm.width)} wide, {fmtCm(evaluation.margins_cm.depth)} {wall ? "of stick-out" : "deep"}, {fmtCm(evaluation.margins_cm.height)} {wall ? "of height to spare" : "above"}.</p>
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
            </div>
          </div>
        </>
      )}
    </div>
  );
}
