/** Typed API client. Every response is validated with zod before the UI touches it. */
import { z } from "zod";
import {
  AnalysisZ, CandidateZ, CatalogZ, HealthZ, PlacementZ, ProjectZ, RecommendationZ, RedesignZ, RejectionZ, RoomPlanZ,
  WastePlanZ, type RoomScan, type Surface,
} from "./schemas";

export const API_BASE = (process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8600").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

async function call<T>(schema: z.ZodType<T>, path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.token) headers.set("X-Project-Token", init.token);
  if (init.body && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");
  let res: Response;
  const ms = init.body instanceof FormData ? 180_000 : 90_000;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    res = await fetch(`${API_BASE}${path}`, { ...init, headers, cache: "no-store", signal: init.signal ?? ctl.signal });
  } catch {
    if (ctl.signal.aborted) throw new ApiError(0, "TIMEOUT", "The ReCraft API took too long to answer. Please try again.");
    throw new ApiError(0, "NETWORK", "Cannot reach the ReCraft API. Check your connection and try again.");
  } finally {
    clearTimeout(timer);
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(res.status, err?.code ?? "HTTP_ERROR", err?.message ?? `Request failed (${res.status}).`);
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    console.error("Response validation failed", path, parsed.error.issues.slice(0, 3));
    throw new ApiError(res.status, "BAD_RESPONSE", "The server returned an unexpected response.");
  }
  return parsed.data;
}

const json = (b: unknown) => JSON.stringify(b);

export const api = {
  health: () => call(HealthZ, "/api/v1/health"),
  catalog: () => call(CatalogZ, "/api/v1/catalog"),
  createProject: () =>
    call(z.object({ project_id: z.string(), token: z.string(), project: ProjectZ }), "/api/v1/projects", { method: "POST" }),
  getProject: (id: string, token: string) => call(ProjectZ, `/api/v1/projects/${id}`, { token }),
  putContext: (id: string, token: string, body: {
    goal?: string; tools?: string[]; supplies?: string[]; jurisdiction_id?: string; surfaces?: Surface[];
    room_scan?: RoomScan;
  }) => call(ProjectZ, `/api/v1/projects/${id}/context`, { method: "PUT", token, body: json(body) }),
  patchInventory: (id: string, token: string, operations: unknown[]) =>
    call(ProjectZ, `/api/v1/projects/${id}/inventory`, { method: "PATCH", token, body: json({ operations }) }),
  loadDemo: (id: string, token: string, scenario_id: string) =>
    call(ProjectZ, `/api/v1/projects/${id}/demo-scenario`, { method: "POST", token, body: json({ scenario_id }) }),
  analyze: (id: string, token: string, file: File) => {
    const fd = new FormData();
    fd.append("image", file);
    return call(z.object({ analysis: AnalysisZ, project: ProjectZ }), `/api/v1/projects/${id}/analyze`,
      { method: "POST", token, body: fd });
  },
  analyzeSample: (id: string, token: string, sample: string) =>
    call(z.object({ analysis: AnalysisZ, project: ProjectZ }), `/api/v1/projects/${id}/analyze-sample`,
      { method: "POST", token, body: json({ sample }) }),
  generate: (id: string, token: string, surface_id?: string) =>
    call(z.object({ plan_version: z.number(), candidates: z.array(CandidateZ), rejections: z.array(RejectionZ),
      constraint_surface_id: z.string().nullable() }), `/api/v1/projects/${id}/designs/generate`,
      { method: "POST", token, body: json(surface_id ? { surface_id } : {}) }),
  select: (id: string, token: string, did: string) =>
    call(ProjectZ, `/api/v1/projects/${id}/designs/${did}/select`, { method: "POST", token }),
  evaluateFit: (id: string, token: string, did: string, surface_id: string) =>
    call(z.object({ evaluation: PlacementZ, ranking: z.array(PlacementZ) }),
      `/api/v1/projects/${id}/designs/${did}/evaluate-fit`, { method: "POST", token, body: json({ surface_id }) }),
  redesign: (id: string, token: string, did: string, surface_id: string) =>
    call(RedesignZ, `/api/v1/projects/${id}/designs/${did}/redesign`, { method: "POST", token, body: json({ surface_id }) }),
  // Live AR: check / redesign against a surface measured in the current AR session (not saved unless the user asks).
  evaluateFitConstraint: (id: string, token: string, did: string, constraint: Surface) =>
    call(z.object({ evaluation: PlacementZ, ranking: z.array(PlacementZ) }),
      `/api/v1/projects/${id}/designs/${did}/evaluate-fit`, { method: "POST", token, body: json({ constraint }) }),
  redesignConstraint: (id: string, token: string, did: string, constraint: Surface) =>
    call(RedesignZ, `/api/v1/projects/${id}/designs/${did}/redesign`, { method: "POST", token, body: json({ constraint }) }),
  restyle: (id: string, token: string, did: string, finish: string) =>
    call(CandidateZ, `/api/v1/projects/${id}/designs/${did}/restyle`, { method: "POST", token, body: json({ finish }) }),
  recommendPlacement: (id: string, token: string, did: string) =>
    call(z.array(RecommendationZ), `/api/v1/projects/${id}/designs/${did}/recommend-placement`, { method: "POST", token }),
  roomPlan: (id: string, token: string, goal?: string) =>
    call(RoomPlanZ, `/api/v1/projects/${id}/room-plan`, { method: "POST", token, body: json(goal ? { goal } : {}) }),
  wastePlan: (id: string, token: string) => call(WastePlanZ, `/api/v1/projects/${id}/waste-plan`, { method: "POST", token }),
  confirmBuild: (id: string, token: string, design_id: string, note?: string) =>
    call(ProjectZ, `/api/v1/projects/${id}/confirm-build`, { method: "POST", token, body: json({ design_id, note }) }),
  evaluation: () => call(z.record(z.string(), z.unknown()), "/api/v1/evaluation/summary"),
  sampleUrl: (name: string) => `${API_BASE}/api/v1/demo/samples/${encodeURIComponent(name)}`,
};
