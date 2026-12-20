"use client";

import { FEATURE_LABEL, capabilityLevel, LEVEL_LABEL, type FeatureName, type FeatureReport } from "@/lib/xrcaps";

const ORDER: FeatureName[] = ["hit-test", "plane-detection", "anchors", "depth-sensing", "local-floor", "dom-overlay"];
const MARK: Record<FeatureReport["status"], string> = { active: "✓", granted: "•", unavailable: "✕", unknown: "?" };

/** Per-feature WebXR status, exactly as the live session reported it. `dark` = drawn over the camera view. */
export default function XrStatus({ report, dark = false, compact = false }: {
  report: Record<FeatureName, FeatureReport> | null; dark?: boolean; compact?: boolean;
}) {
  if (!report) return null;
  const level = capabilityLevel(report);
  const tone = (s: FeatureReport["status"]) => s === "active" ? (dark ? "text-emerald-300" : "text-leaf")
    : s === "unavailable" ? (dark ? "text-white/50" : "text-muted") : (dark ? "text-amber-200" : "text-amber");
  return (
    <div className={`text-xs ${dark ? "text-white" : "text-ink"}`} data-testid="xr-status">
      <div className="font-semibold">{LEVEL_LABEL[level]}</div>
      <ul className={compact ? "mt-1 flex flex-wrap gap-x-3 gap-y-0.5" : "mt-1 space-y-0.5"}>
        {ORDER.map((k) => (
          <li key={k} className={tone(report[k].status)} title={report[k].detail}>
            {MARK[report[k].status]} {FEATURE_LABEL[k]}{!compact && report[k].detail ? ` (${report[k].detail})` : ""}
          </li>
        ))}
      </ul>
    </div>
  );
}
