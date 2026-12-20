"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { api } from "@/lib/api";
import type { Candidate, Placement as Eval, Recommendation, Surface } from "@/lib/schemas";
import { useStudio } from "@/lib/store";
import { buildDesignGroup, disposeGroup } from "@/lib/geometry";
import { dimsM, liveFit, placementVolume, poseMatrix, poseOnHorizontal, poseOnWall, rankSurfaces, WALL_GAP_M, type LiveFit, type Pose } from "@/lib/arplace";
import type { Vec3 } from "@/lib/freespace";
import { CATEGORY_LABEL, sceneToSurface } from "@/lib/spatialscene";
import { probeAr, summarizeSession, type FeatureName, type FeatureReport, type PreSession } from "@/lib/xrcaps";
import { startXr, type XrHandle } from "@/lib/xrsession";
import XrStatus from "./XrStatus";

type Phase = "search" | "preview" | "placed";
type Current = { pose: Pose; planeId: string | null; anchorId: string | null; anchorTracked: boolean };
type Live = { phase: Phase; guide: string; fit: LiveFit | null; free: string | null; freeVerdict: string | null; tracking: string; anchored: boolean | null; suggestion: string | null };

const TYPES: Surface["surface_type"][] = ["table", "desk", "shelf", "floor"];

/** Transparent while previewing, solid once placed. */
function setGhost(g: THREE.Object3D, ghost: boolean) {
  g.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | undefined;
    if (!m || o.name === "contact-shadow") return;
    m.transparent = ghost;
    m.opacity = ghost ? 0.55 : 1;
  });
}

/** Model at true size plus a faint contact shadow under standing pieces. */
function buildModel(design: Candidate) {
  const g = buildDesignGroup(design.spec);
  if (design.mount !== "wall") {
    const { w, d } = dimsM(design.spec);
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.08, d * 1.08).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.18, depthWrite: false }));
    shadow.name = "contact-shadow";
    shadow.position.y = 0.001;
    g.add(shadow);
  }
  g.matrixAutoUpdate = false;
  g.visible = false;
  return g;
}

const yawOf = (m: ArrayLike<number>) => Math.atan2(m[8], m[10]);
const posOf = (m: ArrayLike<number>): Vec3 => [m[12], m[13], m[14]];

/**
 * Live AR placement in one WebXR session: detect surfaces, preview the design at true size on the reticle,
 * tap to place (anchored to the real plane where the device supports anchors), rotate / reposition, then check
 * the fit against the surface measured in this same session and, if it does not fit, redesign with the
 * existing compiler and swap the new model in place. Coordinates never cross sessions.
 */
