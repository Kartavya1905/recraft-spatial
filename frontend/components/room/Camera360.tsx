"use client";

import { useEffect, useRef, useState } from "react";
import { SEGMENTS } from "@/lib/roomscan";
import { CoverageRing } from "./RoomScanner";

export type Frame = { yawDeg: number; url: string };

type OrientationCtor = typeof DeviceOrientationEvent & { requestPermission?: () => Promise<"granted" | "denied"> };

/**
 * Fallback room capture for devices without WebXR AR (iPhone Safari, laptops): the camera records one frame
 * per 30° as the user turns around. With a motion sensor, frames are taken automatically as each slice is
 * reached; without one, the user taps "Capture" after each turn. Frames stay in this browser tab only.
 * A normal camera cannot measure distances, so sizes are entered by the user afterwards.
 */
export default function Camera360({ onDone, onCancel }: { onDone: (frames: Frame[]) => void; onCancel: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const frames = useRef<Map<number, Frame>>(new Map());
  const [count, setCount] = useState(0);
  const [heading, setHeading] = useState<number | null>(null);
  const [state, setState] = useState<"idle" | "live" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const manualYaw = useRef(0);
  const orientListener = useRef<EventListener | null>(null);
  const stopAll = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    if (orientListener.current) window.removeEventListener("deviceorientation", orientListener.current);
    orientListener.current = null;
  };

  const grab = (yawDeg: number) => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const seg = Math.round(yawDeg / (360 / SEGMENTS)) % SEGMENTS;
    if (frames.current.has(seg)) return;
    const w = 480, h = Math.round((v.videoHeight / v.videoWidth) * w);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d")!.drawImage(v, 0, 0, w, h);
    frames.current.set(seg, { yawDeg: seg * (360 / SEGMENTS), url: c.toDataURL("image/jpeg", 0.72) });
    setCount(frames.current.size);
  };

  useEffect(() => {
    if (state !== "live" || heading == null) return;
    grab(heading);
  }, [heading, state]);

  useEffect(() => stopAll, []);

  const start = async () => {
    setError(null);
    frames.current = new Map();
    setCount(0);
    try {
      const Ctor = (window as unknown as { DeviceOrientationEvent?: OrientationCtor }).DeviceOrientationEvent;
      if (Ctor?.requestPermission) await Ctor.requestPermission().catch(() => "denied");
      const onOrient = (e: DeviceOrientationEvent & { webkitCompassHeading?: number }) => {
        const h = e.webkitCompassHeading ?? (e.alpha != null ? 360 - e.alpha : null);
        if (h != null) setHeading(((h % 360) + 360) % 360);
      };
      orientListener.current = onOrient as EventListener;
      window.addEventListener("deviceorientation", orientListener.current);
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      video.current!.srcObject = stream.current;
      await video.current!.play();
      setState("live");
    } catch {
      setState("error");
      setError("Camera not available. Allow camera access, or use the measured-surfaces form below.");
    }
  };

  const manualCapture = () => {
    grab(manualYaw.current);
    manualYaw.current = (manualYaw.current + 360 / SEGMENTS) % 360;
  };

  const finish = () => {
    stopAll();
    onDone([...frames.current.values()].sort((a, b) => a.yawDeg - b.yawDeg));
  };

  const coverage = Math.round((count / SEGMENTS) * 360);
  return (
    <div className="space-y-3">
      <div className="relative mx-auto max-w-xl overflow-hidden rounded-2xl bg-ink" style={{ aspectRatio: "4 / 3" }}>
        <video ref={video} playsInline muted className="h-full w-full object-cover" aria-label="Camera view" />
        {state !== "live" && (
          <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-white/80">
            Your camera view appears here. Frames stay on this device and are not uploaded.
          </div>
        )}
        {state === "live" && (
          <div className="absolute bottom-3 left-3 rounded-full bg-black/45 p-1"><CoverageRing seen={coverage} size={96} /></div>
        )}
        {state === "live" && (
          <div className="absolute right-3 top-3 rounded-lg bg-black/55 px-2 py-1 text-xs text-white">
            {heading != null ? "Turn slowly: frames are taken automatically" : "No motion sensor: tap Capture after each small turn"}
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {state !== "live" ? (
          <button className="btn-primary" onClick={start}>Start camera 360° capture</button>
        ) : (
          <>
            <button className="btn-secondary" onClick={manualCapture}>Capture this view ({count}/{SEGMENTS})</button>
            <button className="btn-primary" onClick={finish} disabled={count < 3}>Done: mark spots →</button>
          </>
        )}
        <button className="btn-ghost" onClick={onCancel}>Back</button>
      </div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </div>
  );
}
