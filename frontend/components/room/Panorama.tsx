"use client";

import { Canvas, useLoader, type ThreeEvent } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { Suspense, useMemo } from "react";
import * as THREE from "three";
import type { Frame } from "./Camera360";

const R = 3; // metres from the viewer (visual only: a camera photo has no depth)

function FramePanel({ f, onPick }: { f: Frame; onPick: (yaw: number, heightFrac: number) => void }) {
  const loaded = useLoader(THREE.TextureLoader, f.url);
  const tex = useMemo(() => {
    const t = loaded.clone();
    t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  }, [loaded]);
  const img = tex.image as { width: number; height: number };
  const w = 2 * R * Math.tan(Math.PI / 12) * 1.04; // one 30° slice
  const h = w * (img.height / img.width);
  const a = (f.yawDeg * Math.PI) / 180;
  return (
    <mesh position={[Math.sin(a) * R, 0, -Math.cos(a) * R]} rotation={[0, -a, 0]}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        const local = e.object.worldToLocal(e.point.clone());
        const yaw = f.yawDeg + (Math.atan2(local.x, R) * 180) / Math.PI;
        onPick(((yaw % 360) + 360) % 360, 0.5 - local.y / h);
      }}>
      <planeGeometry args={[w, h]} />
      <meshBasicMaterial map={tex} side={THREE.DoubleSide} toneMapped={false} />
    </mesh>
  );
}

function Marker({ yaw, label, active }: { yaw: number; label: string; active: boolean }) {
  const a = (yaw * Math.PI) / 180;
  return (
    <mesh position={[Math.sin(a) * (R - 0.1), -0.1, -Math.cos(a) * (R - 0.1)]} name={label}>
      <sphereGeometry args={[active ? 0.09 : 0.065, 16, 16]} />
      <meshBasicMaterial color={active ? "#5fbf8a" : "#ffffff"} />
    </mesh>
  );
}

/** The captured frames arranged around the viewer. Drag to look around; click where a surface is to mark it. */
export default function Panorama({ frames, marks, activeYaw, onPick }: {
  frames: Frame[]; marks: { yaw: number; label: string }[]; activeYaw: number | null;
  onPick: (yaw: number) => void;
}) {
  return (
    <div className="relative h-[360px] overflow-hidden rounded-2xl border border-line bg-ink">
      <div className="absolute left-3 top-3 z-10 rounded-lg bg-black/60 px-2.5 py-1 text-xs text-white">
        Your room, 360° (photos, not to scale) · drag to look around · click a surface to mark it
      </div>
      <Canvas camera={{ position: [0, 0, 0.01], fov: 70 }} aria-label="360 degree room capture">
        <Suspense fallback={null}>
          {frames.map((f) => <FramePanel key={f.yawDeg} f={f} onPick={(y) => onPick(y)} />)}
        </Suspense>
        {marks.map((m) => <Marker key={m.label} yaw={m.yaw} label={m.label} active={activeYaw === m.yaw} />)}
        <OrbitControls enableZoom={false} enablePan={false} rotateSpeed={-0.4} target={[0, 0, 0]} />
      </Canvas>
    </div>
  );
}