export default function ArPlacer({ design, rec, saved }: { design: Candidate; rec: Recommendation | null; saved: Surface | null }) {
  const st = useStudio();
  const overlay = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const xr = useRef<XrHandle | null>(null);
  const model = useRef<THREE.Group | null>(null);
  const cur = useRef<Current | null>(null);
  const phase = useRef<Phase>("search");
  const extraYaw = useRef(0);
  const active = useRef<Candidate>(design);
  const changed = useRef(false);
  const [pre, setPre] = useState<PreSession | null>(null);
  const [running, setRunning] = useState(false);
  const [live, setLive] = useState<Live | null>(null);
  const [report, setReport] = useState<Record<FeatureName, FeatureReport> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [verdict, setVerdict] = useState<{ ev: Eval; constraint: Surface; basis: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [chooseType, setChooseType] = useState(false);
  const [busy, setBusy] = useState(false);
  const [shownDesign, setShownDesign] = useState<Candidate>(design);

  const mount = design.mount === "wall" ? "wall" : "surface";
  const want = rec?.surface_type as Surface["surface_type"] | undefined;

  useEffect(() => {
    probeAr().then(setPre);
    const el = controls.current;
    const stop = (e: Event) => e.preventDefault();
    el?.addEventListener("beforexrselect", stop);
    return () => {
      el?.removeEventListener("beforexrselect", stop);
      xr.current?.end(); // leaving the page ends the camera session
    };
  }, []);

  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => {
      const h = xr.current;
      if (h) setReport(summarizeSession(h.facts()));
    }, 500);
    return () => window.clearInterval(t);
  }, [running]);

  const swapModel = (h: XrHandle, d: Candidate) => {
    if (model.current) {
      h.scene.remove(model.current);
      disposeGroup(model.current);
    }
    const g = buildModel(d);
    h.scene.add(g);
    model.current = g;
    active.current = d;
    setShownDesign(d);
    return g;
  };

  const anchorHere = async (h: XrHandle, c: Current) => {
    if (c.anchorId) h.deleteAnchor(c.anchorId);
    c.anchorId = await h.anchorAt(c.pose.matrix, c.planeId);
    c.anchorTracked = !!c.anchorId;
  };

  const onFrame = (h: XrHandle) => {
    const g = model.current;
    if (!g) return;
    const d = active.current;
    let c = cur.current;
    const guideFor = mount === "wall" ? "Point at a bare wall" : "Point at a table, desk or shelf top";
    let guide = "";
    if (phase.current !== "placed") {
      const hit = h.hit();
      if (hit && hit.vertical === (mount === "wall")) {
        const pose = mount === "wall" ? poseOnWall(hit.position, hit.matrix, d.spec) : poseOnHorizontal(hit.position, h.viewer(), extraYaw.current);
        c = { pose, planeId: hit.planeId, anchorId: null, anchorTracked: false };
        cur.current = c;
        phase.current = "preview";
        g.matrix.fromArray(pose.matrix);
        g.matrixWorldNeedsUpdate = true;
        setGhost(g, true);
        g.visible = true;
        guide = "Tap to place it here";
      } else {
        cur.current = c = null;
        phase.current = "search";
        g.visible = false;
        guide = hit ? `${guideFor} (that surface faces the wrong way)` : `${guideFor}. Move the phone slowly.`;
      }
    } else if (c) {
      if (c.anchorId) {
        const ap = h.anchorPose(c.anchorId);
        if (ap) {
          c.anchorTracked = ap.tracked;
          c.pose = { position: posOf(ap.matrix), yaw: yawOf(ap.matrix), matrix: ap.matrix };
        }
      }
      g.matrix.fromArray(c.pose.matrix);
      g.matrixWorldNeedsUpdate = true;
      guide = c.anchorId && !c.anchorTracked ? "Tracking lost: hold still and look at the spot" : "Walk around it. Rotate, reposition or check the fit.";
    }

    // Suggested surface (only when the device measures planes), highlighted while searching.
    const ranked = rankSurfaces(h.surfaces(), mount, d.spec, want);
    h.highlight(phase.current === "placed" ? (c?.planeId ?? null) : (ranked[0]?.id ?? null));

    let fit: LiveFit | null = null;
    if (c) {
      const vol = placementVolume(mount, c.pose, d.spec);
      h.setDepthProbe(vol);
      fit = liveFit(vol, c.planeId ? h.plane(c.planeId) : null);
    } else h.setDepthProbe(null);
    const fs = h.freeSpace();
    const f = h.facts();
    liveRef.current = {
      phase: phase.current, guide, fit, tracking: h.viewerTracking(),
      free: fs && c ? fs.note : f.depthUsage === "cpu-optimized" ? null : f.depthUsage === "gpu-optimized" ? "Depth is used to hide the model behind real objects (no obstacle check on this device)." : "No depth sensing: confirm the space around it yourself.",
      freeVerdict: fs && c ? fs.verdict : null,
      anchored: phase.current === "placed" ? !!c?.anchorId : null,
      suggestion: ranked[0] && phase.current !== "placed"
        ? `Suggested: ${CATEGORY_LABEL[ranked[0].category]} ${Math.round(ranked[0].widthM * 100)}×${Math.round((mount === "wall" ? ranked[0].heightM : ranked[0].depthM) * 100)} cm (highlighted)` : null,
    };
  };
  const liveRef = useRef<Live | null>(null);
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => liveRef.current && setLive({ ...liveRef.current }), 250);
    return () => window.clearInterval(t);
  }, [running]);

  const place = async () => {
    const h = xr.current, c = cur.current, g = model.current;
    if (!h || !c || !g || phase.current !== "preview") return;
    phase.current = "placed";
    setGhost(g, false);
    h.setReticleVisible(false);
    await anchorHere(h, c);
  };

  const start = async () => {
    setError(null);
    setVerdict(null);
    setNote(null);
    cur.current = null;
    phase.current = "search";
    extraYaw.current = 0;
    changed.current = false;
    try {
      xr.current = await startXr({
        overlay: overlay.current!,
        depth: true,
        showPlanes: true,
        onFrame,
        onSelect: () => void place(),
        onEnd: () => {
          setRunning(false);
          if (model.current) disposeGroup(model.current);
          model.current = null;
          const h = xr.current;
          if (h) setReport(summarizeSession(h.facts()));
          if (changed.current && st.projectId && st.token) {
            api.getProject(st.projectId, st.token).then(st.setProject).catch(() => undefined);
          }
        },
      });
      swapModel(xr.current, design);
      setRunning(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start AR.");
    }
  };

  const reposition = () => {
    const h = xr.current, c = cur.current;
    if (h && c?.anchorId) h.deleteAnchor(c.anchorId);
    cur.current = null;
    phase.current = "search";
    setVerdict(null);
    setChooseType(false);
    h?.setReticleVisible(true);
  };

  const rotate = async () => {
    extraYaw.current += Math.PI / 2;
    const h = xr.current, c = cur.current;
    if (!h || !c || phase.current !== "placed") return;
    const yaw = c.pose.yaw + Math.PI / 2;
    c.pose = { position: c.pose.position, yaw, matrix: poseMatrix(c.pose.position, yaw) };
    setVerdict(null);
    await anchorHere(h, c);
  };

  const reset = () => {
    extraYaw.current = 0;
    reposition();
  };

  /** The surface under the model, as measured in this session (or the user's own measurement for this spot). */
  const constraintFor = (type?: Surface["surface_type"]): { constraint: Surface; basis: string } | null => {
    const h = xr.current, c = cur.current;
    const pl = h && c?.planeId ? h.plane(c.planeId) : null;
    if (pl) {
      const s = sceneToSurface(pl.surface, `${CATEGORY_LABEL[pl.surface.category]} (live AR)`, type);
      if (!s) return null;
      return { constraint: s, basis: "the surface measured in this AR session" };
    }
    if (saved) return { constraint: { ...saved, surface_id: null }, basis: `your measured "${saved.name}" (no outline from the device here)` };
    return null;
  };

  const check = async (type?: Surface["surface_type"]) => {
    const got = constraintFor(type);
    if (!got) {
      if (cur.current?.planeId) setChooseType(true);
      else setNote("This device gave no outline for that spot and it is not measured yet. Add it in the Room step, then check again.");
      return;
    }
    setChooseType(false);
    setBusy(true);
    try {
      const res = await api.evaluateFitConstraint(st.projectId!, st.token!, active.current.design_id, got.constraint);
      setVerdict({ ev: res.evaluation, ...got });
      setNote(null);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Fit check failed.");
    } finally {
      setBusy(false);
    }
  };

  const redesignHere = async () => {
    const h = xr.current, c = cur.current;
    if (!verdict || !h || !c) return;
    setBusy(true);
    try {
      const r = await api.redesignConstraint(st.projectId!, st.token!, active.current.design_id, verdict.constraint);
      if (r.outcome === "redesigned" && r.design) {
        const old = active.current;
        changed.current = true;
        // Keep the same spot: standing pieces keep their base point; wall pieces keep their wall centre point.
        let pose = c.pose;
        if (mount === "wall") {
          const o = dimsM(old.spec), n = dimsM(r.design.spec);
          const centre: Vec3 = [c.pose.position[0] - Math.sin(c.pose.yaw) * (o.d / 2 + WALL_GAP_M), c.pose.position[1] + o.h / 2,
            c.pose.position[2] - Math.cos(c.pose.yaw) * (o.d / 2 + WALL_GAP_M)];
          const p: Vec3 = [centre[0] + Math.sin(c.pose.yaw) * (n.d / 2 + WALL_GAP_M), centre[1] - n.h / 2, centre[2] + Math.cos(c.pose.yaw) * (n.d / 2 + WALL_GAP_M)];
          pose = { position: p, yaw: c.pose.yaw, matrix: poseMatrix(p, c.pose.yaw) };
        }
        swapModel(h, r.design);
        c.pose = pose;
        await anchorHere(h, c);
        const res = await api.evaluateFitConstraint(st.projectId!, st.token!, r.design.design_id, verdict.constraint);
        setVerdict({ ...verdict, ev: res.evaluation });
        setNote(`Redesigned: ${r.design.name} (${r.design.spec.dimensions_cm.width.toFixed(0)} × ${r.design.spec.dimensions_cm.depth.toFixed(0)} × ${r.design.spec.dimensions_cm.height.toFixed(0)} cm). ${r.message}`);
      } else {
        setNote(r.message);
      }
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Redesign failed.");
    } finally {
      setBusy(false);
    }
  };

  const saveSurface = async () => {
    if (!verdict || !st.project) return;
    setBusy(true);
    try {
      st.setProject(await api.putContext(st.projectId!, st.token!, { surfaces: [...st.project.surfaces, verdict.constraint].slice(0, 16) }));
      changed.current = true;
      setNote("Saved to your room. It is now one of your measured spots.");
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Could not save the surface.");
    } finally {
      setBusy(false);
    }
  };

  const ev = verdict?.ev;
  const dims = shownDesign.spec.dimensions_cm;
  const btn = "rounded-xl bg-black/55 px-3 py-2.5 text-sm disabled:opacity-40";

  return (
    <div className="space-y-2">
      <style>{`.xr-place{display:none}.xr-place:xr-overlay{display:flex}`}</style>
      <button className="btn-primary w-full" onClick={start} disabled={!pre?.immersiveAr || running} data-testid="ar-place">
        Place it in my room (live AR)
      </button>
      <p className="text-xs text-muted" data-testid="ar-place-status">
        {pre === null ? "Checking for AR..." : pre.immersiveAr
          ? `Opens the camera. Point at a ${mount === "wall" ? "wall" : "table or shelf top"}, tap to place the ${dims.width.toFixed(0)} cm design at real size, then check the fit.`
          : `${pre.reason} Level C: use the room overview and 3D preview with your measurements.`}
      </p>
      {!running && report && <div className="rounded-xl border border-line p-2"><XrStatus report={report} /></div>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {!running && note && <p className="text-xs text-ink">{note}</p>}

      <div ref={overlay} className="xr-place fixed inset-0 flex-col justify-between p-3 text-white">
        <div className="space-y-1.5">
          <div className="w-fit max-w-full rounded-2xl bg-black/50 px-3 py-2 text-sm">
            <div className="font-semibold">{live?.guide ?? "Starting the camera..."}</div>
            {live?.suggestion && <div className="text-xs text-white/80">{live.suggestion}</div>}
          </div>
          {live && live.phase !== "search" && (
            <div className="flex flex-wrap gap-1.5 text-xs">
              <span className="rounded-full bg-black/50 px-2 py-1">{dims.width.toFixed(0)} × {dims.depth.toFixed(0)} × {dims.height.toFixed(0)} cm · true size</span>
              {live.fit && <span className={`rounded-full px-2 py-1 ${live.fit.status === "fits" ? "bg-emerald-700/80" : live.fit.status === "outside" ? "bg-red-700/80" : "bg-black/50"}`}>{live.fit.text}</span>}
              {live.free && <span className={`rounded-full px-2 py-1 ${live.freeVerdict === "obstacle" ? "bg-red-700/80" : "bg-black/50"}`}>{live.free}</span>}
              {live.anchored !== null && <span className="rounded-full bg-black/50 px-2 py-1">{live.anchored ? "Anchored to the surface" : "No anchors on this device: held by session tracking"}</span>}
            </div>
          )}
        </div>

        <div ref={controls} className="space-y-2">
          {chooseType && (
            <div className="rounded-2xl bg-black/65 p-3 text-sm">
              <div className="mb-2">What is this surface? (the scan could not tell)</div>
              <div className="flex flex-wrap gap-2">{TYPES.map((t) => <button key={t} className={btn} onClick={() => void check(t)}>{t}</button>)}</div>
            </div>
          )}
          {ev && (
            <div className="rounded-2xl bg-black/65 p-3 text-sm" data-testid="ar-verdict">
              <div className="font-semibold">{ev.fits ? (ev.provisional ? "Fits (provisional)" : "Fits") : "Does not fit"} · checked against {verdict!.basis}</div>
              {ev.violations.map((v) => <div key={v.dimension} className="text-red-200">{v.dimension}: needs {v.required_cm} cm, {v.available_cm} cm available</div>)}
              {ev.provisional && <div className="text-amber-200">Not measured: {ev.unverified.join(", ") || "sizes are estimates"}. Measure to be sure.</div>}
              <div className="mt-2 flex flex-wrap gap-2">
                {!ev.fits && <button className="rounded-xl bg-white px-3 py-2 font-semibold text-ink disabled:opacity-50" disabled={busy} onClick={() => void redesignHere()}>Redesign to fit</button>}
                {verdict!.constraint.measurement_source === "ar_scan" && <button className={btn} disabled={busy} onClick={() => void saveSurface()}>Save this surface</button>}
              </div>
            </div>
          )}
          {note && running && <div className="rounded-2xl bg-black/65 p-3 text-xs">{note}</div>}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <details className="mr-auto rounded-xl bg-black/50 p-2 text-xs">
              <summary>Device</summary>
              <XrStatus report={report} dark compact />
            </details>
            {live?.phase === "placed" ? (
              <>
                {mount !== "wall" && <button className={btn} onClick={() => void rotate()}>Rotate 90°</button>}
                <button className={btn} onClick={reposition}>Move</button>
                <button className={btn} onClick={reset}>Reset</button>
                <button className="rounded-xl bg-white px-3 py-2.5 text-sm font-semibold text-ink disabled:opacity-50" disabled={busy} onClick={() => void check()}>Check fit</button>
              </>
            ) : (
              <button className={btn} disabled={live?.phase !== "preview"} onClick={() => void place()}>Place</button>
            )}
            <button className="rounded-xl bg-white/90 px-3 py-2.5 text-sm font-semibold text-ink" onClick={() => xr.current?.end()}>Done</button>
          </div>
        </div>
      </div>
    </div>
  );
}
