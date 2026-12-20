"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import type { Candidate, Recommendation } from "@/lib/schemas";
import { useStudio } from "@/lib/store";
import { exportGlb } from "@/lib/geometry";
import { fmtCm } from "@/lib/units";
import { Section, Spinner } from "@/components/ui";
import { useAct } from "./StudioApp";
import { blockers, isReady } from "@/lib/readiness";

const DesignViewer = dynamic(() => import("@/components/three/DesignViewer"), {
  ssr: false, loading: () => <div className="flex h-[380px] items-center justify-center"><Spinner label="Loading 3D" /></div>,
});

function ScoreBar({ c }: { c: Candidate }) {
  const parts = [
    ["Reuse", c.score.reuse], ["No purchases", c.score.purchases], ["Goal match", c.score.goal_match],
    ["Simplicity", c.score.simplicity],
  ] as const;
  return (
    <div className="grid grid-cols-4 gap-2">
      {parts.map(([k, v]) => (
        <div key={k}>
          <div className="h-1.5 overflow-hidden rounded-full bg-paper"><div className="h-full bg-leaf" style={{ width: `${v * 100}%` }} /></div>
          <div className="mt-1 text-[10px] text-muted">{k}</div>
        </div>
      ))}
    </div>
  );
}

export function MaterialTable({ c }: { c: Candidate }) {
  return (
    <table className="w-full text-left text-xs">
      <thead className="text-muted">
        <tr><th className="py-1 font-medium">Item</th><th className="font-medium">Available</th><th className="font-medium">Used</th><th className="font-medium">Left</th></tr>
      </thead>
      <tbody>
        {c.allocation.map((r) => (
          <tr key={r.item_id} className="border-t border-line">
            <td className="py-1">{r.display_name} <span className="font-mono text-muted">{r.item_id}</span></td>
            <td>{r.available_quantity}</td>
            <td className={r.allocated_quantity ? "font-semibold text-leaf" : ""}>{r.allocated_quantity}</td>
            <td>{r.remaining_quantity}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function DesignStep() {
  const s = useStudio();
  const { act, busy } = useAct();
  const p = s.project!;
  const cat = s.catalog;
  const plan = s.roomPlan && s.roomPlan.entries.every((e) => p.designs[e.design.design_id]?.status === "current") ? s.roomPlan : null;
  // Saved designs, best first: the plan's current versions (restyles included) plus other generated
  // designs, leaving out any design a restyle replaced.
  const stored = useMemo(() => {
    const current = (d: Candidate | undefined): d is Candidate => !!d && d.status === "current";
    const base = (plan?.entries.map((e) => p.designs[e.design.design_id]) ?? []).filter(current);
    const replaced = new Set<string>();
    for (const d of base) {
      for (let id = d.parent_design_id; id && !replaced.has(id); id = p.designs[id]?.parent_design_id ?? null) replaced.add(id);
    }
    const seen = new Set(base.map((d) => d.design_id));
    const others = p.design_order.map((id) => p.designs[id])
      .filter((d): d is Candidate => current(d) && d.origin === "generated" && !seen.has(d.design_id) && !replaced.has(d.design_id));
    return [...base, ...others].sort((a, b) => b.score.total - a.score.total);
  }, [p, plan]);
  const [view, setView] = useState<"room" | "all">(plan ? "room" : "all");
  const showPlan = view === "room" && !!plan;
  const spots = new Map<string, Recommendation | null>(plan?.entries.map((e) => [e.design.design_id, e.best]) ?? []);
  const generated = s.candidates.filter((c) => p.designs[c.design_id]?.status === "current").length ? s.candidates : stored;
  const candidates = showPlan ? plan!.entries.map((e) => e.design) : generated;
  const [previewId, setPreviewId] = useState<string | null>(p.selected_design_id ?? null);
  const preview = candidates.find((c) => c.design_id === previewId) ?? candidates[0] ?? null;
  const stale = Object.values(p.designs).some((d) => d.status === "stale") && candidates.length === 0;
  const readyCount = p.inventory.filter(isReady).length;
  // On a phone the results render below the goal and tool pickers: bring them into view after each run.
  const [jump, setJump] = useState(0);
  useEffect(() => {
    if (jump) document.getElementById("design-results")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [jump]);
  const waiting = blockers(p.inventory);
  // Item-level reasons (an item left out) first: they say what the user can fix.
  const reasons = [...s.rejections].sort((a, b) => Number(b.recipe_type === "*") - Number(a.recipe_type === "*"));
  const itemReasons = reasons.filter((r) => r.recipe_type === "*");

  // Optimistic: the checkbox or menu changes at once; the server's answer replaces it, a failure restores it.
  const saveCtx = (body: Parameters<typeof api.putContext>[2]) => {
    const prev = s.project!;
    s.setProject({ ...prev, ...body } as typeof prev);
    return act("Saving preferences", async () => {
      try {
        s.setProject(await api.putContext(s.projectId!, s.token!, body));
      } catch (e) {
        s.setProject(prev);
        throw e;
      }
    });
  };
  const toggle = (list: string[], k: string) => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k]);

  const roomPlan = () =>
    act("Finding the best decorations for your room", async () => {
      const res = await api.roomPlan(s.projectId!, s.token!);
      s.setRoomPlan(res);
      s.setCandidates(s.candidates, res.rejections);
      s.setProject(await api.getProject(s.projectId!, s.token!));
      setView("room");
      setPreviewId(res.entries[0]?.design.design_id ?? null);
      setJump((j) => j + 1);
    });

  const restyle = (c: Candidate, finish: string) =>
    act("Applying the finish", async () => {
      const n = await api.restyle(s.projectId!, s.token!, c.design_id, finish);
      if (plan) {
        s.setRoomPlan({ ...plan, entries: plan.entries.map((e) => (e.design.design_id === c.design_id
          ? { ...e, design: n, best: e.best ? { ...e.best, design_id: n.design_id } : null } : e)) });
      }
      s.setCandidates(s.candidates.map((x) => (x.design_id === c.design_id ? n : x)), s.rejections);
      s.setProject(await api.getProject(s.projectId!, s.token!));
      setPreviewId(n.design_id);
    });

  const generate = () =>
    act("Compiling designs from your inventory", async () => {
      const res = await api.generate(s.projectId!, s.token!);
      s.setCandidates(res.candidates, res.rejections);
      setView("all");
      s.setProject(await api.getProject(s.projectId!, s.token!));
      setPreviewId(res.candidates[0]?.design_id ?? null);
      setJump((j) => j + 1);
    });

  const choose = (c: Candidate) =>
    act("Selecting design", async () => {
      s.setProject(await api.select(s.projectId!, s.token!, c.design_id));
      s.setStep("place");
    });

  const download = (c: Candidate) =>
    act("Exporting GLB", async () => {
      const blob = await exportGlb(c.spec);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${c.recipe_type}-${c.design_id}.glb`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });

  return (
    <div className="space-y-6">
      <Section eyebrow="Step 4" title="Design from what you have"
        actions={<div className="flex flex-wrap gap-2">
          {p.surfaces.length > 0 && <button className="btn-primary" onClick={roomPlan} disabled={!!busy} data-testid="room-plan">Best decorations for my room</button>}
          <button className={p.surfaces.length > 0 ? "btn-secondary" : "btn-primary"} onClick={generate} disabled={!!busy}>Generate all designs</button>
        </div>}>
        <div className="card grid gap-5 p-5 md:grid-cols-3">
          <label>
            <span className="label">Goal</span>
            <select className="input" value={p.goal} onChange={(e) => saveCtx({ goal: e.target.value })} disabled={!!busy}>
              {cat?.goals.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
            </select>
          </label>
          <fieldset>
            <legend className="label">Tools you have</legend>
            <div className="flex flex-wrap gap-2">
              {cat?.tools.map((t) => (
                <label key={t.key} className="flex items-center gap-1.5 rounded-lg border border-line px-2 py-1 text-xs">
                  <input type="checkbox" checked={p.tools.includes(t.key)} disabled={!!busy}
                    onChange={() => saveCtx({ tools: toggle(p.tools, t.key) })} />{t.label}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="label">Supplies you already own</legend>
            <div className="flex flex-wrap gap-2">
              {cat?.supplies.map((t) => (
                <label key={t.key} className="flex items-center gap-1.5 rounded-lg border border-line px-2 py-1 text-xs">
                  <input type="checkbox" checked={p.supplies.includes(t.key)} disabled={!!busy}
                    onChange={() => saveCtx({ supplies: toggle(p.supplies, t.key) })} />{t.label}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
        {plan && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <div className="inline-flex rounded-full border border-line p-0.5">
              <button className={`rounded-full px-3 py-1 ${showPlan ? "bg-ink text-white" : ""}`} onClick={() => setView("room")}>For my room</button>
              <button className={`rounded-full px-3 py-1 ${!showPlan ? "bg-ink text-white" : ""}`} onClick={() => setView("all")}>All designs</button>
            </div>
            {showPlan && <span className="text-muted">{plan.message} Ranked by design score and how well each spot suits it.</span>}
          </div>
        )}
        {stale && <p className="text-sm text-amber">Your inventory or preferences changed. Previous designs are out of date; generate again.</p>}
      </Section>

      <div id="design-results" className="scroll-mt-20" aria-hidden />
      {readyCount === 0 && (
        <div className="card border-amber/40 bg-amber-soft p-5 text-sm" data-testid="not-ready">
          <p className="font-semibold">{p.inventory.length ? "No item is ready for designs yet." : "Your inventory is empty."}</p>
          {waiting.length > 0 ? (
            <ul className="mt-2 space-y-1">{waiting.map((w) => <li key={w.id}>• {w.text}</li>)}</ul>
          ) : (
            <p className="mt-1">Photograph your waste or add an item first.</p>
          )}
          <button className="btn-primary mt-3 min-h-11" onClick={() => s.setStep(p.inventory.length ? "inspect" : "capture")}>
            {p.inventory.length ? "Confirm items in Inspect" : "Go to Capture"}
          </button>
        </div>
      )}
      {readyCount > 0 && waiting.length > 0 && candidates.length > 0 && (
        <p className="text-xs text-muted">{waiting.length} other {waiting.length === 1 ? "item is" : "items are"} not used yet
          because {waiting.length === 1 ? "it is" : "they are"} not confirmed. See Inspect.</p>
      )}

      {candidates.length > 0 && preview && (
        <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
          <div className="space-y-3">
            {candidates.map((c, i) => (
              <button key={c.design_id} onClick={() => setPreviewId(c.design_id)} data-testid="candidate"
                className={`card block w-full p-4 text-left transition-shadow hover:shadow-md ${preview.design_id === c.design_id ? "ring-2 ring-leaf" : ""}`}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs text-muted">#{i + 1} · {c.recipe_name} · {c.mount === "wall" ? "hangs on a wall" : "stands on a surface"}</div>
                    <div className="font-semibold">{c.name}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-xl font-semibold tracking-tight">{c.score.total.toFixed(0)}</div>
                    <div className="text-[10px] uppercase text-muted">score</div>
                  </div>
                </div>
                <p className="mt-1 text-sm text-muted">{c.description}</p>
                <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
                  <span className="chip bg-paper text-ink">{fmtCm(c.spec.dimensions_cm.width)} × {fmtCm(c.spec.dimensions_cm.depth)} × {fmtCm(c.spec.dimensions_cm.height)}</span>
                  <span className="chip bg-leaf-soft text-leaf">{((n) => `${n} ${n === 1 ? "item" : "items"} reused`)(c.allocation.reduce((a, r) => a + r.allocated_quantity, 0))}</span>
                  {c.zero_buy ? <span className="chip bg-leaf-soft text-leaf">Zero-buy</span>
                    : <span className="chip bg-amber-soft text-amber">Needs: {c.additional_materials.filter((m) => !m.owned).map((m) => m.name).join(", ")}</span>}
                </div>
                {showPlan && (
                  <div className={`mt-2 text-xs ${spots.get(c.design_id) ? "text-leaf" : "text-amber"}`}>
                    {spots.get(c.design_id)
                      ? `📍 Best spot: ${spots.get(c.design_id)!.surface_name}${spots.get(c.design_id)!.anchor?.mount_height_cm ? `, centred ${spots.get(c.design_id)!.anchor!.mount_height_cm!.toFixed(0)} cm up` : ""} (${spots.get(c.design_id)!.score.toFixed(0)}/100)`
                      : "No captured spot fits this one yet"}
                  </div>
                )}
                <div className="mt-3"><ScoreBar c={c} /></div>
              </button>
            ))}
          </div>
          <div className="space-y-4 lg:sticky lg:top-20 lg:self-start">
            <DesignViewer spec={preview.spec} />
            <div className="card space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-lg font-semibold">{preview.name}</h3>
                <div className="flex gap-2">
                  <button className="btn-secondary" onClick={() => download(preview)}>Download GLB</button>
                  <button className="btn-primary" onClick={() => choose(preview)} disabled={!!busy}>Use this design →</button>
                </div>
              </div>
              <p className="text-sm text-muted">{preview.expected_use}</p>
              {(cat?.finishes.length ?? 0) > 0 && (
                <div>
                  <span className="label">Finish (decorate it)</span>
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Finish">
                    {cat!.finishes.map((f) => (
                      <button key={f.key} onClick={() => preview.finish !== f.key && restyle(preview, f.key)} disabled={!!busy}
                        aria-pressed={preview.finish === f.key} data-testid={`finish-${f.key}`}
                        className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${preview.finish === f.key ? "border-leaf bg-leaf-soft text-leaf" : "border-line"}`}>
                        <span className="h-3 w-3 rounded-full border border-line" style={{ background: f.color ?? (f.key === "twine" ? "#c8a96e" : "#f3efe6") }} />
                        {f.name}
                      </button>
                    ))}
                  </div>
                  <p className="mt-1 text-[11px] text-muted">Paint and twine are extra supplies (listed below if you do not own them).</p>
                </div>
              )}
              <MaterialTable c={preview} />
              <div className="text-xs text-muted">
                Tools: {preview.tools_required.map((t) => cat?.tools.find((x) => x.key === t)?.label ?? t).join(", ") || "none"} ·{" "}
                {preview.spec.parts.length} parts · spec v{preview.spec.spec_version}
              </div>
              {preview.safety_notes.map((n) => <p key={n} className="text-xs text-amber">⚠ {n}</p>)}
            </div>
          </div>
        </div>
      )}

      {candidates.length === 0 && !busy && s.rejections.length > 0 && (
        <div className="card border-danger/30 p-5 text-sm" data-testid="no-designs">
          <p className="font-semibold">No design could be built{showPlan ? " for your room" : ""}. Here is why:</p>
          {itemReasons.length > 0 && (
            <ul className="mt-2 space-y-1">
              {itemReasons.map((r, i) => <li key={i}>• {r.message} <span className="font-mono text-[10px] text-muted">{r.reason_code}</span></li>)}
            </ul>
          )}
          {reasons.some((r) => r.reason_code === "MISSING_TOOL") && (
            <p className="mt-2">Some designs need a tool you have not ticked above (for example scissors).</p>
          )}
          {reasons.some((r) => r.reason_code === "SPATIAL_FIT") && (
            <p className="mt-2">Some designs are too large for the chosen surface.</p>
          )}
        </div>
      )}
      {s.rejections.length > itemReasons.length && (
        <details className="card p-4" open={candidates.length === 0}>
          <summary className="cursor-pointer text-sm font-medium">
            {candidates.length ? "Why other designs were rejected" : "Every design idea and why it could not be built"} ({s.rejections.length - itemReasons.length})
          </summary>
          <ul className="mt-3 space-y-1 text-sm text-muted">
            {reasons.filter((r) => r.recipe_type !== "*").map((r, i) => (
              <li key={i}><span className="font-mono text-xs">{r.reason_code}</span> · {r.message}</li>
            ))}
          </ul>
        </details>
      )}
      {candidates.length > 0 && itemReasons.length > 0 && (
        <ul className="space-y-1 text-xs text-muted">
          {itemReasons.map((r, i) => <li key={i}>ℹ {r.message}</li>)}
        </ul>
      )}
      {candidates.length === 0 && !busy && s.rejections.length === 0 && readyCount > 0 && (
        <div className="card p-6 text-sm text-muted">
          Press <strong>Generate all designs</strong>. Only items marked <em>Reusable</em> with a confirmed size are used.
        </div>
      )}
    </div>
  );
}
