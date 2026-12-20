/**
 * One WebXR immersive-ar session, shared by the room scan and the live AR placement.
 *
 * Every advanced feature is requested as *optional*, so a device without one still gets a session:
 *  - hit-test: a reticle where the camera ray meets a real surface (tap to place / mark);
 *  - plane-detection: floor / table / shelf / wall planes with real extents (Chrome on ARCore phones);
 *  - anchors: the placed model is attached to the real plane, so ARCore keeps it in place as tracking improves;
 *  - local-floor: y = 0 is the floor, so heights above the floor are measured;
 *  - depth-sensing: per-pixel depth. CPU depth is sampled only inside the placement volume, a few times a second,
 *    for a best-effort obstacle check; GPU depth (when that is what the device grants) lets three.js hide the
 *    model behind real objects (occlusion);
 *  - dom-overlay: our React controls drawn over the camera view.
 * Which of these actually work is reported per feature from the live session (see xrcaps.ts).
 * Nothing from the camera leaves the device: WebXR gives poses, plane outlines and depth numbers, not video,
 * and none of it is uploaded. Coordinates are only valid inside this session.
 */
import * as THREE from "three";
import { coverageDeg, segmentOf, yawFromQuaternion, type PlaneInput } from "./roomscan";
import { assessFreeSpace, invertRigid, pointInPolygon, unprojectFromView, viewRect, apply, type FreeSpace, type Volume } from "./freespace";
import { observePlane, trackingState, usable, type Category, type SceneSurface } from "./spatialscene";
import type { SessionFacts } from "./xrcaps";

export type XrHit = { position: [number, number, number]; matrix: number[]; vertical: boolean; planeId: string | null };
export type AnchorPose = { matrix: number[]; tracked: boolean };

export type XrHandle = {
  scene: THREE.Scene;
  end: () => void;
  ended: () => boolean;
  facts: () => SessionFacts;
  surfaces: () => SceneSurface[];
  plane: (id: string) => { matrix: number[]; polygon: { x: number; z: number }[]; surface: SceneSurface } | null;
  floorY: () => number;
  floorMeasured: () => boolean;
  coverage: () => number;
  hit: () => XrHit | null;
  viewer: () => [number, number, number] | null;
  viewerTracking: () => "tracked" | "limited" | "lost";
  anchorAt: (worldMatrix: number[], planeId?: string | null) => Promise<string | null>;
  anchorPose: (id: string) => AnchorPose | null;
  deleteAnchor: (id: string) => void;
  setDepthProbe: (vol: Volume | null) => void;
  freeSpace: () => (FreeSpace & { atMs: number }) | null;
  highlight: (planeId: string | null) => void;
  setPlanesVisible: (on: boolean) => void;
  setReticleVisible: (on: boolean) => void;
};

export type RendererLike = {
  xr: {
    enabled: boolean;
    setReferenceSpaceType: (t: XRReferenceSpaceType) => void;
    setSession: (s: XRSession) => Promise<void>;
    getReferenceSpace: () => XRReferenceSpace | null;
    hasDepthSensing?: () => boolean;
  };
  setAnimationLoop: (cb: ((t: number, frame?: XRFrame) => void) | null) => void;
  render: (scene: THREE.Scene, camera: THREE.Camera) => void;
  dispose: () => void;
};

export type XrDeps = {
  xr?: XRSystem;
  createRenderer?: () => { renderer: RendererLike; remove: () => void };
  now?: () => number;
};

function defaultRenderer() {
  const container = document.createElement("div");
  container.style.cssText = "position:fixed;inset:0;pointer-events:none;opacity:0;";
  document.body.appendChild(container);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)); // cap: phones at 3x cost a lot for little gain
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.xr.enabled = true;
  container.appendChild(renderer.domElement);
  return { renderer: renderer as unknown as RendererLike, remove: () => container.remove() };
}

const BASE_FEATURES = ["local-floor", "plane-detection", "hit-test", "dom-overlay", "anchors"];
const DEPTH_INIT = { usagePreference: ["cpu-optimized", "gpu-optimized"], dataFormatPreference: ["luminance-alpha", "float32"] };

