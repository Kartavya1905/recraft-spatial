"use client";

import { Canvas } from "@react-three/fiber";
import { Grid, OrbitControls } from "@react-three/drei";
import { useMemo } from "react";
import type { DesignSpec, Recommendation, Surface } from "@/lib/schemas";
import { cmToM } from "@/lib/units";
import Label from "./Label";
import { useDesignGroup } from "./DesignViewer";

type Placed = { s: Surface; x: number; z: number; rotY: number; measured: boolean };

/**
 * Where each surface sits. AR-scanned surfaces use the positions the phone measured (relative to where the
 * scan started). Others are arranged around the viewer by the direction they were marked in the 360° view,
 * or evenly when no direction is known; that layout is schematic.
 */
export function layoutSurfaces(surfaces: Surface[]): Placed[] {
  // Unplaced walls form the back of the room; unplaced tops stand in front of them, facing the viewer.
  const spread = (k: number, n: number, span: number) => (n <= 1 ? 0 : -span / 2 + (span * k) / (n - 1));
  const free = surfaces.filter((s) => !(s.scan_position_m && s.measurement_source === "ar_scan") && s.scan_yaw_deg == null);
  const walls = free.filter((s) => s.surface_type === "wall"), tops = free.filter((s) => s.surface_type !== "wall");
  return surfaces.map((s) => {
    if (s.scan_position_m && s.measurement_source === "ar_scan") {
      const yaw = ((s.scan_yaw_deg ?? 0) * Math.PI) / 180;
      return { s, x: s.scan_position_m[0], z: s.scan_position_m[2], rotY: s.surface_type === "wall" ? yaw : yaw - Math.PI / 2, measured: true };
    }
    const wall = s.surface_type === "wall";
    const deg = s.scan_yaw_deg ?? (wall ? spread(walls.indexOf(s), walls.length, 100) : spread(tops.indexOf(s), tops.length, 110));
    const a = (deg * Math.PI) / 180;
    const r = wall ? 2.6 : 2.6 - Math.max(0.35, cmToM(s.available_depth_cm) / 2 + 0.1);
    return { s, x: Math.sin(a) * r, z: -Math.cos(a) * r, rotY: -a, measured: false };
  });
}

function DesignOn({ spec, s, rec }: { spec: DesignSpec; s: Surface; rec: Recommendation }) {
  const group = useDesignGroup(spec);
  const a = rec.anchor!;
  const h = cmToM(spec.dimensions_cm.height), d = cmToM(spec.dimensions_cm.depth);
  if (s.surface_type === "wall") {
    const y = cmToM(a.mount_height_cm ?? 145) - h / 2;
    return <primitive object={group} position={[cmToM(a.offset_x_cm), y, d / 2 + 0.01]} />;
  }
  return (
    <primitive object={group} position={[cmToM(a.offset_x_cm), cmToM(s.height_from_floor_cm ?? 0), cmToM(a.offset_z_cm)]}
      rotation={[0, a.rotation_deg === 90 ? Math.PI / 2 : 0, 0]} />
  );
}

