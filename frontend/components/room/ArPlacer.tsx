"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { DesignSpec, Recommendation } from "@/lib/schemas";
import { buildDesignGroup, disposeGroup } from "@/lib/geometry";
import { matchPlane, type MeasuredPlane } from "@/lib/roomscan";
import { arSupported, startXr, type XrHandle } from "@/lib/xrsession";

const EYE = 1.45;

/**
 * Place the design in the real room at true size (WebXR). The phone re-detects surfaces; as soon as one
 * matches the recommended spot (same kind, big enough), the model snaps onto it: wall pieces at eye level
 * against the wall, standing pieces on the top with their front towards you. Tap anywhere to move it.
 */
export default function ArPlacer({ spec, rec }: { spec: DesignSpec; rec: Recommendation }) {
  const overlay = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const xr = useRef<XrHandle | null>(null);
  const model = useRef<THREE.Group | null>(null);
  const placed = useRef<{ plane: MeasuredPlane | null; manual: boolean } | null>(null);
  const extraRot = useRef(0);
  const [supported, setSupported] = useState<boolean | null>(null);
  const [status, setStatusRaw] = useState("");
  const lastStatus = useRef("");
  const setStatus = (t: string) => {
    if (lastStatus.current !== t) {
      lastStatus.current = t;
      setStatusRaw(t);
    }
  };
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rot90 = rec.anchor?.rotation_deg === 90;
  const W = (rot90 ? spec.dimensions_cm.depth : spec.dimensions_cm.width) / 100;
  const D = (rot90 ? spec.dimensions_cm.width : spec.dimensions_cm.depth) / 100;
  const H = spec.dimensions_cm.height / 100;
  const wall = rec.surface_type === "wall";
  const kindName = wall ? "wall" : rec.surface_type === "floor" ? "floor area" : "table or shelf top";

  useEffect(() => {
    arSupported().then(setSupported);
    const el = controls.current;
    const stop = (e: Event) => e.preventDefault();
    el?.addEventListener("beforexrselect", stop);
    return () => el?.removeEventListener("beforexrselect", stop);
  }, []);

  const snapTo = (h: XrHandle, m: MeasuredPlane) => {
    const g = model.current!;
    const floorY = h.floorY();
    const yaw = (m.yawDeg * Math.PI) / 180;
    if (m.kind === "wall") {
      const lo = m.bottomY + H / 2 + 0.01, hi = m.bottomY + m.heightM - H / 2 - 0.02;
      const centre = hi >= lo ? Math.min(Math.max(EYE, lo), hi) : lo;
      g.position.set(m.centre[0] + Math.sin(yaw) * (D / 2 + 0.005), floorY + centre - H / 2, m.centre[2] + Math.cos(yaw) * (D / 2 + 0.005));
      g.rotation.set(0, yaw + extraRot.current, 0);
      setStatus(`On the ${kindName} (${m.widthM.toFixed(1)} m wide), centred ${Math.round(centre * 100)} cm above the floor. Tap to move it.`);
    } else {
      let theta = yaw - Math.PI / 2 + (rot90 ? Math.PI / 2 : 0) + extraRot.current;
      const v = h.viewer();
      if (v && Math.sin(theta) * (v[0] - m.centre[0]) + Math.cos(theta) * (v[2] - m.centre[2]) < 0) theta += Math.PI;
      const back = (rec.anchor?.offset_z_cm ?? 0) < 0 ? -Math.max(0, (m.depthM - D) / 2 - 0.02) : 0;
      g.position.set(m.centre[0] + Math.sin(theta) * back, m.centre[1], m.centre[2] + Math.cos(theta) * back);
      g.rotation.set(0, theta, 0);
      setStatus(`On a ${m.kind} top (${Math.round(m.widthM * 100)} × ${Math.round(m.depthM * 100)} cm, ${Math.round(m.bottomY * 100)} cm high). Tap to move it.`);
    }
    g.visible = true;
    placed.current = { plane: m, manual: false };
  };

  const start = async () => {
    setError(null);
    placed.current = null;
    extraRot.current = 0;
    try {
      const g = buildDesignGroup(spec);
      g.visible = false;
      model.current = g;
      xr.current = await startXr({
        overlay: overlay.current!,
        onFrame: (h) => {
          if (!g.parent) h.scene.add(g);
          if (placed.current) return;
          const m = matchPlane(h.planes(), { type: rec.surface_type, widthCm: W * 100, depthCm: D * 100 });
          if (m) snapTo(h, m);
          else setStatus(`Looking for a ${kindName} at least ${Math.round(W * 100)} cm wide... move the phone slowly.`);
        },
        onSelect: () => {
          const h = xr.current, hit = h?.hit();
          if (!h || !hit) return;
          const [x, y, z] = hit.position;
          if (hit.vertical) {
            const yaw = Math.atan2(hit.matrix[4], hit.matrix[6]);
            g.position.set(x + Math.sin(yaw) * (D / 2 + 0.005), y - H / 2, z + Math.cos(yaw) * (D / 2 + 0.005));
            g.rotation.set(0, yaw + extraRot.current, 0);
          } else {
            g.position.set(x, y, z);
            const v = h.viewer();
            if (v) g.rotation.set(0, Math.atan2(v[0] - x, v[2] - z) + extraRot.current, 0);
          }
          g.visible = true;
          placed.current = { plane: null, manual: true };
          setStatus("Moved to where you tapped. Real size: walk around it to judge the look.");
        },
        onEnd: () => {
          setRunning(false);
          disposeGroup(g);
          model.current = null;
        },
      });
      setRunning(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start AR.");
    }
  };

  const resnap = () => {
    placed.current = null;
    setStatus("Snapping to the best matching surface...");
  };
  const rotate = () => {
    extraRot.current = (extraRot.current + Math.PI / 2) % (2 * Math.PI);
    if (model.current) model.current.rotation.y += Math.PI / 2;
  };

  return (
    <div className="space-y-2">
      <style>{`.xr-place{display:none}.xr-place:xr-overlay{display:flex}`}</style>
      <button className="btn-primary w-full" onClick={start} disabled={!supported || running} data-testid="ar-place">
        Place it in my room (AR, auto-snap)
      </button>
      <p className="text-xs text-muted">
        {supported === null ? "Checking for AR..." : supported
          ? `Opens the camera, finds a ${kindName} like your recommended spot and puts the ${spec.dimensions_cm.width.toFixed(0)} cm design there at real size.`
          : "Needs Android Chrome with ARCore. On this device, use the room overview and 3D preview."}
      </p>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <div ref={overlay} className="xr-place fixed inset-0 flex-col justify-between p-4 text-white">
        <div className="rounded-2xl bg-black/55 p-3 text-sm">{status || "Starting..."}</div>
        <div ref={controls} className="flex flex-wrap justify-end gap-2">
          <button className="rounded-xl bg-black/55 px-4 py-3 text-sm" onClick={rotate}>Rotate 90°</button>
          <button className="rounded-xl bg-black/55 px-4 py-3 text-sm" onClick={resnap}>Auto-snap</button>
          <button className="rounded-xl bg-white px-4 py-3 font-semibold text-ink" onClick={() => xr.current?.end()}>Done</button>
        </div>
      </div>
    </div>
  );
}
