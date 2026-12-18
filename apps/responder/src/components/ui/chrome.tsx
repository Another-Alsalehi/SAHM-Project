import { AlertTriangle, ClipboardList, Loader2, WifiOff, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Priority, Status } from "@sahm/api-zod";
import { useI18n } from "../../i18n";
import { PRIORITY_BG, accuracyBand, accuracyKey, priorityKey, statusKey } from "../../lib/meta";
import { priorityShapeClass } from "../../lib/priorityShape";
import { cn } from "@/lib/utils";
import { Alert } from "./alert";
import { Badge } from "./badge";
import { Button } from "./button";

/** Shared silhouette so a priority pill and a status pill sit on one line. */
const CHIP = "h-6 gap-1.5 rounded-full px-2.5 py-0 leading-none whitespace-nowrap";

export function PriorityBadge({ priority, score }: { priority: Priority; score?: number }) {
  const { t } = useI18n();
  return (
    <Badge className={cn(CHIP, "border-transparent text-white", PRIORITY_BG[priority])}>
      <span
        aria-hidden
        className={cn("priority-shape-chip", priorityShapeClass(priority), `pin-${priority}`)}
        style={{ background: "currentColor", color: "inherit", opacity: 0.95 }}
      />
      <span>{t(priorityKey(priority))}</span>
      {score !== undefined && (
        <>
          <span className="h-3 w-px shrink-0 bg-white/45" aria-hidden />
          <span dir="ltr" className="tabular-nums">{score}</span>
        </>
      )}
    </Badge>
  );
}

const STATUS_BG: Record<Status, string> = {
  new: "bg-tile-navy",
  acknowledged: "bg-medium",
  dispatched: "bg-tile-purple",
  resolved: "bg-tile-green",
};
export function StatusChip({ status }: { status: Status }) {
  const { t } = useI18n();
  return <Badge className={cn(CHIP, "border-transparent text-white", STATUS_BG[status])}>{t(statusKey(status))}</Badge>;
}

const ACCURACY_STYLE: Record<ReturnType<typeof accuracyBand>, string> = {
  high: "border-tile-green text-tile-green dark:border-[#7cc482] dark:text-[#7cc482]",
  medium: "border-medium text-medium dark:border-[#5cc0d4] dark:text-[#5cc0d4]",
  low: "border-critical text-critical",
  unknown: "border-ink-2 text-ink-2",
};
export function AccuracyBadge({
  accuracyM,
  locationSource,
}: {
  accuracyM: number | null | undefined;
  locationSource?: "gps" | "manual" | null;
}) {
  const { t } = useI18n();
  const band = accuracyBand(accuracyM);
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge variant="outline" className={ACCURACY_STYLE[band]}>{t(accuracyKey(band))}</Badge>
      {locationSource === "manual" ? (
        <Badge variant="outline" className="border-tile-navy text-tile-navy dark:border-[var(--focus)] dark:text-[var(--focus)]">
          {t("detail.manualLocation")}
        </Badge>
      ) : null}
    </span>
  );
}

/** Counts from zero the first time a value arrives. Later refreshes snap to the new number. */
function useCountUp(target: number | undefined) {
  const finished = useRef(false);
  const [shown, setShown] = useState<number | null>(() => {
    if (target === undefined) return null;
    if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return target;
    return 0;
  });
  useEffect(() => {
    if (target === undefined) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || finished.current || target <= 0) {
      finished.current = true;
      setShown(target);
      return;
    }
    let frame = 0;
    let cancelled = false;
    const start = performance.now();
    const duration = 900;
    setShown(0);
    const tick = (now: number) => {
      if (cancelled) return;
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - progress) ** 3;
      setShown(Math.round(target * eased));
      if (progress < 1) frame = requestAnimationFrame(tick);
      else finished.current = true;
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [target]);
  return shown;
}

/** Read-only timing KPI: duration (or not enough data), method line, then sample size. */
export function ResponseTimeTile(props: {
  tone: "navy" | "purple";
  icon: LucideIcon;
  motion: "gather" | "clock";
  label: string;
  value: string | null | undefined;
  emptyLabel: string;
  method: string;
  sampleLabel: string;
}) {
  const tone = { navy: "bg-tile-navy", purple: "bg-tile-purple" }[props.tone];
  const wash = {
    navy: "bg-[color-mix(in_srgb,var(--tile-navy)_74%,transparent)]",
    purple: "bg-[color-mix(in_srgb,var(--tile-purple)_74%,transparent)]",
  }[props.tone];
  const Icon = props.icon;
  const ready = props.value != null;
  const shown = props === undefined ? "–" : ready ? props.value : props.emptyLabel;
  return (
    <div
      role="status"
      data-tone={props.tone}
      aria-label={`${props.label}: ${shown}. ${props.method}. ${props.sampleLabel}`}
      className="response-time-tile relative flex h-full flex-col overflow-hidden rounded-2xl border border-white/60 bg-white/40 text-start shadow-[0_10px_28px_rgb(15_23_32/0.08),inset_0_1px_0_rgb(255_255_255/0.7)] backdrop-blur-xl dark:border-white/15 dark:bg-white/[0.05] dark:shadow-[0_12px_32px_rgb(0_0_0/0.32),inset_0_1px_0_rgb(255_255_255/0.16)]"
    >
      <span aria-hidden className={`pointer-events-none absolute -top-8 end-2 h-24 w-28 rounded-full opacity-25 blur-2xl dark:opacity-50 ${tone}`} />
      <span className={`kpi-tile-head relative flex items-center justify-between gap-3 px-4 py-2.5 text-white ${wash}`}>
        <span aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-b from-white/35 to-transparent" />
        <span className="relative text-sm font-bold leading-tight">{props.label}</span>
        <span className={`kpi-icon-chip relative grid h-8 w-8 shrink-0 place-items-center rounded-lg text-white ${tone}`}>
          <Icon size={16} strokeWidth={1.75} aria-hidden className={`kpi-motion kpi-motion-${props.motion}`} />
        </span>
      </span>
      <span className="relative px-4 py-3">
        <span className={`block font-semibold leading-none tracking-tight text-ink ${ready ? "text-3xl tabular-nums" : "text-xl"}`}>
          {shown}
        </span>
        <span className="mt-1.5 block text-[11px] leading-4 text-ink-2">{props.method}</span>
        <span className="mt-1 block text-xs leading-5 text-ink-2">{props.sampleLabel}</span>
      </span>
    </div>
  );
}

