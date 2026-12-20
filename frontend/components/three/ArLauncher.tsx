"use client";

import { useEffect, useRef, useState } from "react";
import type { DesignSpec } from "@/lib/schemas";
import { exportGlb } from "@/lib/geometry";

type ArState = "checking" | "supported" | "unsupported" | "insecure" | "error";

type ModelViewerEl = HTMLElement & { canActivateAR?: boolean; activateAR?: () => Promise<void> };

/**
 * Real camera AR through <model-viewer>: WebXR (Android Chrome + ARCore) with hit-test surface placement.
 * ar-scale="fixed" keeps the model at true physical size (the GLB is in metres).
 * iOS Quick Look is offered by model-viewer only where it works (it converts the GLB to USDZ on the device); it has not
 * been tested on an iPhone, and Quick Look has none of the live plane / depth / fit checks of the WebXR placer.
 */
export default function ArLauncher({ spec, mount = "surface", onState }: { spec: DesignSpec; mount?: "surface" | "wall"; onState?: (s: ArState) => void }) {
  const ref = useRef<ModelViewerEl | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<ArState>("checking");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    let objectUrl: string | null = null;
    (async () => {
      try {
        await import("@google/model-viewer");
        const blob = await exportGlb(spec);
        objectUrl = URL.createObjectURL(blob);
        if (alive) {
          setUrl(objectUrl);
          setReady(true);
        }
      } catch {
        if (alive) setState("error");
      }
    })();
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [spec]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !url) return;
    const check = () => {
      let s: ArState;
      if (!window.isSecureContext) s = "insecure";
      else s = el.canActivateAR ? "supported" : "unsupported";
      setState(s);
      onState?.(s);
    };
    el.addEventListener("load", check);
    const t = window.setTimeout(check, 2500);
    return () => {
      el.removeEventListener("load", check);
      window.clearTimeout(t);
    };
  }, [url, onState]);

  const msg: Record<ArState, string> = {
    checking: "Checking this device for AR support...",
    supported: "AR viewer available: place the model by hand at real size. For surface detection and fit checks use live AR above.",
    unsupported: "This browser/device cannot start camera AR (needs Android Chrome with Google Play Services for AR, or iOS Safari Quick Look, untested). Use the 3D room preview instead.",
    insecure: "Camera AR needs HTTPS. Open the deployed (HTTPS) app on your phone.",
    error: "Could not prepare the 3D model for AR.",
  };

  return (
    <div className="space-y-2">
      <div className="h-64 overflow-hidden rounded-2xl border border-line bg-white">
        {ready && url && (
          <model-viewer
            ref={ref as React.Ref<HTMLElement>}
            src={url}
            alt={`3D model of the ${spec.recipe_type}`}
            ar=""
            ar-modes="webxr quick-look"
            ar-scale="fixed"
            ar-placement={mount === "wall" ? "wall" : "floor"}
            camera-controls=""
            touch-action="pan-y"
            shadow-intensity="0.8"
            style={{ width: "100%", height: "100%" }}
          >
            <button slot="ar-button" className="btn-primary absolute bottom-3 right-3">View in your room (AR)</button>
          </model-viewer>
        )}
      </div>
      <p className={`text-xs ${state === "supported" ? "text-leaf" : "text-muted"}`} role="status">{msg[state]}</p>
    </div>
  );
}
