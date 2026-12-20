"use client";

import { Canvas } from "@react-three/fiber";
import { ContactShadows, Line, OrbitControls } from "@react-three/drei";
import Label from "./Label";
import { Component, useEffect, useMemo, useState, type ReactNode } from "react";
import type { DesignSpec } from "@/lib/schemas";
import { buildDesignGroup, disposeGroup, measureGroupCm } from "@/lib/geometry";
import { cmToM, fmtCm } from "@/lib/units";
import { webglAvailable } from "@/lib/webgl";

/** Shown instead of a blank canvas when the device cannot render WebGL. */
function NoWebGL({ spec, height }: { spec: DesignSpec; height: number }) {
  const d = spec.dimensions_cm;
  return (
    <div className="flex flex-col justify-center gap-2 rounded-2xl border border-line bg-paper p-5 text-sm" style={{ minHeight: height * 0.6 }}
      data-testid="no-webgl" role="note">
      <p className="font-semibold">3D preview is not available on this device or browser (WebGL is off or unsupported).</p>
      <p className="text-muted">The design itself is unchanged: {fmtCm(d.width)} × {fmtCm(d.depth)} × {fmtCm(d.height)} (W × D × H),
        {" "}{spec.parts.length} parts. Download the GLB to view it in another app, or try Chrome or Safari with hardware acceleration on.</p>
      <ul className="text-xs text-muted">
        {spec.parts.map((p) => <li key={p.part_id}>• {p.name}: {p.geometry_type === "cylinder"
          ? `Ø${fmtCm(p.dimensions_cm.diameter)} × ${fmtCm(p.dimensions_cm.height)}`
          : `${fmtCm(p.dimensions_cm.width)} × ${fmtCm(p.dimensions_cm.depth)} × ${fmtCm(p.dimensions_cm.height)}`}</li>)}
      </ul>
    </div>
  );
}

class CanvasBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

function DimLine({ from, to, label, labelH }: { from: [number, number, number]; to: [number, number, number]; label: string; labelH: number }) {
  const mid: [number, number, number] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2];
  return (
    <group>
      <Line points={[from, to]} color="#2f6b4f" lineWidth={1.5} />
      <Label text={label} position={mid} heightM={labelH} />
    </group>
  );
}

export function useDesignGroup(spec: DesignSpec) {
  const group = useMemo(() => buildDesignGroup(spec), [spec]);
  useEffect(() => () => disposeGroup(group), [group]);
  return group;
}

export default function DesignViewer({ spec, height = 380, showDims = true }: {
  spec: DesignSpec; height?: number; showDims?: boolean;
}) {
  const [gl] = useState(() => webglAvailable());
  if (!gl) return <NoWebGL spec={spec} height={height} />;
  return (
    <CanvasBoundary fallback={<NoWebGL spec={spec} height={height} />}>
      <Viewer spec={spec} height={height} showDims={showDims} />
    </CanvasBoundary>
  );
}

function Viewer({ spec, height, showDims }: { spec: DesignSpec; height: number; showDims: boolean }) {
  const group = useDesignGroup(spec);
  const measured = useMemo(() => measureGroupCm(group), [group]);
  const d = spec.dimensions_cm;
  const w = cmToM(d.width), dp = cmToM(d.depth), h = cmToM(d.height);
  const size = Math.max(w, dp, h);
  const off = 0.015;
  const lh = Math.max(0.016, size * 0.1);
  const matches = (["width", "depth", "height"] as const).every((k) => Math.abs(measured[k] - d[k]) < 0.1);

  return (
    <div className="relative overflow-hidden rounded-2xl border border-line bg-gradient-to-b from-white to-paper" style={{ height }}>
      {/* The camera is set only when the canvas mounts, so remount it when the size changes (re-frames tall designs). */}
      <Canvas key={size.toFixed(3)} shadows fallback={<NoWebGL spec={spec} height={height} />} camera={{ position: [size * 1.6, size * 1.3, size * 1.9], fov: 40, near: 0.005, far: 50 }}
        aria-label={`3D model of ${spec.recipe_type}`}>
        <ambientLight intensity={0.6} />
        <directionalLight position={[1, 2, 1.5]} intensity={1.4} castShadow shadow-mapSize={[1024, 1024]} />
        <directionalLight position={[-1.5, 1, -1]} intensity={0.4} />
        <primitive object={group} />
        <ContactShadows position={[0, 0, 0]} opacity={0.35} scale={size * 4} blur={2.2} far={size * 2} />
        <gridHelper args={[Math.max(0.5, size * 3), 20, "#d8d3c6", "#ebe7dc"]} position={[0, -0.0005, 0]} />
        {showDims && (
          <>
            <DimLine from={[-w / 2, 0, dp / 2 + off]} to={[w / 2, 0, dp / 2 + off]} label={`W ${fmtCm(d.width)}`} labelH={lh} />
            <DimLine from={[w / 2 + off, 0, -dp / 2]} to={[w / 2 + off, 0, dp / 2]} label={`D ${fmtCm(d.depth)}`} labelH={lh} />
            <DimLine from={[-w / 2 - off, 0, dp / 2]} to={[-w / 2 - off, h, dp / 2]} label={`H ${fmtCm(d.height)}`} labelH={lh} />
          </>
        )}
        <OrbitControls makeDefault enableDamping target={[0, h / 2, 0]} minDistance={size * 0.6} maxDistance={size * 6} />
      </Canvas>
      <div className="pointer-events-none absolute bottom-2 left-2 rounded-lg bg-white/90 px-2 py-1 text-[11px] text-muted shadow-sm">
        Drag to rotate · pinch or scroll to zoom · geometry {matches ? "matches" : "DOES NOT match"} spec ({fmtCm(measured.width)} ×{" "}
        {fmtCm(measured.depth)} × {fmtCm(measured.height)})
      </div>
    </div>
  );
}