/** Ask for depth first; if the browser rejects that request, ask again without it (never crash on negotiation). */
export async function requestArSession(xr: XRSystem, overlay: HTMLElement, wantDepth: boolean): Promise<{ session: XRSession; depthRequested: boolean }> {
  const base: XRSessionInit = { optionalFeatures: BASE_FEATURES, domOverlay: { root: overlay } };
  if (wantDepth) {
    try {
      const init = { ...base, optionalFeatures: [...BASE_FEATURES, "depth-sensing"], depthSensing: DEPTH_INIT } as XRSessionInit;
      return { session: await xr.requestSession("immersive-ar", init), depthRequested: true };
    } catch (e) {
      // A security error (no user gesture) will fail again; anything else is depth negotiation: retry without.
      if (e instanceof DOMException && e.name === "SecurityError") throw e;
    }
  }
  return { session: await xr.requestSession("immersive-ar", base), depthRequested: false };
}

const KIND_COLOR: Record<Category, number> = {
  wall: 0x4a7fb5, tabletop: 0x2f6b4f, desk: 0x2f6b4f, shelf: 0xc08a2d, floor: 0x9a9a9a,
  unknown_horizontal: 0xbbbbbb, unknown_vertical: 0xbbbbbb,
};

type Tracked = { input: PlaneInput; changed: number; mesh: THREE.Group; surface: SceneSurface | null; seenMs: number };

