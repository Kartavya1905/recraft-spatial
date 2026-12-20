"use client";

import { useRef, useState } from "react";
import { api } from "@/lib/api";
import { useStudio } from "@/lib/store";
import { Section } from "@/components/ui";
import { useAct } from "./StudioApp";

const MAX_MB = 8;
const TYPES = ["image/jpeg", "image/png", "image/webp"];

export default function CaptureStep() {
  const { projectId, token, health, catalog, previewUrl, setPreviewUrl, setProject, setStep } = useStudio();
  const { act, busy } = useAct();
  const [file, setFile] = useState<File | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const camRef = useRef<HTMLInputElement>(null);
  const visionOk = !!health?.vision.available;

  const pick = (f: File | undefined) => {
    setLocalError(null);
    if (!f) return;
    if (!TYPES.includes(f.type)) return setLocalError("Please choose a JPEG, PNG or WebP photo. HEIC photos must be converted first.");
    if (f.size > MAX_MB * 1024 * 1024) return setLocalError(`Photos must be under ${MAX_MB} MB.`);
    setFile(f);
    setPreviewUrl(URL.createObjectURL(f));
  };

  const analyze = () =>
    file && act("Detecting objects (first run loads the model)", async () => {
      const res = await api.analyze(projectId!, token!, file);
      setProject(res.project);
      setStep("inspect");
    });

  const sample = (name: string) =>
    act(`Running live detection on sample ${name}`, async () => {
      const res = await api.analyzeSample(projectId!, token!, name);
      setPreviewUrl(null);
      sessionStorage.setItem("recraft-sample", name);
      setProject(res.project);
      setStep("inspect");
    });

  const demo = () =>
    act("Loading demo inventory", async () => {
      const p = await api.loadDemo(projectId!, token!, "desk_scene");
      setPreviewUrl(null);
      sessionStorage.removeItem("recraft-sample");
      setProject(p);
      setStep("inspect");
    });

  return (
    <div className="grid gap-8 lg:grid-cols-[1.4fr_1fr]">
      <Section eyebrow="Step 1" title="Capture your waste">
        <div
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files?.[0]); }}
          className={`card flex min-h-72 flex-col items-center justify-center gap-4 border-dashed p-6 text-center ${drag ? "border-leaf bg-leaf-soft" : ""}`}
        >
          {previewUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={previewUrl} alt="Selected photo preview" className="max-h-80 rounded-xl object-contain"
              onError={() => {
                // The browser cannot decode it, so the server would refuse it too: say so now, keep Analyze off.
                setFile(null);
                setPreviewUrl(null);
                setLocalError("This file could not be opened as a photo. It may be damaged or not really a JPEG, PNG or WebP.");
              }} />
          ) : (
            <>
              <p className="text-lg font-medium">Drop a photo of several discarded items</p>
              <p className="max-w-md text-sm text-muted">Bottles, boxes, cans, jars… Spread them out on a plain surface with good light.</p>
            </>
          )}
          <div className="flex flex-wrap justify-center gap-2">
            <button className="btn-secondary" onClick={() => fileRef.current?.click()}>Choose photo</button>
            <button className="btn-secondary" onClick={() => camRef.current?.click()}>Take photo</button>
            <button className="btn-primary" onClick={analyze} disabled={!file || !visionOk || !!busy}>
              Analyze photo
            </button>
          </div>
          <input ref={fileRef} type="file" accept={TYPES.join(",")} className="hidden" aria-label="Choose photo"
            onChange={(e) => pick(e.target.files?.[0])} />
          <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" aria-label="Take photo"
            onChange={(e) => pick(e.target.files?.[0])} />
          {localError && <p role="alert" className="text-sm text-danger">{localError}</p>}
          {!visionOk && (
            <p className="text-sm text-amber">
              The detector is not available on this server right now. You can still add items by hand or use the demo inventory.
            </p>
          )}
        </div>
        <p className="text-xs text-muted">
          Your photo is sent to the ReCraft API, processed in memory by an open-source model (OWLv2) on that server,
          and discarded. Metadata (including location) is stripped. Nothing is sent to third-party AI services.
        </p>
      </Section>

      <div className="space-y-6">
        <div className="card p-5">
          <h3 className="font-semibold">No photo handy?</h3>
          <div className="mt-4 space-y-3">
            {catalog?.samples.map((name) => (
              <button key={name} className="btn-secondary w-full justify-between" onClick={() => sample(name)}
                disabled={!visionOk || !!busy}>
                <span className="flex items-center gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={api.sampleUrl(name)} alt="" className="h-10 w-14 rounded object-cover" />
                  Live detection on sample <code className="text-xs">{name}</code>
                </span>
                <span className="text-xs text-muted">real model</span>
              </button>
            ))}
            <button className="btn-secondary w-full justify-between" onClick={demo} disabled={!!busy}>
              Load the demo inventory
              <span className="chip border border-amber/30 bg-amber-soft text-amber">demo data</span>
            </button>
            <button className="btn-ghost w-full" onClick={() => setStep("inspect")}>Add items by hand →</button>
          </div>
          <p className="mt-4 text-xs text-muted">
            The demo inventory is a fixed sample (2 bottles, a box, 2 cans, a jar and a lithium battery). It is labelled
            as demo data and is not model output. Everything after this step runs the real engine.
          </p>
        </div>
      </div>
    </div>
  );
}