function SurfaceNode({ p, highlight, children }: { p: Placed; highlight: boolean; children?: React.ReactNode }) {
  const s = p.s;
  const W = cmToM(s.available_width_cm), D = cmToM(s.available_depth_cm), H = cmToM(s.available_height_cm);
  const hf = cmToM(s.height_from_floor_cm ?? 0);
  const accent = highlight ? "#2f6b4f" : "#8a8f98";
  return (
    <group position={[p.x, 0, p.z]} rotation={[0, p.rotY, 0]}>
      {s.surface_type === "wall" ? (
        <>
          <mesh position={[0, Math.max(hf + H, 2.4) / 2, -0.03]}>
            <boxGeometry args={[W + 0.4, Math.max(hf + H, 2.4), 0.05]} />
            <meshStandardMaterial color="#efe9dd" />
          </mesh>
          <mesh position={[0, hf + H / 2, 0.001]}>
            <planeGeometry args={[W, H]} />
            <meshBasicMaterial color={accent} transparent opacity={highlight ? 0.22 : 0.1} />
          </mesh>
        </>
      ) : (
        <>
          <mesh position={[0, hf - 0.0125, 0]}>
            <boxGeometry args={[W, 0.025, D]} />
            <meshStandardMaterial color={s.surface_type === "floor" ? "#d9d2c3" : "#cdb48f"} />
          </mesh>
          {hf > 0.12 && (
            <mesh position={[0, (hf - 0.025) / 2, 0]}>
              <boxGeometry args={[W * 0.92, hf - 0.025, D * 0.9]} />
              <meshStandardMaterial color="#b89c74" transparent opacity={0.45} />
            </mesh>
          )}
          <mesh position={[0, hf + 0.002, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[W, D]} />
            <meshBasicMaterial color={accent} transparent opacity={highlight ? 0.3 : 0.12} />
          </mesh>
        </>
      )}
      <Label text={s.name} position={[0, (s.surface_type === "wall" ? hf + H : hf) + 0.1, 0.05]} heightM={0.11} />
      {children}
    </group>
  );
}

/** A 3D overview of the captured room; with a recommendation, the design is shown at its recommended spot. */
export default function RoomOverview({ surfaces, spec, rec, height = 340 }: {
  surfaces: Surface[]; spec?: DesignSpec; rec?: Recommendation | null; height?: number;
}) {
  const placed = useMemo(() => layoutSurfaces(surfaces), [surfaces]);
  const schematic = placed.some((p) => !p.measured);
  const focus = placed.find((p) => rec && p.s.surface_id === rec.surface_id) ?? null;
  const cx = focus ? focus.x : placed.reduce((a, p) => a + p.x, 0) / Math.max(1, placed.length);
  const cz = focus ? focus.z : placed.reduce((a, p) => a + p.z, 0) / Math.max(1, placed.length);
  const ty = focus ? cmToM((focus.s.height_from_floor_cm ?? 0) + (focus.s.surface_type === "wall" ? focus.s.available_height_cm / 2 : 10)) : 0.9;
  const dist = focus ? 1.9 : 3.6;
  return (
    <div className="relative overflow-hidden rounded-2xl border border-line bg-gradient-to-b from-[#f9f7f2] to-[#e9e3d5]" style={{ height }}>
      <div className="absolute left-3 top-3 z-10 rounded-lg bg-ink/85 px-2.5 py-1 text-xs font-medium text-white">
        {schematic ? "Room overview (layout schematic, sizes to scale)" : "Room overview from your AR scan"}
      </div>
      {rec?.anchor && (
        <div className="absolute right-3 top-3 z-10 rounded-lg bg-leaf px-2.5 py-1 text-xs font-semibold text-white">
          Best spot: {rec.surface_name}
        </div>
      )}
      <Canvas key={focus?.s.surface_id ?? "room"} camera={{ position: [cx + dist * 0.45, ty + dist * 0.55, cz + dist], fov: 45, near: 0.02, far: 60 }} aria-label="3D overview of your room">
        <ambientLight intensity={0.7} />
        <directionalLight position={[2, 4, 3]} intensity={1.2} />
        <Grid args={[10, 10]} cellSize={0.5} sectionSize={1} cellColor="#d6cfbf" sectionColor="#c2b9a4" fadeDistance={14} infiniteGrid={false} />
        <mesh position={[0, 0.005, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[0.18, 32]} />
          <meshBasicMaterial color="#5a6472" transparent opacity={0.45} />
        </mesh>
        <Label text={schematic ? "you" : "you (scan start)"} position={[0, 0.06, 0]} heightM={0.06} />
        {placed.map((p) => {
          const hi = !!rec && rec.surface_id === p.s.surface_id;
          return (
            <SurfaceNode key={p.s.surface_id ?? p.s.name} p={p} highlight={hi}>
              {hi && spec && rec?.anchor && <DesignOn spec={spec} s={p.s} rec={rec} />}
            </SurfaceNode>
          );
        })}
        <OrbitControls makeDefault enableDamping target={[cx, ty, cz]} maxPolarAngle={Math.PI / 2.05} />
      </Canvas>
    </div>
  );
}
