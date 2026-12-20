import { beforeAll, describe, expect, it, vi } from "vitest";
import { requestArSession, startXr, multiply, type RendererLike } from "@/lib/xrsession";
import { poseMatrix } from "@/lib/arplace";
import { volumeOnHorizontal } from "@/lib/freespace";
import { summarizeSession } from "@/lib/xrcaps";

// Minimal stand-ins for the WebXR runtime (deterministic; real AR needs a phone).
beforeAll(() => {
  (globalThis as Record<string, unknown>).XRRigidTransform = class {
    position: unknown; orientation: unknown;
    constructor(p: unknown, o: unknown) { this.position = p; this.orientation = o; }
  };
});

const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const P = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1.0004, -1, 0, 0, -0.02, 0];

function fakeSession(opts: { features?: string[] | null; depthUsage?: string; floor?: boolean; hit?: boolean } = {}) {
  const listeners: Record<string, (() => void)[]> = {};
  const hitSource = { cancel: vi.fn() };
  const session = {
    enabledFeatures: opts.features === undefined ? ["local-floor", "hit-test", "plane-detection", "anchors", "dom-overlay"] : opts.features,
    depthUsage: opts.depthUsage, depthDataFormat: opts.depthUsage ? "luminance-alpha" : undefined,
    domOverlayState: { type: "screen" },
    requestReferenceSpace: vi.fn(async (t: string) => {
      if (t === "local-floor" && opts.floor === false) throw new Error("no floor");
      return { type: t };
    }),
    requestHitTestSource: opts.hit === false ? undefined : vi.fn(async () => hitSource),
    addEventListener: (n: string, cb: () => void) => { (listeners[n] ??= []).push(cb); },
    end: vi.fn(async () => { for (const cb of listeners.end ?? []) cb(); }),
    fire: (n: string) => { for (const cb of listeners[n] ?? []) cb(); },
  };
  return { session, hitSource };
}

function fakeRenderer() {
  let loop: ((t: number, f?: XRFrame) => void) | null = null;
  const renderer: RendererLike & { loop: () => typeof loop } = {
    xr: { enabled: true, setReferenceSpaceType: vi.fn(), setSession: vi.fn(async () => undefined), getReferenceSpace: () => ({}) as XRReferenceSpace },
    setAnimationLoop: vi.fn((cb) => { loop = cb; }),
    render: vi.fn(),
    dispose: vi.fn(),
    loop: () => loop,
  };
  const remove = vi.fn();
  return { renderer, remove };
}

function frame(extra: Partial<Record<string, unknown>> = {}) {
  const view = { projectionMatrix: P, transform: { matrix: poseMatrix([0, 1.4, 0.4], 0) } };
  return {
    getViewerPose: () => ({ transform: { orientation: { x: 0, y: 0, z: 0, w: 1 }, position: { x: 0, y: 1.4, z: 0.4 } }, views: [view], emulatedPosition: false }),
    getHitTestResults: () => [],
    detectedPlanes: new Set(),
    getPose: () => ({ transform: { matrix: I } }),
    ...extra,
  } as unknown as XRFrame;
}

describe("session negotiation", () => {
  it("asks for depth first and retries without it when negotiation fails", async () => {
    const { session } = fakeSession();
    const requestSession = vi.fn()
      .mockRejectedValueOnce(new DOMException("depth", "NotSupportedError"))
      .mockResolvedValueOnce(session);
    const r = await requestArSession({ requestSession } as unknown as XRSystem, {} as HTMLElement, true);
    expect(r.depthRequested).toBe(false);
    expect(requestSession).toHaveBeenCalledTimes(2);
    expect(requestSession.mock.calls[0][1].optionalFeatures).toContain("depth-sensing");
    expect(requestSession.mock.calls[0][1].depthSensing.usagePreference).toEqual(["cpu-optimized", "gpu-optimized"]);
    expect(requestSession.mock.calls[1][1].optionalFeatures).not.toContain("depth-sensing");
  });

  it("does not retry a security error (no user gesture)", async () => {
    const requestSession = vi.fn().mockRejectedValue(new DOMException("gesture", "SecurityError"));
    await expect(requestArSession({ requestSession } as unknown as XRSystem, {} as HTMLElement, true)).rejects.toThrow();
    expect(requestSession).toHaveBeenCalledTimes(1);
  });

  it("all advanced features are optional (a basic device still gets a session)", async () => {
    const { session } = fakeSession();
    const requestSession = vi.fn().mockResolvedValue(session);
    await requestArSession({ requestSession } as unknown as XRSystem, {} as HTMLElement, false);
    expect(requestSession.mock.calls[0][1].requiredFeatures).toBeUndefined();
  });
});

