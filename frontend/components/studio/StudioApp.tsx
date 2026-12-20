"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { STEPS, type Step, useStudio } from "@/lib/store";
import { DemoBadge, ErrorBanner, Spinner } from "@/components/ui";
import CaptureStep from "./CaptureStep";
import InspectStep from "./InspectStep";
import RoomStep from "./RoomStep";
import DesignStep from "./DesignStep";
import PlaceStep from "./PlaceStep";
import BuildStep from "./BuildStep";
import SortStep from "./SortStep";

type Act = <T>(label: string, fn: () => Promise<T>) => Promise<T | undefined>;
const ActCtx = createContext<{ act: Act; busy: string | null }>({ act: async () => undefined, busy: null });
export const useAct = () => useContext(ActCtx);

const LABELS: Record<Step, string> = {
  capture: "Capture", inspect: "Inspect", room: "Room", design: "Design", place: "Place", build: "Build", sort: "Sort",
};

export default function StudioApp() {
  const s = useStudio();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);

  const act: Act = useCallback(async (label, fn) => {
    setBusy(label);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Something went wrong. Please try again.");
      return undefined;
    } finally {
      setBusy(null);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const st = useStudio.getState();
      try {
        const [health, catalog] = await Promise.all([api.health().catch(() => null), api.catalog()]);
        if (cancelled) return;
        st.setHealth(health);
        st.setCatalog(catalog);
        let project = null;
        if (st.projectId && st.token) {
          project = await api.getProject(st.projectId, st.token).catch(() => null);
        }
        if (!project) {
          const created = await api.createProject();
          st.setSession(created.project_id, created.token);
          st.setStep("capture");
          project = created.project;
        }
        const wantsDemo = new URLSearchParams(window.location.search).get("demo") === "1";
        if (wantsDemo && project.inventory.length === 0) {
          const { projectId, token } = useStudio.getState();
          project = await api.loadDemo(projectId!, token!, "desk_scene");
          useStudio.getState().setStep("inspect");
        }
        if (wantsDemo) window.history.replaceState(null, "", "/studio");
        if (!cancelled) useStudio.getState().setProject(project);
      } catch (e) {
        if (!cancelled) setError(e instanceof ApiError ? e.message : "Could not start the studio.");
      } finally {
        if (!cancelled) setBooting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const newProject = () =>
    act("Starting a new project", async () => {
      s.reset();
      const created = await api.createProject();
      useStudio.getState().setSession(created.project_id, created.token);
      useStudio.getState().setProject(created.project);
    });

  const p = s.project;
  const idx = STEPS.indexOf(s.step);

  return (
    <ActCtx.Provider value={{ act, busy }}>
      <div className="mx-auto max-w-6xl px-4 pb-16 pt-6 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <nav aria-label="Workflow steps" className="-mx-1 flex flex-wrap items-center gap-1">
            {STEPS.map((step, i) => (
              <button
                key={step}
                onClick={() => s.setStep(step)}
                aria-current={step === s.step ? "step" : undefined}
                className={`flex items-center gap-2 rounded-full px-3 py-1.5 text-sm transition-colors ${
                  step === s.step ? "bg-ink text-white" : i < idx ? "bg-leaf-soft text-leaf" : "text-muted hover:bg-card"
                }`}
              >
                <span className="text-xs opacity-70">{i + 1}</span>
                {LABELS[step]}
              </button>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            {p?.uses_demo_data && <DemoBadge />}
            {s.health && !s.health.vision.available && (
              <span className="chip bg-paper text-muted" title="The detector is not available on this server">Vision offline</span>
            )}
            <button className="btn-ghost text-xs" onClick={newProject} disabled={!!busy}>New project</button>
          </div>
        </div>

        <div className="mt-4 space-y-3">
          <ErrorBanner message={error} onDismiss={() => setError(null)} />
          {busy && <Spinner label={`${busy}...`} />}
        </div>

        <div className="mt-6">
          {booting || !p ? (
            booting ? <Spinner label="Connecting to the ReCraft API" /> : null
          ) : (
            <>
              {s.step === "capture" && <CaptureStep />}
              {s.step === "inspect" && <InspectStep />}
              {s.step === "room" && <RoomStep />}
              {s.step === "design" && <DesignStep />}
              {s.step === "place" && <PlaceStep />}
              {s.step === "build" && <BuildStep />}
              {s.step === "sort" && <SortStep />}
            </>
          )}
        </div>
      </div>
    </ActCtx.Provider>
  );
}
