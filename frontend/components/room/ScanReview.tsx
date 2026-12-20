"use client";

import { useState } from "react";
import type { Surface } from "@/lib/schemas";
import { CATEGORY_LABEL, sceneToSurface, type SceneSurface } from "@/lib/spatialscene";

const TYPES: Surface["surface_type"][] = ["table", "desk", "shelf", "floor", "wall"];
const pct = (c: number) => `${Math.round(c * 100)}%`;
const m2cm = (m: number) => Math.round(m * 100);

/**
 * Review what the AR scan observed before it becomes part of the room. Surfaces the scan was unsure about
 * (or could not categorise) are unticked until the user confirms a type: the scan never decides those alone.
 */
export default function ScanReview({ candidates, marked, coverageNote, onSave, onCancel }: {
  candidates: SceneSurface[]; marked: Surface[]; coverageNote: string;
  onSave: (surfaces: Surface[]) => void; onCancel: () => void;
}) {
  const [rows, setRows] = useState(() => candidates.map((c, i) => ({
    c, include: !c.needsConfirmation, type: undefined as Surface["surface_type"] | undefined,
    name: `${CATEGORY_LABEL[c.category]} ${i + 1} (scanned)`,
  })));
  const [keepMarked, setKeepMarked] = useState(true);
  const chosen = rows.filter((r) => r.include).map((r) => sceneToSurface(r.c, r.name, r.type)).filter((s): s is Surface => !!s);
  const total = chosen.length + (keepMarked ? marked.length : 0);

  return (
    <div className="space-y-3" data-testid="scan-review">
      <h3 className="font-semibold">Review what the scan found</h3>
      <p className="text-xs text-muted">{coverageNote}</p>
      {rows.length === 0 && marked.length === 0 && (
        <p className="text-sm text-muted">No usable surfaces were observed. Try again more slowly, or add surfaces by hand.</p>
      )}
      {rows.map((r, i) => {
        const wall = r.c.orientation === "vertical";
        const set = (patch: Partial<typeof r>) => setRows(rows.map((x, j) => (j === i ? { ...x, ...patch } : x)));
        const unknown = r.c.category.startsWith("unknown") && !r.type;
        return (
          <div key={r.c.id} className={`rounded-xl border p-3 text-sm ${r.include ? "border-leaf/50" : "border-line"}`}>
            <div className="flex flex-wrap items-center gap-2">
              <input type="checkbox" checked={r.include} disabled={unknown} aria-label={`Use ${r.name}`}
                onChange={(e) => set({ include: e.target.checked })} />
              <input className="input max-w-52 flex-1 py-1" value={r.name} aria-label="Surface name" onChange={(e) => set({ name: e.target.value })} />
              <select className="input w-32 py-1" aria-label={`${r.name} type`} value={r.type ?? ""}
                onChange={(e) => set({ type: (e.target.value || undefined) as Surface["surface_type"] | undefined, include: !!e.target.value || r.include })}>
                <option value="">{r.c.category.startsWith("unknown") ? "Choose type…" : `${CATEGORY_LABEL[r.c.category]} (scan)`}</option>
                {TYPES.filter((t) => wall ? t === "wall" : t !== "wall").map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <span className={`chip ${r.c.needsConfirmation ? "bg-amber-soft text-amber" : "bg-sky-soft text-ink"}`}>
                {r.c.categorySource === "semantic_label" ? "device label" : "from geometry"} · {pct(r.c.confidence)}
              </span>
            </div>
            <p className="mt-1 text-xs text-muted">
              Measured {m2cm(r.c.widthM)} × {wall ? `${m2cm(r.c.heightM)} cm (width × height)` : `${m2cm(r.c.depthM)} cm`}
              {" "}· {wall ? "bottom" : "top"} {m2cm(r.c.elevationM)} cm above the floor{r.c.sources.elevation === "ESTIMATED" ? " (estimated)" : ""}
              {" "}· ±{m2cm(r.c.uncertaintyM)} cm · {wall ? "stick-out" : "free height above"} {m2cm(wall ? r.c.depthM : r.c.heightM)} cm is a default, not measured
            </p>
            {r.c.needsConfirmation && <p className="text-xs text-amber">The scan is unsure what this is. Tick it only if you recognise it.</p>}
          </div>
        );
      })}
      {marked.length > 0 && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={keepMarked} onChange={(e) => setKeepMarked(e.target.checked)} />
          Keep {marked.length} surface{marked.length === 1 ? "" : "s"} you marked by tapping (width measured; depth and height are defaults)
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" disabled={total === 0} onClick={() => onSave([...chosen, ...(keepMarked ? marked : [])])}>
          Add {total} surface{total === 1 ? "" : "s"} to my room</button>
        <button className="btn-ghost" onClick={onCancel}>Discard scan</button>
      </div>
    </div>
  );
}