export function KpiTile(props: {
  tone: "crimson" | "navy" | "purple" | "green";
  icon: LucideIcon;
  /** Hover motion for the icon. The card itself stays the same. */
  motion: "alert" | "rain" | "gather" | "clock";
  label: string;
  note: string;
  count: number | undefined;
  onClick?: () => void;
}) {
  const tone = { crimson: "bg-tile-crimson", navy: "bg-tile-navy", purple: "bg-tile-purple", green: "bg-tile-green" }[props.tone];
  const wash = {
    crimson: "bg-[color-mix(in_srgb,var(--tile-crimson)_74%,transparent)]",
    navy: "bg-[color-mix(in_srgb,var(--tile-navy)_74%,transparent)]",
    purple: "bg-[color-mix(in_srgb,var(--tile-purple)_74%,transparent)]",
    green: "bg-[color-mix(in_srgb,var(--tile-green)_74%,transparent)]",
  }[props.tone];
  const Icon = props.icon;
  const shown = useCountUp(props.count);
  return (
    <button
      type="button"
      onClick={props.onClick}
      data-tone={props.tone}
      aria-label={`${props.label}: ${props.count ?? "…"}. ${props.note}`}
      className="kpi-tile group relative flex h-full flex-col overflow-hidden rounded-2xl border border-white/60 bg-white/40 text-start shadow-[0_10px_28px_rgb(15_23_32/0.08),inset_0_1px_0_rgb(255_255_255/0.7)] backdrop-blur-xl transition-[background-color,border-color] hover:bg-white/60 dark:border-white/15 dark:bg-white/[0.05] dark:shadow-[0_12px_32px_rgb(0_0_0/0.32),inset_0_1px_0_rgb(255_255_255/0.16)] dark:hover:bg-white/[0.09]"
    >
      <span aria-hidden className={`pointer-events-none absolute -top-8 end-2 h-24 w-28 rounded-full opacity-25 blur-2xl dark:opacity-50 ${tone}`} />
      <span className={`kpi-tile-head relative flex items-center justify-between gap-3 px-4 py-2.5 text-white ${wash}`}>
        <span aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-b from-white/35 to-transparent" />
        <span className="relative text-sm font-bold leading-tight">{props.label}</span>
        <span className={`kpi-icon-chip relative grid h-8 w-8 shrink-0 place-items-center rounded-lg text-white ${tone}`}>
          <Icon size={16} strokeWidth={1.75} aria-hidden className={`kpi-motion kpi-motion-${props.motion}`} />
        </span>
      </span>
      <span className="relative px-4 py-3">
        <span className="block text-4xl font-semibold tabular-nums leading-none tracking-tight text-ink">{shown ?? "–"}</span>
        <span className="mt-2 block text-xs leading-5 text-ink-2">{props.note}</span>
      </span>
    </button>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="grid place-items-center gap-2 px-6 py-14 text-center">
      <ClipboardList size={34} className="text-ink-2" aria-hidden />
      <p className="font-semibold">{title}</p>
      {hint && <p className="max-w-sm text-sm text-ink-2">{hint}</p>}
      {action}
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useI18n();
  return (
    <Alert variant="destructive">
      <AlertTriangle size={18} className="shrink-0 text-critical" aria-hidden />
      <span className="flex-1">{message}</span>
      {onRetry && (
        <Button type="button" variant="destructive" size="sm" onClick={onRetry}>
          {t("common.retry")}
        </Button>
      )}
    </Alert>
  );
}

export function OfflineBanner({ since }: { since: string | number }) {
  const { t, formatTime } = useI18n();
  return (
    <div role="status" className="flex items-center gap-2 bg-[#7a4b00] px-4 py-2 text-sm font-medium text-white">
      <WifiOff size={16} aria-hidden />
      {t("conn.lost", { time: formatTime(since) })}
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-2 py-16 text-ink-2">
      <Loader2 className="animate-spin" size={18} aria-hidden />
      {label}
    </div>
  );
}