describe("session lifecycle", () => {
  it("falls back to a local space, reports features individually, and cleans up everything once", async () => {
    const { session, hitSource } = fakeSession({ floor: false, features: ["hit-test"] });
    const { renderer, remove } = fakeRenderer();
    const onEnd = vi.fn();
    const h = await startXr({ overlay: {} as HTMLElement, onEnd, depth: false },
      { xr: { requestSession: async () => session } as unknown as XRSystem, createRenderer: () => ({ renderer, remove }), now: () => 0 });
    expect(renderer.xr.setReferenceSpaceType).toHaveBeenCalledWith("local");
    renderer.loop()!(0, frame({ detectedPlanes: undefined }));
    const rep = summarizeSession(h.facts());
    expect(rep["local-floor"].status).toBe("unavailable");
    expect(rep["hit-test"].status).toBe("active");
    expect(rep["plane-detection"].status).toBe("unavailable");
    expect(rep["depth-sensing"].status).toBe("unavailable");

    h.end();
    h.end(); // idempotent
    await Promise.resolve();
    expect(session.end).toHaveBeenCalledTimes(1);
    expect(hitSource.cancel).toHaveBeenCalledTimes(1);
    expect(renderer.dispose).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(renderer.setAnimationLoop).toHaveBeenLastCalledWith(null);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(await h.anchorAt(I)).toBeNull(); // nothing is created after the session ended
  });

  it("cleans up when the browser ends the session (e.g. the user leaves AR)", async () => {
    const { session } = fakeSession();
    const { renderer, remove } = fakeRenderer();
    const onEnd = vi.fn();
    await startXr({ overlay: {} as HTMLElement, onEnd, depth: false },
      { xr: { requestSession: async () => session } as unknown as XRSystem, createRenderer: () => ({ renderer, remove }) });
    session.fire("end");
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(renderer.dispose).toHaveBeenCalled();
  });

  it("creates anchors inside a frame, attached to the plane, and follows their pose", async () => {
    const { session } = fakeSession();
    const { renderer, remove } = fakeRenderer();
    const anchor = { anchorSpace: { id: "a" }, delete: vi.fn() };
    const plane = { orientation: "horizontal", polygon: [{ x: -0.3, z: -0.2 }, { x: 0.3, z: -0.2 }, { x: 0.3, z: 0.2 }, { x: -0.3, z: 0.2 }],
      planeSpace: { id: "plane" }, lastChangedTime: 1 };
    const planeMatrix = poseMatrix([0, 0.75, -1], 0);
    const createAnchor = vi.fn(async () => anchor);
    const moved = poseMatrix([0.01, 0.75, -1], 0);
    const h = await startXr({ overlay: {} as HTMLElement, onEnd: () => undefined, depth: false },
      { xr: { requestSession: async () => session } as unknown as XRSystem, createRenderer: () => ({ renderer, remove }) });
    const f = (tracked: boolean) => frame({
      detectedPlanes: new Set([plane]),
      getPose: (space: { id: string }) => ({ transform: { matrix: space.id === "a" ? moved : planeMatrix } }),
      createAnchor, trackedAnchors: new Set(tracked ? [anchor] : []),
    });
    renderer.loop()!(0, f(true));
    const id = h.surfaces()[0].id;
    const p = h.anchorAt(poseMatrix([0.1, 0.75, -1], 0), id);
    renderer.loop()!(16, f(true));
    const anchorId = await p;
    expect(anchorId).toBeTruthy();
    const [pose, space] = createAnchor.mock.calls[0] as unknown as [{ position: { x: number; y: number; z: number } }, unknown];
    expect(space).toBe(plane.planeSpace); // attached to the real plane
    expect(pose.position.x).toBeCloseTo(0.1); // expressed relative to the plane
    expect(pose.position.y).toBeCloseTo(0);
    renderer.loop()!(32, f(true));
    expect(h.anchorPose(anchorId!)).toEqual({ matrix: moved, tracked: true });
    renderer.loop()!(48, f(false));
    expect(h.anchorPose(anchorId!)?.tracked).toBe(false); // keeps the last pose, flags lost tracking
    expect(summarizeSession(h.facts()).anchors.status).toBe("active");
    h.end();
    await Promise.resolve();
    expect(anchor.delete).toHaveBeenCalled();
  });

  it("without anchor support, placement stays session-local (anchorAt resolves null)", async () => {
    const { session } = fakeSession({ features: ["hit-test"] });
    const { renderer, remove } = fakeRenderer();
    const h = await startXr({ overlay: {} as HTMLElement, onEnd: () => undefined, depth: false },
      { xr: { requestSession: async () => session } as unknown as XRSystem, createRenderer: () => ({ renderer, remove }) });
    const p = h.anchorAt(I);
    renderer.loop()!(0, frame());
    expect(await p).toBeNull();
    expect(summarizeSession(h.facts()).anchors.status).toBe("unavailable");
  });

  it("samples CPU depth only around the placement volume and at a bounded rate", async () => {
    const { session } = fakeSession({ depthUsage: "cpu-optimized", features: ["hit-test", "depth-sensing"] });
    const { renderer, remove } = fakeRenderer();
    let t = 0;
    const reads = vi.fn((u: number, v: number) => 1.4 / Math.max(0.01, v)); // a floor-like gradient
    const getDepthInformation = vi.fn(() => ({ getDepthInMeters: reads }));
    const h = await startXr({ overlay: {} as HTMLElement, onEnd: () => undefined },
      { xr: { requestSession: async () => session } as unknown as XRSystem, createRenderer: () => ({ renderer, remove }), now: () => t });
    h.setDepthProbe(volumeOnHorizontal([0, 0.75, -1], 0, 0.3, 0.2, 0.25));
    for (let i = 0; i < 10; i++) {
      t = i * 50; // 10 frames over 450 ms
      renderer.loop()!(t, frame({ getDepthInformation }));
    }
    expect(getDepthInformation.mock.calls.length).toBeLessThanOrEqual(2); // every 250 ms, not every frame
    expect(reads.mock.calls.length).toBeLessThanOrEqual(2 * 256);
    expect(h.freeSpace()).not.toBeNull();
    expect(summarizeSession(h.facts())["depth-sensing"].status).toBe("active");
  });

  it("multiplies column-major matrices", () => {
    const a = poseMatrix([1, 0, 0], 0), b = poseMatrix([0, 2, 0], 0);
    expect(multiply(a, b).slice(12, 15)).toEqual([1, 2, 0]);
  });
});
