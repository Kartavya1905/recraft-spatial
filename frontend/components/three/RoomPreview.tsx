"use client";

import { Canvas } from "@react-three/fiber";
import { ContactShadows, OrbitControls } from "@react-three/drei";
import Label from "./Label";
import type { DesignSpec, Surface } from "@/lib/schemas";
import { cmToM, fmtCm } from "@/lib/units";
import { useDesignGroup } from "./DesignViewer";
import { placementFits, type Placement } from "@/lib/placement";

export type { Placement };

function Furniture({ s, ok }: { s: Surface; ok: boolean }) {
  const W = cmToM(s.available_width_cm), D = cmToM(s.available_depth_cm), H = cmToM(s.available_height_cm);
  const top = 0.025;
  const isShelf = s.surface_type === "shelf" || s.surface_type === "drawer";
  const extW = W + (isShelf ? 0.04 : 0.5), extD = D + (isShelf ? 0.02 : 0.25);
  const wood = "#cdb48f";
  return (
    <group>
      <mesh position={[0, -top / 2, 0]} receiveShadow>
        <boxGeometry args={[extW, top, extD]} />
        <meshStandardMaterial color={wood} roughness={0.85} />
      </mesh>
      {/* available area outline */}
      <mesh position={[0, 0.0008, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[W, D]} />
        <meshBasicMaterial color={ok ? "#2f6b4f" : "#a8261b"} transparent opacity={0.16} />
      </mesh>
      {isShelf && (
        <>
          <mesh position={[0, H + top / 2, 0]}>
            <boxGeometry args={[extW, top, extD]} />
            <meshStandardMaterial color={wood} roughness={0.85} transparent opacity={0.55} />
          </mesh>
          {[-1, 1].map((k) => (
            <mesh key={k} position={[k * (W / 2 + 0.01), H / 2, 0]}>
              <boxGeometry args={[0.02, H, extD]} />
              <meshStandardMaterial color={wood} roughness={0.85} />
            </mesh>
          ))}
          <mesh position={[0, H / 2, -D / 2 - 0.006]}>
            <boxGeometry args={[W, H, 0.01]} />
            <meshStandardMaterial color="#e9e2d2" />
          </mesh>
        </>
      )}
      {!isShelf && (
        <mesh position={[0, H / 2, -D / 2 - 0.004]}>
          <boxGeometry args={[W, H, 0.004]} />
          <meshStandardMaterial color="#2f6b4f" transparent opacity={0.06} />
        </mesh>
      )}
      <Label dark={false} position={[0, 0.012, D / 2 + 0.04]} heightM={Math.max(0.02, Math.max(W, D) * 0.05)}
        text={`${s.name}: ${fmtCm(s.available_width_cm)} × ${fmtCm(s.available_depth_cm)} × ${fmtCm(s.available_height_cm)}`} />
    </group>
  );
}

function Wall({ s, ok }: { s: Surface; ok: boolean }) {
  const W = cmToM(s.available_width_cm), H = cmToM(s.available_height_cm), hf = cmToM(s.height_from_floor_cm ?? 0);
  const full = Math.max(hf + H + 0.3, 2.4);
  return (
    <group>
      <mesh position={[0, full / 2, -0.03]} receiveShadow>
        <boxGeometry args={[W + 1.2, full, 0.05]} />
        <meshStandardMaterial color="#efe9dd" />
      </mesh>
      <mesh position={[0, 0, 0.6]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[W + 1.2, 1.3]} />
        <meshStandardMaterial color="#cbbfa8" />
      </mesh>
      <mesh position={[0, hf + H / 2, 0.001]}>
        <planeGeometry args={[W, H]} />
        <meshBasicMaterial color={ok ? "#2f6b4f" : "#a8261b"} transparent opacity={0.14} />
      </mesh>
      <mesh position={[0, 1.45, 0.002]}>
        <planeGeometry args={[W + 1.2, 0.004]} />
        <meshBasicMaterial color="#4a7fb5" />
      </mesh>
      <Label dark={false} position={[W / 2 + 0.3, 1.47, 0.01]} heightM={0.045} text="eye level 145 cm" />
      <Label dark={false} position={[0, hf + H + 0.06, 0.01]} heightM={0.05}
        text={`${s.name}: ${fmtCm(s.available_width_cm)} wide × ${fmtCm(s.available_height_cm)} high, from ${fmtCm(s.height_from_floor_cm ?? 0)}`} />
    </group>
  );
}

export default function RoomPreview({ spec, surface, placement, arAvailable }: {
  spec: DesignSpec; surface: Surface; placement: Placement; arAvailable: boolean;
}) {
  const group = useDesignGroup(spec);
  const fit = placementFits(spec, surface, placement);
  if (surface.surface_type === "wall") {
    const h = cmToM(spec.dimensions_cm.height), d = cmToM(spec.dimensions_cm.depth);
    const yc = cmToM(placement.y ?? (surface.height_from_floor_cm ?? 0) + surface.available_height_cm / 2);
    const W = cmToM(surface.available_width_cm);
    return (
      <div className="relative h-[420px] overflow-hidden rounded-2xl border border-line bg-gradient-to-b from-[#f9f7f2] to-[#ece6d8]">
        <div className="absolute left-3 top-3 z-10 rounded-lg bg-ink/85 px-2.5 py-1 text-xs font-medium text-white">
          {arAvailable ? "3D Wall Preview (simulated)" : "3D Room Preview - AR Not Available"}
        </div>
        <div className={`absolute right-3 top-3 z-10 rounded-lg px-2.5 py-1 text-xs font-semibold ${fit.ok ? "bg-leaf text-white" : "bg-danger text-white"}`}>
          {fit.ok ? "Fits on this wall" : `Does not fit${!fit.inH ? " (height)" : !fit.inX ? " (width)" : " (sticks out)"}`}
        </div>
        <Canvas key={`${surface.surface_id}-${W}`} shadows camera={{ position: [W * 0.25, yc, Math.max(1.6, W * 1.3)], fov: 45, near: 0.01, far: 50 }} aria-label="Simulated wall preview">
          <ambientLight intensity={0.7} />
          <directionalLight position={[1, 3, 2]} intensity={1.2} castShadow />
          <Wall s={surface} ok={fit.ok} />
          <group position={[cmToM(placement.x), yc - h / 2, d / 2 + 0.005]}>
            <primitive object={group} />
          </group>
          <OrbitControls makeDefault enableDamping target={[0, yc, 0]} />
        </Canvas>
      </div>
    );
  }
  const size = Math.max(cmToM(surface.available_width_cm), cmToM(surface.available_depth_cm), cmToM(surface.available_height_cm));
  const pos: [number, number, number] = [cmToM(placement.x), 0, cmToM(placement.z)];
  return (
    <div className="relative h-[420px] overflow-hidden rounded-2xl border border-line bg-gradient-to-b from-[#f9f7f2] to-[#ece6d8]">
      <div className="absolute left-3 top-3 z-10 rounded-lg bg-ink/85 px-2.5 py-1 text-xs font-medium text-white">
        {arAvailable ? "3D Room Preview (simulated)" : "3D Room Preview - AR Not Available"}
      </div>
      <div className={`absolute right-3 top-3 z-10 rounded-lg px-2.5 py-1 text-xs font-semibold ${fit.ok ? "bg-leaf text-white" : "bg-danger text-white"}`}>
        {fit.ok ? "Fits here" : `Does not fit${!fit.inH ? " (height)" : !fit.inX ? " (width)" : " (depth)"}`}
      </div>
      <Canvas key={`${surface.surface_id}-${size}`} shadows camera={{ position: [size * 0.6, size * 1.0, size * 2.4], fov: 40, near: 0.005, far: 50 }}
        aria-label="Simulated room preview">
        <ambientLight intensity={0.65} />
        <directionalLight position={[1, 2, 1.2]} intensity={1.3} castShadow />
        <Furniture s={surface} ok={fit.ok} />
        <group position={pos} rotation={[0, placement.rot === 90 ? Math.PI / 2 : 0, 0]}>
          <primitive object={group} />
        </group>
        <ContactShadows position={[0, 0.001, 0]} opacity={0.3} scale={size * 3} blur={2} far={size} />
        <OrbitControls makeDefault enableDamping target={[0, cmToM(spec.dimensions_cm.height) / 2, 0]} />
      </Canvas>
    </div>
  );
}
