/** Client state: the current project (server is the source of truth) plus UI navigation. */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Candidate, Catalog, Health, Project, Rejection, RoomPlan } from "./schemas";

export const STEPS = ["capture", "inspect", "room", "design", "place", "build", "sort"] as const;
export type Step = (typeof STEPS)[number];

type State = {
  projectId: string | null;
  token: string | null;
  step: Step;
  project: Project | null;
  catalog: Catalog | null;
  health: Health | null;
  candidates: Candidate[];
  rejections: Rejection[];
  roomPlan: RoomPlan | null;
  activeSurfaceId: string | null;
  previewUrl: string | null; // object URL of the user's photo (never uploaded except for analysis)
  setSession: (id: string, token: string) => void;
  setProject: (p: Project) => void;
  setStep: (s: Step) => void;
  setCatalog: (c: Catalog) => void;
  setHealth: (h: Health | null) => void;
  setCandidates: (c: Candidate[], r: Rejection[]) => void;
  setRoomPlan: (p: RoomPlan | null) => void;
  setActiveSurface: (id: string | null) => void;
  setPreviewUrl: (u: string | null) => void;
  reset: () => void;
};

export const useStudio = create<State>()(
  persist(
    (set, get) => ({
      projectId: null,
      token: null,
      step: "capture",
      project: null,
      catalog: null,
      health: null,
      candidates: [],
      rejections: [],
      roomPlan: null,
      activeSurfaceId: null,
      previewUrl: null,
      setSession: (projectId, token) => set({ projectId, token }),
      setProject: (project) => set({ project }),
      setStep: (step) => set({ step }),
      setCatalog: (catalog) => set({ catalog }),
      setHealth: (health) => set({ health }),
      setCandidates: (candidates, rejections) => set({ candidates, rejections }),
      setRoomPlan: (roomPlan) => set({ roomPlan }),
      setActiveSurface: (activeSurfaceId) => set({ activeSurfaceId }),
      setPreviewUrl: (previewUrl) => {
        const old = get().previewUrl;
        if (old && old !== previewUrl) URL.revokeObjectURL(old);
        set({ previewUrl });
      },
      reset: () => {
        const old = get().previewUrl;
        if (old) URL.revokeObjectURL(old);
        set({ projectId: null, token: null, step: "capture", project: null, candidates: [], rejections: [], roomPlan: null,
          activeSurfaceId: null, previewUrl: null });
      },
    }),
    {
      name: "recraft-studio",
      // Only the session handle and navigation are persisted; data is re-fetched from the API.
      partialize: (s) => ({ projectId: s.projectId, token: s.token, step: s.step, activeSurfaceId: s.activeSurfaceId }),
    },
  ),
);

export function selectedDesign(p: Project | null): Candidate | null {
  if (!p?.selected_design_id) return null;
  const d = p.designs[p.selected_design_id];
  return d && d.status === "current" ? d : null;
}
