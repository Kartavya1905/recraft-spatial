/**
 * One WebXR immersive-ar session for the room scan and the AR placement.
 *
 * What it uses, all requested as *optional* features so a device without one still works:
 *  - plane-detection: floor / table / shelf / wall planes with real sizes (Chrome on ARCore phones);
 *  - hit-test: a reticle where the camera ray meets a real surface (tap to mark / move);
 *  - local-floor: y = 0 is the floor, so heights above the floor are measured, not guessed;
 *  - dom-overlay: our React UI (coverage ring, buttons) drawn over the camera view.
 * Nothing from the camera leaves the device: WebXR gives poses and plane outlines, not video frames.
 */
import * as THREE from "three";
import { coverageDeg, measurePlane, segmentOf, yawFromQuaternion, type MeasuredPlane, type PlaneInput } from "./roomscan";

export type XrHit = { position: [number, number, number]; matrix: number[]; vertical: boolean };

export type XrHandle = {
  scene: THREE.Scene;
  end: () => void;
  planes: () => MeasuredPlane[];
  floorY: () => number;
  floorMeasured: () => boolean;
  coverage: () => number;
  hit: () => XrHit | null;
  viewer: () => [number, number, number] | null;
  planesSupported: () => boolean;
  hitSupported: boolean;
  enabledFeatures: string[];
};

export async function arSupported(): Promise<boolean> {
  try {
    return !!navigator.xr && (await navigator.xr.isSessionSupported("immersive-ar"));
  } catch {
    return false;
  }
}

const KIND_COLOR: Record<string, number> = { wall: 0x4a7fb5, table: 0x2f6b4f, shelf: 0xc08a2d, floor: 0x9a9a9a };

export async function startXr(opts: {
  overlay: HTMLElement;
  showPlanes?: boolean;
  onSelect?: () => void;
  onFrame?: (h: XrHandle) => void;
  onEnd: () => void;
}): Promise<XrHandle> {
  if (!navigator.xr) throw new Error("WebXR is not available in this browser.");
  const session = await navigator.xr.requestSession("immersive-ar", {
    optionalFeatures: ["local-floor", "plane-detection", "hit-test", "dom-overlay", "anchors"],
    domOverlay: { root: opts.overlay },
  });

  let refType: XRReferenceSpaceType = "local-floor";
  try {
    await session.requestReferenceSpace("local-floor");
  } catch {
    refType = "local";
  }

  const container = document.createElement("div");
  container.style.cssText = "position:fixed;inset:0;pointer-events:none;opacity:0;";
  document.body.appendChild(container);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType(refType);
  container.appendChild(renderer.domElement);
  await renderer.xr.setSession(session);
  const refSpace = renderer.xr.getReferenceSpace()!;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.01, 50);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x777777, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(0.5, 2, 1);
  scene.add(sun);

  const reticle = new THREE.Mesh(
    new THREE.RingGeometry(0.05, 0.065, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xffffff }),
  );
  reticle.matrixAutoUpdate = false;
  reticle.visible = false;
  scene.add(reticle);

  let hitSource: XRHitTestSource | undefined;
  try {
    const viewerSpace = await session.requestReferenceSpace("viewer");
    hitSource = await session.requestHitTestSource?.({ space: viewerSpace });
  } catch {
    hitSource = undefined;
  }

  const seen = new Set<number>();
  const tracked = new Map<XRPlane, { input: PlaneInput; changed: number; mesh: THREE.Object3D }>();
  let nextId = 1;
  let planesOk = false;
  let lastHit: XrHit | null = null;
  let viewer: [number, number, number] | null = null;
  let viewerY = 1.4;

  const floorMeasured = () => refType === "local-floor";
  const floorY = () => {
    if (floorMeasured()) return 0;
    const lows = [...tracked.values()].filter((t) => t.input.orientation === "horizontal")
      .map((t) => t.input.matrix[13]).filter((y) => y < viewerY - 0.9);
    return lows.length ? Math.min(...lows) : viewerY - 1.4; // assume the phone is held ~1.4 m up
  };

  const planeMesh = (p: XRPlane, kind: string) => {
    const shape = new THREE.Shape(p.polygon.map((q) => new THREE.Vector2(q.x, -q.z)));
    const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: KIND_COLOR[kind] ?? 0xffffff, transparent: true, opacity: 0.28,
        side: THREE.DoubleSide, depthWrite: false }));
    const g = new THREE.Group();
    g.matrixAutoUpdate = false;
    g.add(mesh);
    return g;
  };

  const handle: XrHandle = {
    scene,
    end: () => void session.end().catch(() => undefined),
    planes: () => [...tracked.values()].map((t) => measurePlane(t.input, floorY())).filter((m): m is MeasuredPlane => !!m),
    floorY,
    floorMeasured,
    coverage: () => coverageDeg(seen),
    hit: () => lastHit,
    viewer: () => viewer,
    planesSupported: () => planesOk,
    hitSupported: !!hitSource,
    enabledFeatures: [...(session.enabledFeatures ?? [])],
  };

  if (opts.onSelect) session.addEventListener("select", opts.onSelect);
  session.addEventListener("end", () => {
    renderer.setAnimationLoop(null);
    hitSource?.cancel();
    renderer.dispose();
    container.remove();
    opts.onEnd();
  });

  renderer.setAnimationLoop((_t, frame?: XRFrame) => {
    if (!frame) return;
    const pose = frame.getViewerPose(refSpace);
    if (pose) {
      const { orientation: o, position: p } = pose.transform;
      seen.add(segmentOf(yawFromQuaternion(o)));
      viewer = [p.x, p.y, p.z];
      viewerY = p.y;
    }
    if (hitSource) {
      const hits = frame.getHitTestResults(hitSource);
      const hp = hits[0]?.getPose(refSpace);
      if (hp) {
        const m = Array.from(hp.transform.matrix);
        reticle.matrix.fromArray(m);
        reticle.visible = true;
        const p = hp.transform.position;
        lastHit = { position: [p.x, p.y, p.z], matrix: m, vertical: Math.abs(m[5]) < 0.5 };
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
    if (planes) {
      planesOk = true;
      for (const [plane, t] of tracked) {
        if (!planes.has(plane)) {
          scene.remove(t.mesh);
          tracked.delete(plane);
        }
      }
      for (const plane of planes) {
        const pp = frame.getPose(plane.planeSpace, refSpace);
        if (!pp) continue;
        const prev = tracked.get(plane);
        const matrix = Array.from(pp.transform.matrix);
        if (prev && prev.changed === plane.lastChangedTime) {
          prev.input.matrix = matrix;
          prev.mesh.matrix.fromArray(matrix);
          continue;
        }
        const input: PlaneInput = {
          id: prev?.input.id ?? `plane_${nextId++}`, orientation: plane.orientation, matrix,
          polygon: plane.polygon.map((q) => ({ x: q.x, z: q.z })), semanticLabel: plane.semanticLabel,
        };
        if (prev) scene.remove(prev.mesh);
        const kind = measurePlane(input, floorY())?.kind ?? "floor";
        const mesh = planeMesh(plane, kind);
        mesh.matrix.fromArray(matrix);
        mesh.visible = opts.showPlanes !== false;
        scene.add(mesh);
        tracked.set(plane, { input, changed: plane.lastChangedTime, mesh });
      }
    }
    opts.onFrame?.(handle);
    renderer.render(scene, camera);
  });

  return handle;
}
