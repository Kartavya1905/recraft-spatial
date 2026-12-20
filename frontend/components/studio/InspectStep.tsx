"use client";

import { useMemo, useState } from "react";
import { api } from "@/lib/api";
import type { Dimensions, Item } from "@/lib/schemas";
import { useStudio } from "@/lib/store";
import { ProvChip, Section, StatusChip } from "@/components/ui";
import { useAct } from "./StudioApp";
import { canQuickConfirm, isReady, quickConfirmFields, quickConfirmLabel, unlockMessage } from "@/lib/readiness";

const FLAGS: { key: string; label: string; only?: string }[] = [
  { key: "smooth_edges", label: "Edges smooth / taped", only: "metal" },
  { key: "previously_food", label: "Previously held food" },
  { key: "sharp_edges", label: "Sharp edges" },
  { key: "chemical_residue", label: "Chemical residue" },
  { key: "mold", label: "Mold" },
];

function DimsEditor({ item, onSave }: { item: Item; onSave: (d: Dimensions | null) => void }) {
  const { catalog } = useStudio();
  const { busy } = useAct(); // one save at a time per tap sequence (QA D-12); the API also serialises writes
  const typical = catalog?.labels.find((l) => l.label === item.label)?.typical_dimensions_cm ?? null;
  const shape = item.dimensions_cm?.shape ?? typical?.shape ?? "box";
  const [d, setD] = useState<Record<string, string>>(() => {
    const src = item.dimensions_cm;
    return {
      diameter: src?.diameter?.toString() ?? "", width: src?.width?.toString() ?? "",
      depth: src?.depth?.toString() ?? "", height: src?.height?.toString() ?? "",
    };
  });
  const fields = shape === "cylinder" ? ["diameter", "height"] : ["width", "depth", "height"];
  const valid = fields.every((f) => Number(d[f]) > 0 && Number(d[f]) <= 200);
  const save = () =>
    onSave({ shape, ...Object.fromEntries(fields.map((f) => [f, Number(d[f])])) } as Dimensions);
  return (
    <div>
      <span className="label">Size (cm) {item.dimensions_cm ? "" : "- not confirmed"}</span>
      <div className="flex flex-wrap items-end gap-2">
        {fields.map((f) => (
          <label key={f} className="w-20 text-xs text-muted">
            {f === "diameter" ? "Ø" : f[0].toUpperCase()}
            <input className="input mt-0.5" inputMode="decimal" value={d[f] ?? ""} aria-label={`${item.display_name} ${f} in cm`}
              onChange={(e) => setD({ ...d, [f]: e.target.value })} />
          </label>
        ))}
        <button className="btn-secondary px-3 py-2" disabled={!valid || !!busy} onClick={save}>Save size</button>
        {typical && !item.dimensions_cm && (
          <button className="btn-ghost min-h-11 px-2 py-2 text-xs" onClick={() => onSave(typical)} data-testid={`typical-${item.id}`} disabled={!!busy}
            title="Accept a typical size for this item type (you confirm it)">
            Accept approximate size ({typical.shape === "cylinder" ? `Ø${typical.diameter} × ${typical.height}` : `${typical.width} × ${typical.depth} × ${typical.height}`} cm)
          </button>
        )}
      </div>
      {typical && !item.dimensions_cm && (
        <p className="mt-1 text-[11px] text-muted">The approximate size is a typical one for this kind of item, not a measurement
          of yours. Measure yours if you can; designs are built to the size you confirm.</p>
      )}
    </div>
  );
}

