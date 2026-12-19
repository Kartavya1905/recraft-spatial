"use client";

import type { ReactNode } from "react";

export function Spinner({ label = "Working" }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-muted" role="status">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-line border-t-leaf" aria-hidden="true" />
      {label}
    </span>
  );
}

export function ErrorBanner({ message, onDismiss }: { message: string | null; onDismiss?: () => void }) {
  if (!message) return null;
  return (
    <div role="alert" className="flex items-start justify-between gap-3 rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger">
      <span>{message}</span>
      {onDismiss && (
        <button className="text-xs underline" onClick={onDismiss}>Dismiss</button>
      )}
    </div>
  );
}

const STATUS: Record<string, { cls: string; text: string }> = {
  eligible: { cls: "bg-leaf-soft text-leaf", text: "Reusable" },
  requires_confirmation: { cls: "bg-amber-soft text-amber", text: "Needs confirmation" },
  blocked: { cls: "bg-danger-soft text-danger", text: "Not for DIY reuse" },
};

export function StatusChip({ status }: { status: string }) {
  const s = STATUS[status] ?? { cls: "bg-paper text-muted", text: status };
  return <span className={`chip ${s.cls}`}>{s.text}</span>;
}

export function ProvChip({ value }: { value: string | null | undefined }) {
  if (!value) return <span className="chip bg-paper text-muted">not set</span>;
  const map: Record<string, string> = {
    model_predicted: "model",
    user_corrected: "corrected",
    user_confirmed: "confirmed",
  };
  return <span className="chip bg-sky-soft text-ink/70">{map[value] ?? value}</span>;
}

export function Section({ title, eyebrow, children, actions }: {
  title: string; eyebrow?: string; children: ReactNode; actions?: ReactNode;
}) {
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          {eyebrow && <p className="eyebrow">{eyebrow}</p>}
          <h2 className="mt-1 text-2xl font-semibold tracking-tight">{title}</h2>
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

export function DemoBadge() {
  return (
    <span className="chip border border-amber/30 bg-amber-soft text-amber" title="Data from a labelled demo scenario, not live inference">
      Demo data
    </span>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="card p-4">
      <div className="text-xs uppercase tracking-wide text-muted">{label}</div>
      <div className="mt-1 text-2xl font-semibold tracking-tight">{value}</div>
      {hint && <div className="mt-1 text-xs text-muted">{hint}</div>}
    </div>
  );
}
