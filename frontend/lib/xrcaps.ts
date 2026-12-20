/**
 * WebXR capability detection, reported feature by feature.
 *
 * Before a session starts the browser only tells us whether "immersive-ar" exists at all. Which advanced
 * features (plane detection, anchors, depth sensing...) the device grants is known only once a session runs,
 * so every feature starts as "unknown" and is upgraded from what the live session actually reports.
 * "granted" means the session accepted the feature; "active" means it has produced data this session.
 * Nothing here is inferred from immersive-ar alone.
 */

export type FeatureName = "immersive-ar" | "hit-test" | "plane-detection" | "anchors" | "local-floor" | "depth-sensing" | "dom-overlay";
export type FeatureStatus = "active" | "granted" | "unavailable" | "unknown";
export type FeatureReport = { status: FeatureStatus; detail?: string };
export type CapabilityLevel = "A" | "B" | "C";

export const FEATURE_LABEL: Record<FeatureName, string> = {
  "immersive-ar": "AR camera session",
  "hit-test": "Hit testing (reticle)",
  "plane-detection": "Plane detection",
  anchors: "Anchors",
  "local-floor": "Floor-relative heights",
  "depth-sensing": "Depth sensing",
  "dom-overlay": "On-screen controls",
};

export type PreSession = { secure: boolean; webxr: boolean; immersiveAr: boolean; reason: string | null };

type NavLike = { xr?: { isSessionSupported: (mode: "immersive-ar") => Promise<boolean> } };

/** What the browser says before any session: HTTPS, WebXR present, immersive-ar supported. */
export async function probeAr(nav: NavLike | undefined = typeof navigator === "undefined" ? undefined : (navigator as NavLike),
  secure: boolean = typeof window === "undefined" ? false : window.isSecureContext): Promise<PreSession> {
  if (!secure) return { secure, webxr: false, immersiveAr: false, reason: "Camera AR needs HTTPS. Open the deployed app." };
  if (!nav?.xr) return { secure, webxr: false, immersiveAr: false, reason: "This browser has no WebXR. Use Chrome on an ARCore Android phone." };
  let ok = false;
  try {
    ok = await nav.xr.isSessionSupported("immersive-ar");
  } catch {
    ok = false;
  }
  return { secure, webxr: true, immersiveAr: ok,
    reason: ok ? null : "This device cannot start an AR session (needs Android Chrome with Google Play Services for AR)." };
}

/** Raw facts gathered from a running session; every field is optional because browsers differ. */
export type SessionFacts = {
  enabledFeatures?: readonly string[] | null; // XRSession.enabledFeatures (not exposed by every browser)
  referenceSpace?: "local-floor" | "local" | null;
  hitSource?: boolean; // a hit-test source was created
  planesSeenApi?: boolean; // XRFrame.detectedPlanes existed in a frame
  planesObserved?: number; // planes actually detected so far
  anchorApi?: boolean; // XRFrame.createAnchor exists
  anchorsCreated?: number;
  depthUsage?: string | null; // XRSession.depthUsage
  depthFormat?: string | null;
  depthFrames?: number; // frames that returned valid depth data
  gpuDepthTexture?: boolean; // three.js received a GPU depth texture (enables occlusion)
  domOverlayType?: string | null;
};

const granted = (f: SessionFacts, name: string): boolean | null =>
  f.enabledFeatures ? f.enabledFeatures.includes(name) : null;

/** Per-feature status from what the session really did. Never upgrades a feature without evidence. */
export function summarizeSession(f: SessionFacts): Record<FeatureName, FeatureReport> {
  const r = {} as Record<FeatureName, FeatureReport>;
  r["immersive-ar"] = { status: "active" };

  r["hit-test"] = f.hitSource ? { status: "active" }
    : granted(f, "hit-test") === false ? { status: "unavailable" } : { status: f.hitSource === false ? "unavailable" : "unknown" };

  const pg = granted(f, "plane-detection");
  if ((f.planesObserved ?? 0) > 0) r["plane-detection"] = { status: "active", detail: `${f.planesObserved} plane(s) detected` };
  else if (pg === false || (pg === null && f.planesSeenApi === false)) r["plane-detection"] = { status: "unavailable" };
  else if (pg || f.planesSeenApi) r["plane-detection"] = { status: "granted", detail: "no planes found yet" };
  else r["plane-detection"] = { status: "unknown" };

  const ag = granted(f, "anchors");
  if ((f.anchorsCreated ?? 0) > 0) r.anchors = { status: "active" };
  else if (ag === false || f.anchorApi === false) r.anchors = { status: "unavailable" };
  else if (ag || f.anchorApi) r.anchors = { status: "granted" };
  else r.anchors = { status: "unknown" };

  r["local-floor"] = f.referenceSpace === "local-floor" ? { status: "active" }
    : f.referenceSpace === "local" ? { status: "unavailable", detail: "floor height estimated" } : { status: "unknown" };

  const dg = granted(f, "depth-sensing");
  if ((f.depthFrames ?? 0) > 0 || f.gpuDepthTexture) {
    r["depth-sensing"] = { status: "active", detail: `${f.depthUsage ?? "?"}${f.depthFormat ? `, ${f.depthFormat}` : ""}` };
  } else if (dg === true || (dg === null && !!f.depthUsage)) r["depth-sensing"] = { status: "granted", detail: "no depth data yet" };
  else if (dg === false || f.depthUsage === null) r["depth-sensing"] = { status: "unavailable" };
  else r["depth-sensing"] = { status: "unknown" };

  r["dom-overlay"] = f.domOverlayType ? { status: "active" } : granted(f, "dom-overlay") === false ? { status: "unavailable" } : { status: "unknown" };
  return r;
}

/**
 * Level A: planes + anchors + depth all producing data. Level B: hit-test placement (planes/anchors may help).
 * Level C: no AR session; the interactive 3D preview with typed dimensions.
 */
export function capabilityLevel(r: Record<FeatureName, FeatureReport> | null): CapabilityLevel {
  if (!r) return "C";
  const on = (k: FeatureName) => r[k].status === "active" || r[k].status === "granted";
  if (r["plane-detection"].status === "active" && on("anchors") && r["depth-sensing"].status === "active") return "A";
  if (r["hit-test"].status === "active") return "B";
  return "C";
}

export const LEVEL_LABEL: Record<CapabilityLevel, string> = {
  A: "Level A · planes, depth and anchors",
  B: "Level B · hit-test placement, you confirm sizes",
  C: "Level C · 3D preview with your measurements",
};