/** Same-type objects are one card with a count. A batch with a different size is split off into its own card. */
function SplitSize({ item }: { item: Item }) {
  const { projectId, token, catalog, setProject } = useStudio();
  const { act, busy } = useAct();
  const [open, setOpen] = useState(false);
  const typical = catalog?.labels.find((l) => l.label === item.label)?.typical_dimensions_cm ?? null;
  const shape = item.dimensions_cm?.shape ?? typical?.shape ?? "cylinder";
  const fields = shape === "cylinder" ? ["diameter", "height"] : ["width", "depth", "height"];
  const [k, setK] = useState(1);
  const [d, setD] = useState<Record<string, string>>({});
  if (item.quantity < 2) return null;
  const valid = k >= 1 && k < item.quantity && fields.every((f) => Number(d[f]) > 0 && Number(d[f]) <= 200);
  const split = () =>
    act("Splitting size", async () => {
      setProject(await api.patchInventory(projectId!, token!, [
        { op: "update", id: item.id, fields: { quantity: item.quantity - k } },
        { op: "add", fields: { label: item.label, quantity: k, condition: item.condition, condition_flags: item.condition_flags,
          dimensions_cm: { shape, ...Object.fromEntries(fields.map((f) => [f, Number(d[f])])) } } },
      ]));
      setOpen(false);
    });
  if (!open)
    return (
      <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setOpen(true)} data-testid={`split-${item.id}`}>
        Some are a different size? Split them off
      </button>
    );
  return (
    <div className="mt-2 rounded-xl border border-line bg-paper p-3">
      <p className="text-xs text-muted">Move some of these {item.quantity} into their own card with their own size
        (e.g. 2 of 5 bottles are 1.5 L).</p>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="w-20 text-xs text-muted">How many
          <input className="input mt-0.5" type="number" min={1} max={item.quantity - 1} value={k}
            aria-label={`${item.id} split count`} onChange={(e) => setK(Number(e.target.value) || 1)} />
        </label>
        {fields.map((f) => (
          <label key={f} className="w-20 text-xs text-muted">
            {f === "diameter" ? "Ø cm" : `${f[0].toUpperCase()} cm`}
            <input className="input mt-0.5" inputMode="decimal" value={d[f] ?? ""} aria-label={`${item.id} split ${f}`}
              onChange={(e) => setD({ ...d, [f]: e.target.value })} />
          </label>
        ))}
        <button className="btn-secondary px-3 py-2" disabled={!valid || !!busy} onClick={split}>Split off {k}</button>
        <button className="btn-ghost px-2 py-2 text-xs" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </div>
  );
}