export async function startXr(opts: {
  overlay: HTMLElement;
  showPlanes?: boolean;
  depth?: boolean;
  onSelect?: () => void;
  onFrame?: (h: XrHandle) => void;
  onEnd: () => void;
}, deps: XrDeps = {}): Promise<XrHandle> {
  const xr = deps.xr ?? (typeof navigator !== "undefined" ? navigator.xr : undefined);
  if (!xr) throw new Error("WebXR is not available in this browser.");
  const now = deps.now ?? (() => performance.now());
  const { session, depthRequested } = await requestArSession(xr, opts.overlay, opts.depth !== false);

  let refType: "local-floor" | "local" = "local-floor";
  try {
    await session.requestReferenceSpace("local-floor");
  } catch {
    refType = "local";
  }

  const { renderer, remove } = (deps.createRenderer ?? defaultRenderer)();
  renderer.xr.setReferenceSpaceType(refType);
  try {
    await renderer.xr.setSession(session);
  } catch (e) {
    remove();
    renderer.dispose();
    await session.end().catch(() => undefined);
    throw e;
  }
  const refSpace = renderer.xr.getReferenceSpace()!;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 1, 0.01, 50);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x777777, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(0.5, 2, 1);
  scene.add(sun);

  const reticleGeo = new THREE.RingGeometry(0.05, 0.065, 32).rotateX(-Math.PI / 2);
  const reticleMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const reticle = new THREE.Mesh(reticleGeo, reticleMat);
  reticle.matrixAutoUpdate = false;
  reticle.visible = false;
  scene.add(reticle);
  let reticleOn = true;

  const facts: SessionFacts = {
    enabledFeatures: session.enabledFeatures ? [...session.enabledFeatures] : null,
    referenceSpace: refType, hitSource: false, planesSeenApi: undefined, planesObserved: 0,
    anchorApi: undefined, anchorsCreated: 0,
    depthUsage: depthRequested ? (session.depthUsage ?? null) : null,
    depthFormat: depthRequested ? (session.depthDataFormat ?? null) : null,
    depthFrames: 0, gpuDepthTexture: false, domOverlayType: session.domOverlayState?.type ?? null,
  };

  let hitSource: XRHitTestSource | undefined;
  try {
    const viewerSpace = await session.requestReferenceSpace("viewer");
    hitSource = await session.requestHitTestSource?.({ space: viewerSpace });
  } catch {
    hitSource = undefined;
  }
  facts.hitSource = !!hitSource;

  const seen = new Set<number>();
  const tracked = new Map<XRPlane, Tracked>();
  const byId = new Map<string, Tracked>();
  let nextId = 1;
  let lastHit: XrHit | null = null;
  let viewer: [number, number, number] | null = null;
  let viewerY = 1.4;
  let viewerState: "tracked" | "limited" | "lost" = "lost";
  let planesVisible = opts.showPlanes !== false;
  let highlighted: string | null = null;
  let ended = false;

  type Anchor = { anchor: XRAnchor; pose: AnchorPose };
  const anchors = new Map<string, Anchor>();
  const pending: { matrix: number[]; planeId: string | null; resolve: (id: string | null) => void }[] = [];
  let nextAnchor = 1;

  let probe: Volume | null = null;
  let freeSpace: (FreeSpace & { atMs: number }) | null = null;
  let lastDepthMs = -1e9;

  const floorMeasured = () => refType === "local-floor";
  const floorY = () => {
    if (floorMeasured()) return 0;
    const lows = [...tracked.values()].filter((t) => t.input.orientation === "horizontal")
      .map((t) => t.input.matrix[13]).filter((y) => y < viewerY - 0.9);
    return lows.length ? Math.min(...lows) : viewerY - 1.4; // assume the phone is held ~1.4 m up
  };

  const disposeMesh = (g: THREE.Object3D) => {
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose?.();
    });
  };

  const planeMesh = (p: XRPlane, kind: Category) => {
    const shape = new THREE.Shape(p.polygon.map((q) => new THREE.Vector2(q.x, -q.z)));
    const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: KIND_COLOR[kind], transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }));
    const g = new THREE.Group();
    g.matrixAutoUpdate = false;
    g.add(mesh);
    return g;
  };

  const styleMeshes = () => {
    for (const t of tracked.values()) {
      t.mesh.visible = planesVisible || t.input.id === highlighted;
      const mat = (t.mesh.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial;
      mat.opacity = t.input.id === highlighted ? 0.38 : 0.16;
    }
  };

  const toTransform = (m: number[]) => {
    const pos = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    new THREE.Matrix4().fromArray(m).decompose(pos, q, s);
    return new XRRigidTransform({ x: pos.x, y: pos.y, z: pos.z }, { x: q.x, y: q.y, z: q.z, w: q.w });
  };

  const planeOfHit = (p: [number, number, number], vertical: boolean): string | null => {
    let best: { id: string; area: number } | null = null;
    for (const t of tracked.values()) {
      if ((t.input.orientation === "vertical") !== vertical) continue;
      const [x, y, z] = apply(invertRigid(t.input.matrix), p);
      if (Math.abs(y) > 0.04 || !pointInPolygon(x, z, t.input.polygon)) continue;
      const area = t.surface?.areaM2 ?? 0;
      if (!best || area < best.area) best = { id: t.input.id, area };
    }
    return best?.id ?? null;
  };

  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    ended = true;
    renderer.setAnimationLoop(null);
    try { hitSource?.cancel(); } catch { /* already gone */ }
    for (const a of anchors.values()) try { a.anchor.delete(); } catch { /* session over */ }
    anchors.clear();
    for (const p of pending.splice(0)) p.resolve(null);
    for (const t of tracked.values()) disposeMesh(t.mesh);
    tracked.clear();
    byId.clear();
    reticleGeo.dispose();
    reticleMat.dispose();
    renderer.dispose();
    remove();
    opts.onEnd();
  };

  const handle: XrHandle = {
    scene,
    end: () => {
      if (ended) return;
      ended = true;
      session.end().catch(() => cleanup());
    },
    ended: () => ended,
    facts: () => ({ ...facts }),
    surfaces: () => [...tracked.values()].map((t) => t.surface).filter((s): s is SceneSurface => !!s && usable(s)),
    plane: (id) => {
      const t = byId.get(id);
      return t?.surface ? { matrix: Array.from(t.input.matrix), polygon: t.input.polygon, surface: t.surface } : null;
    },
    floorY,
    floorMeasured,
    coverage: () => coverageDeg(seen),
    hit: () => lastHit,
    viewer: () => viewer,
    viewerTracking: () => viewerState,
    anchorAt: (matrix, planeId = null) => new Promise((resolve) => {
      if (ended) return resolve(null);
      pending.push({ matrix, planeId, resolve });
    }),
    anchorPose: (id) => anchors.get(id)?.pose ?? null,
    deleteAnchor: (id) => {
      const a = anchors.get(id);
      if (a) {
        try { a.anchor.delete(); } catch { /* ignore */ }
        anchors.delete(id);
      }
    },
    setDepthProbe: (vol) => {
      probe = vol; // the last result stays until the next sample (its atMs tells how fresh it is)
      if (!vol) freeSpace = null;
    },
    freeSpace: () => freeSpace,
    highlight: (id) => {
      highlighted = id;
      styleMeshes();
    },
    setPlanesVisible: (on) => {
      planesVisible = on;
      styleMeshes();
    },
    setReticleVisible: (on) => {
      reticleOn = on;
    },
  };

  if (opts.onSelect) session.addEventListener("select", opts.onSelect);
  session.addEventListener("end", cleanup);

  const sampleDepth = (frame: XRFrame, view: XRView, t: number) => {
    let info: XRCPUDepthInformation | null | undefined;
    try {
      info = frame.getDepthInformation(view);
    } catch {
      info = null;
    }
    if (!info) return;
    facts.depthFrames = (facts.depthFrames ?? 0) + 1;
    if (!probe) return;
    const viewFromWorld = invertRigid(view.transform.matrix);
    const rect = viewRect(probe, view.projectionMatrix, viewFromWorld);
    if (!rect) {
      freeSpace = { ...assessFreeSpace([], probe), atMs: t };
      return;
    }
    const N = 16; // 256 depth reads per check, a few checks per second: bounded CPU cost
    const pts = new Float32Array(N * N * 3);
    let k = 0;
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const u = rect.u0 + ((i + 0.5) / N) * (rect.u1 - rect.u0), v = rect.v0 + ((j + 0.5) / N) * (rect.v1 - rect.v0);
      let d = 0;
      try {
        d = info.getDepthInMeters(u, v);
      } catch {
        d = 0;
      }
      if (!(d > 0.05 && d < 8)) continue;
      const w = unprojectFromView(u, v, d, view.projectionMatrix, view.transform.matrix);
      pts[k++] = w[0]; pts[k++] = w[1]; pts[k++] = w[2];
    }
    freeSpace = { ...assessFreeSpace(pts.subarray(0, k), probe), atMs: t };
  };

  renderer.setAnimationLoop((_t, frame?: XRFrame) => {
    if (!frame || ended) return;
    const t = now();
    const pose = frame.getViewerPose(refSpace);
    if (pose) {
      const { orientation: o, position: p } = pose.transform;
      seen.add(segmentOf(yawFromQuaternion(o)));
      viewer = [p.x, p.y, p.z];
      viewerY = p.y;
      viewerState = pose.emulatedPosition ? "limited" : "tracked";
    } else viewerState = "lost";

    if (hitSource) {
      const hits = frame.getHitTestResults(hitSource);
      const hp = hits[0]?.getPose(refSpace);
      if (hp) {
        const m = Array.from(hp.transform.matrix);
        reticle.matrix.fromArray(m);
        reticle.visible = reticleOn;
        const p = hp.transform.position;
        const vertical = Math.abs(m[5]) < 0.5;
        const pos: [number, number, number] = [p.x, p.y, p.z];
        lastHit = { position: pos, matrix: m, vertical, planeId: planeOfHit(pos, vertical) };
      } else {
        reticle.visible = false;
        lastHit = null;
      }
    }

    let planes: XRPlaneSet | undefined;
    try {
      planes = frame.detectedPlanes;
    } catch {
      planes = undefined;
    }
    facts.planesSeenApi = facts.planesSeenApi || planes !== undefined;
    if (planes) {
      for (const [plane, tr] of tracked) {
        if (!planes.has(plane)) {
          scene.remove(tr.mesh);
          disposeMesh(tr.mesh);
          tracked.delete(plane);
          byId.delete(tr.input.id);
        }
      }
      for (const plane of planes) {
        const pp = frame.getPose(plane.planeSpace, refSpace);
        if (!pp) continue;
        const prev = tracked.get(plane);
        const matrix = Array.from(pp.transform.matrix);
        if (prev && prev.changed === plane.lastChangedTime) {
          // Same outline; the pose may still be refined by tracking. Re-measure if it moved more than 1 cm.
          const moved = Math.hypot(matrix[12] - prev.input.matrix[12], matrix[13] - prev.input.matrix[13], matrix[14] - prev.input.matrix[14]);
          prev.input.matrix = matrix;
          prev.mesh.matrix.fromArray(matrix);
          if (moved > 0.01) prev.surface = observePlane(prev.input, floorY(), floorMeasured(), t);
          continue;
        }
        const input: PlaneInput = {
          id: prev?.input.id ?? `plane_${nextId++}`, orientation: plane.orientation, matrix,
          polygon: plane.polygon.map((q) => ({ x: q.x, z: q.z })), semanticLabel: plane.semanticLabel,
        };
        if (prev) {
          scene.remove(prev.mesh);
          disposeMesh(prev.mesh);
        }
        const surface = observePlane(input, floorY(), floorMeasured(), t);
        const mesh = planeMesh(plane, surface?.category ?? "unknown_horizontal");
        mesh.matrix.fromArray(matrix);
        scene.add(mesh);
        const entry: Tracked = { input, changed: plane.lastChangedTime, mesh, surface, seenMs: t };
        tracked.set(plane, entry);
        byId.set(input.id, entry);
      }
      // XRPlane exposes no tracking state: a plane in detectedPlanes is tracked; a removed one is dropped above.
      for (const tr of tracked.values()) if (tr.surface) tr.surface.tracking = trackingState(true, t, t);
      facts.planesObserved = Math.max(facts.planesObserved ?? 0, tracked.size);
      styleMeshes();
    }

    // Anchors: created inside the frame (the API needs an active frame), then followed every frame.
    if (facts.anchorApi === undefined) facts.anchorApi = typeof frame.createAnchor === "function";
    while (pending.length) {
      const job = pending.shift()!;
      if (!frame.createAnchor) {
        job.resolve(null);
        continue;
      }
      const pl = job.planeId ? [...tracked.entries()].find(([, v]) => v.input.id === job.planeId) : undefined;
      const space: XRSpace = pl ? pl[0].planeSpace : refSpace;
      const local = pl ? invertRigid(pl[1].input.matrix) : null;
      const rel = local ? multiply(local, job.matrix) : job.matrix;
      frame.createAnchor(toTransform(rel), space).then((anchor) => {
        if (ended) {
          anchor.delete();
          return job.resolve(null);
        }
        const id = `anchor_${nextAnchor++}`;
        anchors.set(id, { anchor, pose: { matrix: job.matrix, tracked: true } });
        facts.anchorsCreated = (facts.anchorsCreated ?? 0) + 1;
        job.resolve(id);
      }).catch(() => job.resolve(null));
    }
    for (const a of anchors.values()) {
      const tracking = frame.trackedAnchors?.has(a.anchor) ?? false;
      const ap = tracking ? frame.getPose(a.anchor.anchorSpace, refSpace) : null;
      a.pose = ap ? { matrix: Array.from(ap.transform.matrix), tracked: true } : { matrix: a.pose.matrix, tracked: false };
    }

    // Depth: CPU depth a few times a second, only for the placement volume; GPU depth is used by three.js for occlusion.
    if (facts.depthUsage === "gpu-optimized" && renderer.xr.hasDepthSensing?.()) facts.gpuDepthTexture = true;
    if (facts.depthUsage === "cpu-optimized" && pose && t - lastDepthMs > (probe ? 250 : 1000)) {
      lastDepthMs = t;
      sampleDepth(frame, pose.views[0], t);
    }

    opts.onFrame?.(handle);
    renderer.render(scene, camera);
  });

  return handle;
}

/** Column-major 4x4 multiply a * b. */
export function multiply(a: ArrayLike<number>, b: ArrayLike<number>): number[] {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
}

/** Pre-session check kept for existing callers: does the browser offer immersive-ar at all? */
export async function arSupported(): Promise<boolean> {
  try {
    return !!navigator.xr && (await navigator.xr.isSessionSupported("immersive-ar"));
  } catch {
    return false;
  }
}
