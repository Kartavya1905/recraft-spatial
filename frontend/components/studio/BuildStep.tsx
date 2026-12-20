"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { api } from "@/lib/api";
import { selectedDesign, useStudio } from "@/lib/store";
import { Section } from "@/components/ui";
import { MaterialTable } from "./DesignStep";
import { useAct } from "./StudioApp";

const DesignViewer = dynamic(() => import("@/components/three/DesignViewer"), { ssr: false });

export default function BuildStep() {
  const s = useStudio();
  const { act, busy } = useAct();
  const p = s.project!;
  const d = selectedDesign(p);
  const [note, setNote] = useState("");
  const [done, setDone] = useState<number[]>([]);
  if (!d) {
    return (
      <Section eyebrow="Step 6" title="Build it">
        <div className="card p-6 text-sm text-muted">Select a design first.</div>
      </Section>
    );
  }
  const confirmed = p.builds.find((b) => b.design_id === d.design_id);
  const tools = d.tools_required.map((t) => s.catalog?.tools.find((x) => x.key === t)?.label ?? t);
  const confirm = () =>
    act("Recording your build", async () => s.setProject(await api.confirmBuild(s.projectId!, s.token!, d.design_id, note || undefined)));

  return (
    <div className="space-y-6">
      <Section eyebrow="Step 6" title={`Build: ${d.name}`}
        actions={<button className="btn-primary" onClick={() => s.setStep("sort")}>Sort the leftovers →</button>}>
        <p className="text-sm text-muted">{d.description}</p>
      </Section>
      <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <div className="space-y-4">
          <ol className="space-y-2">
            {d.steps.map((st) => (
              <li key={st.n} className="card flex gap-3 p-4">
                <input type="checkbox" className="mt-1 accent-leaf" checked={done.includes(st.n)} aria-label={`Step ${st.n} done`}
                  onChange={() => setDone(done.includes(st.n) ? done.filter((x) => x !== st.n) : [...done, st.n])} />
                <div>
                  <div className={`text-sm ${done.includes(st.n) ? "text-muted line-through" : ""}`}><strong>{st.n}.</strong> {st.text}</div>
                  {st.caution && <div className="mt-1 text-xs text-amber">⚠ {st.caution}</div>}
                </div>
              </li>
            ))}
          </ol>
          <div className="card space-y-3 p-4">
            <h3 className="text-sm font-semibold">Finished it?</h3>
            {confirmed ? (
              <p className="text-sm text-leaf">✓ Build confirmed on {new Date(confirmed.confirmed_at).toLocaleString()}: {confirmed.units_reused} {confirmed.units_reused === 1 ? "item" : "items"} reused. Only builds you confirm count as reuse.</p>
            ) : (
              <>
                <textarea className="input" maxLength={280} rows={2} placeholder="Optional note (e.g. used blue paint)" value={note} onChange={(e) => setNote(e.target.value)} />
                <button className="btn-secondary" onClick={confirm} disabled={!!busy}>I built this. Count it as reused</button>
              </>
            )}
          </div>
        </div>
        <div className="space-y-4">
          <DesignViewer spec={d.spec} height={300} />
          <div className="card space-y-3 p-4 text-sm">
            <div><span className="label">Tools</span>{tools.join(", ") || "None"}</div>
            <div>
              <span className="label">Extra supplies</span>
              {d.additional_materials.length === 0 ? "None" : (
                <ul className="space-y-1">
                  {d.additional_materials.map((m) => (
                    <li key={m.key}>{m.owned ? "✓" : "🛒"} {m.name} <span className="text-xs text-muted">({m.owned ? "you have it" : "not owned"}: {m.reason})</span></li>
                  ))}
                </ul>
              )}
            </div>
            <div><span className="label">Material allocation</span><MaterialTable c={d} /></div>
            {d.safety_notes.map((n) => <p key={n} className="text-xs text-amber">⚠ {n}</p>)}
          </div>
        </div>
      </div>
    </div>
  );
}