function ItemCard({ item, highlighted, onHover }: { item: Item; highlighted: boolean; onHover: (id: string | null) => void }) {
  const { projectId, token, catalog, setProject } = useStudio();
  const { act, busy } = useAct();
  const patch = (fields: Record<string, unknown>, label = "Saving") =>
    act(label, async () => setProject(await api.patchInventory(projectId!, token!, [{ op: "update", id: item.id, fields }])));
  const remove = () =>
    act("Removing", async () => setProject(await api.patchInventory(projectId!, token!, [{ op: "remove", id: item.id }])));
  const toggleFlag = (k: string) => {
    const set = new Set(item.condition_flags);
    if (set.has(k)) set.delete(k);
    else set.add(k);
    patch({ condition_flags: [...set] });
  };
  return (
    <article
      className={`card p-4 transition-shadow ${highlighted ? "ring-2 ring-leaf" : ""}`}
      onMouseEnter={() => onHover(item.id)} onMouseLeave={() => onHover(null)} data-testid={`item-${item.id}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs text-muted">{item.id}</span>
            <h3 className="font-semibold">{item.display_name}</h3>
            {item.quantity > 1 && (
              <span className="chip bg-sky-soft text-ink" data-testid={`count-${item.id}`}>× {item.quantity}</span>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
            <span>{item.source === "vision_model" ? "detected" : item.source === "demo_fixture" ? "demo" : "added by you"}</span>
            {item.confidence != null && <span>· confidence {(item.confidence * 100).toFixed(0)}%</span>}
            {item.instance_bboxes.length > 1 && <span>· {item.instance_bboxes.length} found in the photo</span>}
            <span>· label</span><ProvChip value={item.provenance.label} />
            <span>· size</span><ProvChip value={item.provenance.dimensions} />
          </div>
        </div>
        <StatusChip status={item.reuse_status} />
      </div>

      {!isReady(item) && unlockMessage(item) && (
        <div className={`mt-3 rounded-xl border p-3 text-sm ${item.reuse_status === "blocked" ? "border-danger/40 bg-danger-soft text-danger" : "border-amber/40 bg-amber-soft"}`}
          data-testid={`unlock-${item.id}`}>
          <p>{unlockMessage(item)}</p>
          {canQuickConfirm(item) && (
            <button className="btn-primary mt-2 min-h-11 w-full text-sm sm:w-auto" disabled={!!busy} data-testid={`quick-confirm-${item.id}`}
              onClick={() => patch(quickConfirmFields(item), "Confirming")}>
              {quickConfirmLabel(item)}
            </button>
          )}
        </div>
      )}

      <div className="mt-4 grid gap-3 sm:grid-cols-4">
        <label className="sm:col-span-2">
          <span className="label">What is it?</span>
          <select className="input" value={item.label} disabled={!!busy} aria-label={`${item.id} type`}
            onChange={(e) => patch({ label: e.target.value })}>
            {catalog?.labels.map((l) => <option key={l.label} value={l.label}>{l.display_name}</option>)}
          </select>
        </label>
        <label>
          <span className="label">Material</span>
          <select className="input" value={item.material} disabled={!!busy} aria-label={`${item.id} material`}
            onChange={(e) => patch({ material: e.target.value })}>
            {catalog?.materials.map((m) => <option key={m} value={m}>{m.replace("_", " / ")}</option>)}
          </select>
        </label>
        <div>
          <span className="label">How many</span>
          <div className="flex items-center gap-1">
            <button className="btn-secondary h-9 w-9 p-0" aria-label={`Remove one ${item.display_name}`}
              disabled={!!busy || item.quantity <= 1} onClick={() => patch({ quantity: item.quantity - 1 }, "Updating count")}>−</button>
            <span className="w-8 text-center font-semibold tabular-nums" aria-label={`${item.id} quantity`}>{item.quantity}</span>
            <button className="btn-secondary h-9 w-9 p-0" aria-label={`Add one ${item.display_name}`}
              disabled={!!busy || item.quantity >= 50} onClick={() => patch({ quantity: item.quantity + 1 }, "Updating count")}>+</button>
          </div>
        </div>
        <label className="sm:col-span-2">
          <span className="label">Condition</span>
          <select className="input" value={item.condition} disabled={!!busy} aria-label={`${item.id} condition`}
            onChange={(e) => patch({ condition: e.target.value })}>
            <option value="unknown">Not checked</option>
            <option value="clean">Clean &amp; dry</option>
            <option value="dirty">Dirty</option>
            <option value="damaged">Damaged</option>
          </select>
        </label>
        <div className="sm:col-span-4">
          <DimsEditor key={JSON.stringify(item.dimensions_cm)} item={item} onSave={(d) => patch(d ? { dimensions_cm: d } : { clear_dimensions: true }, "Saving size")} />
          <SplitSize item={item} />
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {FLAGS.filter((f) => !f.only || f.only === item.material).map((f) => (
          <label key={f.key} className="flex items-center gap-1.5 rounded-lg border border-line px-2 py-1 text-xs">
            <input type="checkbox" checked={item.condition_flags.includes(f.key)} disabled={!!busy}
              onChange={() => toggleFlag(f.key)} />
            {f.label}
          </label>
        ))}
      </div>

      {item.safety_flags.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs">
          {item.safety_flags.map((f) => (
            <li key={f.code} className={f.severity === "block" ? "text-danger" : f.severity === "confirm" ? "text-amber" : "text-muted"}>
              {f.severity === "block" ? "⛔" : f.severity === "confirm" ? "⚠" : "ℹ"} {f.message}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {(item.provenance.label === "model_predicted" || item.provenance.material === "model_predicted") && (
          <button className="btn-secondary px-3 py-1.5 text-xs" onClick={() => patch({ confirm: true }, "Confirming")}>
            Confirm detection
          </button>
        )}
        <button className="btn-ghost px-3 py-1.5 text-xs text-danger" onClick={remove}>Remove (false detection)</button>
      </div>
    </article>
  );
}

function AddItem() {
  const { projectId, token, catalog, setProject } = useStudio();
  const { act, busy } = useAct();
  const [label, setLabel] = useState("plastic_bottle");
  const [qty, setQty] = useState(1);
  const add = () =>
    act("Adding item", async () =>
      setProject(await api.patchInventory(projectId!, token!, [{ op: "add", fields: { label, quantity: qty } }])));
  return (
    <div className="card flex flex-wrap items-end gap-3 p-4">
      <label className="min-w-48 flex-1">
        <span className="label">Add a missed item</span>
        <select className="input" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="New item type">
          {catalog?.labels.map((l) => <option key={l.label} value={l.label}>{l.display_name}</option>)}
        </select>
      </label>
      <label className="w-24">
        <span className="label">Qty</span>
        <input className="input" type="number" min={1} max={50} value={qty} onChange={(e) => setQty(Number(e.target.value) || 1)} />
      </label>
      <button className="btn-secondary" onClick={add} disabled={!!busy}>Add item</button>
    </div>
  );
}

function instances(i: Item): number[][] {
  return i.instance_bboxes.length ? i.instance_bboxes : i.bbox ? [i.bbox] : [];
}

export default function InspectStep() {
  const { project, previewUrl, setStep } = useStudio();
  const [hover, setHover] = useState<string | null>(null);
  const items = useMemo(() => project?.inventory ?? [], [project]);
  const sample = typeof window !== "undefined" ? sessionStorage.getItem("recraft-sample") : null;
  const imgSrc = previewUrl ?? (sample ? api.sampleUrl(sample) : null);
  const lastAnalysis = project?.analyses.at(-1);
  const boxes = items.filter((i) => i.bbox && i.source === "vision_model");
  const counts = { eligible: 0, requires_confirmation: 0, blocked: 0 } as Record<string, number>;
  items.forEach((i) => (counts[i.reuse_status] += i.quantity));
  const ready = items.filter(isReady).length;

  return (
    <div className="space-y-6">
      <Section eyebrow="Step 2" title="Inspect & correct your inventory"
        actions={<button className="btn-primary" onClick={() => setStep("room")} disabled={ready === 0}>
          Continue to your room →</button>}>
        <div className="flex flex-wrap gap-2 text-sm">
          <span className="chip bg-leaf-soft text-leaf">{counts.eligible} reusable</span>
          <span className="chip bg-amber-soft text-amber">{counts.requires_confirmation} need confirmation</span>
          <span className="chip bg-danger-soft text-danger">{counts.blocked} not for DIY reuse</span>
          {lastAnalysis?.source === "vision_model" && (
            <span className="chip bg-sky-soft text-ink/70">
              {lastAnalysis.detections} detections{lastAnalysis.groups != null ? ` → ${lastAnalysis.groups} ${lastAnalysis.groups === 1 ? "item type" : "item types"}` : ""} · {lastAnalysis.model} · {lastAnalysis.inference_ms} ms
            </span>
          )}
        </div>
        {ready === 0 && items.length > 0 && (
          <p className="text-sm text-amber">Confirm at least one item to unlock designs: what it is made of, that it is clean
            and undamaged, and its size. Each card below says what is still missing.</p>
        )}
      </Section>

      <div className="grid gap-6 lg:grid-cols-[1fr_1.3fr]">
        <div className="space-y-4 lg:sticky lg:top-20 lg:self-start">
          {imgSrc && boxes.length > 0 ? (
            <figure className="card overflow-hidden p-2">
              <div className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={imgSrc} alt="Analyzed photo with detected objects" className="w-full rounded-xl" />
                <svg className="absolute inset-0 h-full w-full" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
                  {boxes.flatMap((i) => instances(i).map((b, n) => {
                    const [x0, y0, x1, y1] = b;
                    const on = hover === i.id;
                    return (
                      <rect key={`${i.id}-${n}`} x={x0} y={y0} width={x1 - x0} height={y1 - y0} fill={on ? "rgba(47,107,79,0.18)" : "none"}
                        stroke={i.reuse_status === "blocked" ? "#a8261b" : on ? "#2f6b4f" : "#ffffff"}
                        strokeWidth={on ? 0.006 : 0.003} vectorEffect="non-scaling-stroke" style={{ strokeWidth: on ? 3 : 2 }} />
                    );
                  }))}
                </svg>
                {boxes.flatMap((i) => instances(i).map((b, n) => (
                  <span key={`${i.id}-${n}`} className="absolute rounded bg-ink/80 px-1 text-[10px] text-white"
                    style={{ left: `${b[0] * 100}%`, top: `${b[1] * 100}%` }}>
                    {i.id.replace("obj_", "")}{instances(i).length > 1 ? `·${n + 1}` : ""}
                  </span>
                )))}
              </div>
              <figcaption className="px-2 pt-2 text-xs text-muted">
                Every detected object has a box; objects of the same type share one card (e.g. 03·1, 03·2 are both
                in card obj_003). Hover a card to highlight its boxes.
              </figcaption>
            </figure>
          ) : (
            <div className="card p-5 text-sm text-muted">
              {items.some((i) => i.source === "demo_fixture")
                ? "This is the demo inventory. It has no photo, so there are no detection boxes."
                : "No detection boxes to show. Items added by hand have no boxes."}
            </div>
          )}
          <AddItem />
        </div>
        <div className="space-y-3">
          {items.length === 0 && <div className="card p-6 text-sm text-muted">No items yet. Analyze a photo or add items.</div>}
          {items.map((it) => <ItemCard key={it.id} item={it} highlighted={hover === it.id} onHover={setHover} />)}
        </div>
      </div>
    </div>
  );
}
