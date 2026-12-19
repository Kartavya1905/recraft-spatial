"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { ErrorBanner, Section, Spinner, Stat } from "@/components/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */
export default function EvaluationView() {
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api.evaluation().then(setData).catch((e) => setErr(e.message ?? "Could not load the evaluation."));
  }, []);
  const d = data?.design, r = data?.redesign, w = data?.waste, v = data?.vision;
  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-10 sm:px-6">
      <Section eyebrow="Measured, not claimed" title="Evaluation">
        <p className="max-w-3xl text-sm text-muted">
          These numbers are computed live by the backend from a fixed scenario suite. Every generated design is checked
          again independently of the compiler. Vision metrics appear only after the evaluation script has been run on
          labelled images.
        </p>
      </Section>
      <ErrorBanner message={err} />
      {!data && !err && <Spinner label="Running the evaluation suite" />}
      {d && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Design scenarios passed" value={`${d.scenarios_passed}/${d.scenarios}`} hint="incl. negative and edge cases" />
            <Stat label="Valid generated designs" value={`${(d.valid_design_rate * 100).toFixed(0)}%`} hint={`${d.designs_generated} designs re-validated`} />
            <Stat label="Quantity / safety / fit violations" value={`${d.material_quantity_violations} / ${d.safety_violations} / ${d.spatial_violations}`} />
            <Stat label="Adaptive redesign cases" value={`${r.passed}/${r.cases}`} />
            <Stat label="Disposal test accuracy" value={`${(w.accuracy * 100).toFixed(0)}%`} hint={`${w.cases.length} cases from official NYC / Jersey City pages`} />
            <Stat label="Items accounted for" value={w.all_accounted ? "100%" : "< 100%"} hint="every unit gets an end state" />
            <Stat label="Zero-buy designs" value={d.zero_buy_designs} hint="no supplies to purchase" />
            <Stat label="Items blocked by safety" value={d.items_blocked_by_safety} hint="never reach the optimizer" />
          </div>

          <VisionCard v={v} />

          <div className="card overflow-x-auto p-4">
            <h3 className="mb-3 font-semibold">Scenario details</h3>
            <table className="w-full text-left text-xs">
              <thead className="text-muted"><tr><th className="py-1">ID</th><th>Scenario</th><th>Result</th><th>Candidates</th><th>Top design</th></tr></thead>
              <tbody>
                {d.details.map((x: any) => (
                  <tr key={x.id} className="border-t border-line">
                    <td className="py-1 font-mono">{x.id}</td><td>{x.title}</td>
                    <td className={x.passed ? "text-leaf" : "text-danger"}>{x.passed ? "pass" : "fail"}</td>
                    <td>{x.candidates}</td><td>{x.top ?? "-"}</td>
                  </tr>
                ))}
                {r.details.map((x: any) => (
                  <tr key={x.id} className="border-t border-line">
                    <td className="py-1 font-mono">{x.id}</td><td>{x.title}</td>
                    <td className={x.passed ? "text-leaf" : "text-danger"}>{x.outcome}</td>
                    <td>-</td><td>{x.to_name ?? "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function VisionCard({ v }: { v: any }) {
  if (!v) {
    return (
      <div className="card p-4">
        <h3 className="font-semibold">Vision (object detection)</h3>
        <p className="mt-2 text-sm text-muted">No vision evaluation report on this server. Run scripts/evaluation/eval_vision.py.</p>
      </div>
    );
  }
  const m = v.metrics, op = m.at_operating_threshold, nb = m.at_operating_threshold_excluding_broken_glass, lat = v.latency;
  const glass = m.confusion_true_to_predicted?.glass_bottle ?? {};
  const glassN = Object.values(glass).reduce((a: number, b: any) => a + b, 0) as number;
  return (
    <div className="card space-y-4 p-5">
      <div>
        <h3 className="font-semibold">Vision: OWLv2 zero-shot detection on real litter photos</h3>
        <p className="mt-1 text-sm text-muted">
          {v.dataset.images_evaluated} TACO images ({m.ground_truth_objects} labelled objects), seeded subset, class-aware IoU ≥ 0.5.
          No fine-tuning. TACO is outdoor, crushed and dirty litter, so it is harder than the clean household items the app expects.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="mAP@0.5" value={m["mAP@0.5"].toFixed(2)} hint={`${Object.keys(m["AP@0.5_per_class"]).length} classes with ground truth`} />
        <Stat label={`Precision / recall @ ${v.protocol.operating_threshold}`} value={`${op.precision.toFixed(2)} / ${op.recall.toFixed(2)}`}
          hint={nb ? `${nb.precision.toFixed(2)} / ${nb.recall.toFixed(2)} without glass shards` : undefined} />
        <Stat label="Object found (any label)" value={`${(op.class_agnostic_recall * 100).toFixed(0)}%`} hint="class-agnostic recall" />
        <Stat label="Latency per photo" value={`${lat.warm_mean_s.toFixed(2)} s`} hint={`GPU warm; CPU ${lat.cpu_only?.mean_s ?? "?"} s`} />
      </div>
      {glassN > 0 && (
        <p className="rounded-xl bg-amber-soft p-3 text-sm text-amber">
          Finding: {glass.plastic_bottle ?? 0} of {glassN} glass bottles were labelled &quot;plastic bottle&quot;. So every material the
          model guesses must be confirmed by the user before reuse (safety rule MATERIAL_UNCONFIRMED).
        </p>
      )}
      <table className="w-full text-left text-xs">
        <thead className="text-muted"><tr><th className="py-1">Class</th><th>Objects</th><th>AP@0.5</th><th>Precision</th><th>Recall</th></tr></thead>
        <tbody>
          {Object.entries(m["AP@0.5_per_class"]).map(([k, x]: [string, any]) => (
            <tr key={k} className="border-t border-line">
              <td className="py-1 font-mono">{k}</td><td>{x.gt_objects}</td><td>{x.ap.toFixed(2)}</td>
              <td>{op.per_class[k]?.precision?.toFixed(2) ?? "-"}</td><td>{op.per_class[k]?.recall?.toFixed(2) ?? "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
