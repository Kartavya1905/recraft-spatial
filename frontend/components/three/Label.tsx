"use client";

import { useEffect, useMemo } from "react";
import * as THREE from "three";

/** Screen-facing text label drawn to a canvas texture (no DOM portal, no font download). */
export default function Label({ text, position, heightM = 0.018, dark = true }: {
  text: string; position: [number, number, number]; heightM?: number; dark?: boolean;
}) {
  const { texture, aspect } = useMemo(() => {
    const scale = 4;
    const font = `500 ${12 * scale}px ui-monospace, Menlo, Consolas, monospace`;
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d")!;
    ctx.font = font;
    const padX = 6 * scale, h = 20 * scale;
    const w = Math.ceil(ctx.measureText(text).width) + padX * 2;
    c.width = w;
    c.height = h;
    ctx.font = font;
    ctx.fillStyle = dark ? "rgba(29,33,28,0.92)" : "rgba(255,255,255,0.94)";
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, 4 * scale);
    ctx.fill();
    ctx.fillStyle = dark ? "#ffffff" : "#1d211c";
    ctx.textBaseline = "middle";
    ctx.fillText(text, padX, h / 2 + scale);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return { texture: t, aspect: w / h };
  }, [text, dark]);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <sprite position={position} scale={[heightM * aspect, heightM, 1]} renderOrder={10}>
      <spriteMaterial map={texture} depthTest={false} transparent sizeAttenuation />
    </sprite>
  );
}
