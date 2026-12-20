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

  const [attempt, setAttempt] = useState(0);
  const [waking, setWaking] = useState(false);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const st = useStudio.getState();
      setBooting(true);
      setError(null);
      try {
        // The free API server sleeps when idle; give it up to ~75 s to wake before giving up.
        let catalog = null;
        for (let i = 0; !catalog; i++) {
          try {
            catalog = await api.catalog();
          } catch (e) {
            const transient = e instanceof ApiError && (e.status === 0 || e.status === 429 || e.status >= 500);
            if (!transient || i >= 5 || cancelled) throw e;
            setWaking(true);
            await new Promise((r) => setTimeout(r, 5000 + i * 5000));
          }
        }
        const health = await api.health().catch(() => null);
        if (cancelled) return;
        st.setHealth(health);
        st.setCatalog(catalog);
        let project = null;
        if (st.projectId && st.token) {
          // Only a project the server no longer has (404) is replaced. Any other failure keeps it and shows Retry.
          project = await api.getProject(st.projectId, st.token).catch((e) => {
            if (e instanceof ApiError && e.status === 404) return null;
            throw e;
          });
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
        if (!cancelled) {
          setBooting(false);
          setWaking(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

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
            booting ? (
              <Spinner label={waking ? "Waking the ReCraft API (free server; this can take up to a minute)" : "Connecting to the ReCraft API"} />
            ) : (
              <div className="card space-y-3 p-6 text-sm" data-testid="boot-failed">
                <p>The studio could not reach the ReCraft API. Your saved project, if any, is kept on this device and will load
                  once the server answers.</p>
                <button className="btn-primary min-h-11" onClick={() => setAttempt((a) => a + 1)}>Try again</button>
              </div>
            )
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
