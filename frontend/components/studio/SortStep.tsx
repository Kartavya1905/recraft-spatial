"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { WastePlan } from "@/lib/schemas";
import { useStudio } from "@/lib/store";
import { Section } from "@/components/ui";
import { useAct } from "./StudioApp";

const STATE_UI: Record<string, { label: string; cls: string }> = {
  allocated_to_design: { label: "Reused in your design", cls: "bg-leaf text-white" },
  available_for_reuse: { label: "Available for another project", cls: "bg-leaf-soft text-leaf" },
  recyclable: { label: "Recycle", cls: "bg-sky-soft text-ink" },
  compost: { label: "Compost", cls: "bg-[#efe6d4] text-[#6b4f22]" },
  donation_drop_off: { label: "Donate / drop-off", cls: "bg-sky-soft text-ink" },
  regular_waste: { label: "Trash (per local rules)", cls: "bg-paper text-ink" },
  special_disposal: { label: "Special disposal", cls: "bg-danger-soft text-danger" },
  unknown: { label: "Needs confirmation", cls: "bg-amber-soft text-amber" },
};

export default function SortStep() {
  const s = useStudio();
  const { act, busy } = useAct();
  const p = s.project!;
  const [plan, setPlan] = useState<WastePlan | null>(null);

  const [planError, setPlanError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    api.wastePlan(s.projectId!, s.token!)
      .then((res) => { if (alive) { setPlanError(null); setPlan(res); } })
      .catch((e) => alive && setPlanError(e?.message ?? "Could not build the plan."));
    return () => {
      alive = false;
    };
  }, [p.jurisdiction_id, p.selected_design_id, s.projectId, s.token, reload]);

  const setJ = (id: string) =>
    act("Saving municipality", async () => s.setProject(await api.putContext(s.projectId!, s.token!, { jurisdiction_id: id })));

  return (
    <div className="space-y-6">
      <Section eyebrow="Step 7" title="Sort what is left">
        <div className="card flex flex-wrap items-end gap-4 p-4">
          <label className="min-w-64">
            <span className="label">Municipality</span>
            <select className="input" value={p.jurisdiction_id ?? ""} onChange={(e) => setJ(e.target.value)} disabled={!!busy}>
              <option value="">Select…</option>
              {s.catalog?.jurisdictions.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
            </select>
          </label>
          <p className="max-w-xl text-xs text-muted">
            Rules come only from official municipal pages (verified {s.catalog?.jurisdictions[0]?.verified_on}). If a rule is
            missing we say so instead of guessing. We only use the city you pick, never your address.
          </p>
        </div>
      </Section>

      {planError && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-danger">
          <span>{planError}</span>
          <button className="btn-secondary min-h-11" onClick={() => { setPlanError(null); setReload((r) => r + 1); }}>Try again</button>
        </div>
      )}
      {plan && (
        <>
          <div className="flex flex-wrap gap-2">
            {Object.entries(plan.totals).map(([k, v]) => (
              <span key={k} className={`chip ${STATE_UI[k]?.cls ?? ""}`}>{v} × {STATE_UI[k]?.label ?? k}</span>
            ))}
            <span className="chip bg-paper text-muted">{plan.accounted_units}/{plan.inventory_units} items accounted for</span>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {plan.dispositions.map((d, i) => (
              <article key={`${d.item_id}-${d.state}-${i}`} className="card space-y-2 p-4" data-testid="disposition">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold">{d.quantity} × {d.display_name}</div>
                    <div className="font-mono text-xs text-muted">{d.item_id} · {d.material.replace("_", " / ")}</div>
                  </div>
                  <span className={`chip ${STATE_UI[d.state]?.cls}`}>{STATE_UI[d.state]?.label}</span>
                </div>
                {d.summary !== d.guidance?.stream_label && <p className="text-sm">{d.summary}</p>}
                {d.reuse_ideas.length > 0 && <p className="text-xs text-leaf">Could also become: {d.reuse_ideas.join(", ")}</p>}
                {d.guidance && (
                  <div className="rounded-xl bg-paper p-3 text-xs">
                    <div className="font-medium">{d.guidance.stream_label}</div>
                    <div className="mt-1 text-muted">{d.guidance.preparation}</div>
                    {d.guidance.exceptions.map((e) => <div key={e} className="mt-1 text-amber">• {e}</div>)}
                    <a className="mt-1 inline-block py-1.5 text-leaf underline" href={d.guidance.source_url} target="_blank" rel="noopener noreferrer">
                      Source: {d.guidance.source_title} (verified {d.guidance.verified_on})
                    </a>
                  </div>
                )}
              </article>
            ))}
          </div>
          {plan.authority && (
            <p className="text-xs text-muted">Unsure about an item? Contact {plan.authority}{plan.authority_contact ? <>: <a className="inline-block py-1.5 underline" href={plan.authority_contact} target="_blank" rel="noopener noreferrer">{plan.authority_contact}</a></> : "."}</p>
          )}
        </>
      )}
    </div>
  );
}
