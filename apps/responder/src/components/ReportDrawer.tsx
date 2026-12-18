import { Check, CheckCircle2, ChevronLeft, ChevronRight, CircleDot, Clock, Copy, Eye, FileDown, FileText, Map as MapIcon, MapPin, MessageSquareDashed, MessageSquareText, Send, X, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import { PRIORITIES, STATUSES, type Priority, type ReportDetail, type Status } from "@sahm/api-zod";
import { useOverridePriority, useReportDetail, useReportViewers, useReviewLock, useSetStatus } from "@sahm/api-client-react";
import { useAuth } from "../auth";
import { useI18n, type Key } from "../i18n";
import { mapFocusPath } from "../lib/mapSearch";
import { HAZARD_ICON, extraReasonText, hasLocation, hazardKey, isDelayed, priorityKey, statusKey, weatherText, PRIORITY_BG } from "../lib/meta";
import { downloadReportPdf } from "../lib/report-pdf";
import { buildReportSheet } from "../lib/report-sheet";
import { dismissReport } from "../lib/newReports";
import { useUi } from "../state";
import { StatusActionForm } from "./StatusActionForm";
import { AccuracyBadge, Button, Card, ErrorBanner, PriorityBadge, Spinner, StatusChip, Textarea } from "./ui";

const PRIORITY_HOVER: Record<Priority, string> = {
  critical: "hover:bg-critical",
  high: "hover:bg-high",
  medium: "hover:bg-medium",
  low: "hover:bg-low",
};

const STATUS_TONE: Record<Status, { well: string; soft: string; ring: string; icon: LucideIcon }> = {
  new: { well: "bg-tile-navy", soft: "bg-tile-navy/10", ring: "outline-tile-navy", icon: CircleDot },
  acknowledged: { well: "bg-medium", soft: "bg-medium/15", ring: "outline-medium", icon: Eye },
  dispatched: { well: "bg-tile-purple", soft: "bg-tile-purple/15", ring: "outline-tile-purple", icon: Send },
  resolved: { well: "bg-tile-green", soft: "bg-tile-green/15", ring: "outline-tile-green", icon: CheckCircle2 },
};

const BREAKDOWN: Array<{ key: "hazard" | "weather" | "battery" | "cluster" | "facility" | "text"; label: Key }> = [
  { key: "hazard", label: "bd.hazard" },
  { key: "weather", label: "bd.weather" },
  { key: "battery", label: "bd.battery" },
  { key: "cluster", label: "bd.cluster" },
  { key: "facility", label: "bd.facility" },
  { key: "text", label: "bd.text" },
];

async function copyReportId(value: string, setResult: (result: "ok" | "err") => void) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      setResult("ok");
      return;
    }
  } catch {
    // The page is not a secure context, or the browser refused the async clipboard.
  }
  try {
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.focus();
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    setResult(ok ? "ok" : "err");
  } catch {
    setResult("err");
  }
}

function DrawnCloud() {
  return (
    <svg viewBox="0 0 64 40" width="36" height="24" aria-hidden className="text-tile-navy dark:text-[var(--focus)]">
      <path fill="currentColor" d="M24 34h26.5a8.5 8.5 0 0 0 .4-17 11.5 11.5 0 0 0-22.1-3.6A7.5 7.5 0 0 0 16.5 34H24z" />
    </svg>
  );
}

function WeatherReadout({ weather }: { weather: ReturnType<typeof weatherText> }) {
  const { t } = useI18n();
  const kindClass = weather.kind === "severe"
    ? "border-high/40 bg-high/10 text-high"
    : "border-border bg-card text-ink";
  const pointsMeaning = weather.points > 0 ? t("weather.pointsAdd") : t("weather.pointsNone");
  return (
    <div className="mt-3 space-y-1.5">
      <div className="flex items-center gap-3 rounded-xl border border-border bg-surface-2 px-3 py-2.5">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-card">
          <DrawnCloud />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-ink">{t("detail.weather")}</p>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${kindClass}`}>
              {t(`weather.kind.${weather.kind}`)}
            </span>
            {weather.rain != null && weather.wind != null ? (
              <span className="text-sm text-ink">
                <span className="tabular-nums">{t("weather.rain", { n: weather.rain, rate: weather.rate ?? "" })}</span>
                <span className="mx-2 text-ink-2" aria-hidden>·</span>
                <span className="tabular-nums">{t("weather.wind", { n: weather.wind })}</span>
              </span>
            ) : null}
          </div>
        </div>
        <div className="shrink-0 text-end">
          <p dir="ltr" className="text-sm font-bold tabular-nums text-ink">+{weather.points}</p>
          <p className="mt-0.5 max-w-[7.5rem] text-[10px] font-semibold leading-snug text-ink-2">{pointsMeaning}</p>
        </div>
      </div>
      {weather.note ? <p dir="auto" className="text-sm text-ink-2">{weather.note}</p> : null}
    </div>
  );
}

function FactList({ children }: { children: React.ReactNode }) {
  return <dl className="overflow-hidden rounded-xl border border-border bg-card">{children}</dl>;
}

function Fact({ label, children, flashKey }: { label: string; children: React.ReactNode; flashKey?: string | null }) {
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    if (!flashKey) {
      setFlash(false);
      return;
    }
    setFlash(true);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(() => setFlash(false), reduce ? 4000 : 8000);
    return () => window.clearTimeout(timer);
  }, [flashKey]);
  return (
    <div className={`flex items-baseline justify-between gap-4 border-b border-border px-3 py-2.5 last:border-b-0 ${flash ? "battery-flash" : ""}`}>
      <dt className="shrink-0 text-xs font-medium text-ink-2">{label}</dt>
      <dd className="min-w-0 text-end text-sm font-semibold">{children}</dd>
    </div>
  );
}

function CitizenNote({ description, signals, flashKey }: { description: string | null; signals: string[]; flashKey: string }) {
  const { t } = useI18n();
  const note = description?.trim() ?? "";
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    if (!note) {
      setFlash(false);
      return;
    }
    setFlash(true);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(() => setFlash(false), reduce ? 4000 : 8000);
    return () => window.clearTimeout(timer);
  }, [flashKey, note]);
  return (
    <div className={`overflow-hidden rounded-xl border border-border bg-surface-2 ${flash ? "note-flash" : ""}`}>
      <div className="flex items-start gap-3 px-3 py-3">
        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-card ${note ? "text-tile-navy dark:text-[var(--focus)]" : "text-ink-2"}`}>
          {note ? <MessageSquareText size={18} aria-hidden /> : <MessageSquareDashed size={18} aria-hidden />}
        </span>
        <div className="min-w-0 flex-1 pt-1.5">
          {note ? (
            <p dir="auto" className="whitespace-pre-wrap text-sm font-medium leading-7">{note}</p>
          ) : (
            <>
              <p className="text-sm font-semibold">{t("detail.noTextTitle")}</p>
              <p className="mt-0.5 text-xs leading-5 text-ink-2">{t("detail.noText")}</p>
            </>
          )}
        </div>
      </div>
      {signals.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-border px-3 py-2.5 text-sm">
          <span className="text-ink-2">{t("detail.signals")}</span>
          {signals.map((s) => (
            <span key={s} className="rounded-full bg-tile-purple/15 px-2 py-0.5 text-xs font-semibold text-tile-purple dark:text-[#b58ae0]">{t(`sig.${s}` as Key)}</span>
          ))}
        </div>
      )}
    </div>
  );
}

function Section({ title, count, icon, children }: { title?: string; count?: number; icon?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-t border-line px-5 py-4">
      {title ? (
        <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-ink-2">
          {icon}
          <span>{title}</span>
          {count !== undefined && count > 1 ? (
            <span className="inline-flex min-h-5 min-w-5 items-center justify-center rounded-full bg-surface-2 px-1.5 text-xs font-bold tabular-nums text-ink">{count}</span>
          ) : null}
        </h3>
      ) : null}
      {children}
    </section>
  );
}

/** Counts from zero to the stored points once, when this report's breakdown is shown. */
function useCountUp(target: number) {
  const [value, setValue] = useState(() =>
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? target : 0,
  );
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || target <= 0) {
      setValue(target);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const duration = 900;
    setValue(0);
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - progress) ** 3;
      setValue(target * eased);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return value;
}

function ScoreRow({ label, points, share, tone }: { label: string; points: number; share: number; tone: string }) {
  const value = useCountUp(points);
  const shown = Math.round(value);
  const active = points > 0;
  const width = Math.min(100, Math.max(0, share));
  return (
    <div className={`space-y-1.5 px-3 py-2.5 ${active ? "bg-surface" : "bg-surface-2/40"}`}>
      <div className="flex items-center justify-between gap-3">
        <span className={`min-w-0 truncate text-sm font-medium ${active ? "text-ink" : "text-ink-2"}`}>{label}</span>
        <span dir="ltr" className={`shrink-0 text-sm font-bold tabular-nums ${active ? "text-ink" : "text-ink-2"}`}>
          <span className="sr-only">{points ? `+${points}` : "0"}</span>
          <span aria-hidden>{points && shown ? `+${shown}` : "0"}</span>
        </span>
      </div>
      <span className="block h-1.5 overflow-hidden rounded-full bg-line/80" aria-hidden>
        <span
          className={`block h-full rounded-full transition-[width] duration-300 ease-out ${active ? tone : "bg-transparent"}`}
          style={{ width: active ? `${width}%` : "0%" }}
        />
      </span>
    </div>
  );
}

function ScoreBreakdown({ r }: { r: ReportDetail }) {
  const { t } = useI18n();
  const total = useCountUp(r.score);
  const rows = BREAKDOWN.filter(({ key }) => key !== "facility" || r.breakdown.facility !== undefined).map(({ key, label }) => {
    const points = key === "text" ? (r.breakdown.text ?? 0) + (r.breakdown.injury ?? 0) : (r.breakdown[key] ?? 0);
    return { key, label: t(label), points };
  });
  const peak = Math.max(1, ...rows.map((row) => row.points), r.score);
  const tone = PRIORITY_BG[r.systemPriority];
  return (
    <div className="overflow-hidden rounded-xl border border-line shadow-sm" key={r.id}>
      <div className={`flex items-center justify-between gap-3 px-3 py-3 text-white ${tone}`}>
        <div className="min-w-0">
          <h3 className="text-sm font-bold leading-tight text-white">{t("detail.why")}</h3>
          <p className="mt-0.5 truncate text-xs font-medium text-white/85">
            {t("bd.total")} · {t(priorityKey(r.systemPriority))}
          </p>
        </div>
        <p dir="ltr" className="grid h-14 w-14 shrink-0 place-items-center rounded-full border-2 border-white/90 bg-white/20 text-3xl font-bold tabular-nums leading-none shadow-sm backdrop-blur-[2px]">
          <span className="sr-only">+{r.score}</span>
          <span aria-hidden>{Math.round(total)}</span>
        </p>
      </div>
      <div className="divide-y divide-line bg-surface-2/40" role="list">
        {rows.map((row) => (
          <div key={row.key} role="listitem">
            <ScoreRow label={row.label} points={row.points} share={(row.points / peak) * 100} tone={tone} />
          </div>
        ))}
      </div>
      <p className="border-t border-line bg-surface-2/40 px-3 py-2 text-xs leading-5 text-ink-2">{t("detail.whyNote")}</p>
    </div>
  );
}

function ClusterActions({
  r,
  selectedIds,
}: {
  r: ReportDetail;
  selectedIds: readonly string[];
}) {
  const members = [{ id: r.id, status: r.status }, ...r.clusterMembers.map((m) => ({ id: m.id, status: m.status }))];
  const selectedSet = new Set(selectedIds);
  const selected = members.filter((m) => selectedSet.has(m.id));
  // Bulk actions only touch the currently selected subset (fallback: focused report alone).
  const targets = selected.length > 0 ? selected : members.filter((m) => m.id === r.id);
  const openIds = targets.filter((m) => m.status !== "resolved").map((m) => m.id);
  const resolvedIds = targets.filter((m) => m.status === "resolved").map((m) => m.id);
  const skippedOpen = members.filter((m) => m.status !== "resolved" && !openIds.includes(m.id)).length;
  const skippedResolved = members.filter((m) => m.status === "resolved" && !resolvedIds.includes(m.id)).length;
  return (
    <div className="mt-3 space-y-2">
      {openIds.length > 0 && (
        <StatusActionForm
          kind="resolve-cluster"
          clusterId={r.clusterId}
          reportId={r.id}
          count={openIds.length}
          skipped={skippedOpen}
          reportIds={openIds}
        />
      )}
      {resolvedIds.length > 0 && (
        <StatusActionForm
          kind="reopen-cluster"
          clusterId={r.clusterId}
          reportId={r.id}
          count={resolvedIds.length}
          skipped={skippedResolved}
          reportIds={resolvedIds}
        />
      )}
    </div>
  );
}

function OverrideForm({ r }: { r: ReportDetail }) {
  const { t } = useI18n();
  const mutation = useOverridePriority();
  const [priority, setPriority] = useState<Priority>(r.priority);
  const [reason, setReason] = useState("");
  useEffect(() => setPriority(r.priority), [r.priority, r.id]);
  const valid = reason.trim().length >= 3;

  const ready = valid && !mutation.isPending;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        mutation.mutate({ id: r.id, priority, reason: reason.trim() }, { onSuccess: () => setReason("") });
      }}
      className="space-y-3"
    >
      <div role="radiogroup" aria-label={t("ovr.title")} className="grid grid-cols-4 gap-2">
        {PRIORITIES.map((p) => {
          const on = priority === p;
          return (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setPriority(p)}
              className={`flex flex-col items-center gap-1.5 rounded-xl border px-1 py-2.5 text-xs font-bold ${on ? `${PRIORITY_BG[p]} border-transparent text-white` : "border-line bg-surface text-ink hover:bg-surface-2"}`}
            >
              <span className="grid h-4 place-items-center" aria-hidden>
                {on ? <Check size={14} strokeWidth={3} /> : <span className={`h-1.5 w-6 rounded-full ${PRIORITY_BG[p]}`} />}
              </span>
              {t(priorityKey(p))}
            </button>
          );
        })}
      </div>
      <div className="overflow-hidden rounded-xl border border-line bg-surface">
        <div className={`h-1 ${PRIORITY_BG[priority]}`} aria-hidden />
        <label className="block px-3 pt-3 text-sm">
          <span className="mb-2 flex items-baseline justify-between gap-3">
            <span className="font-semibold">{t("ovr.reason")}</span>
            <span className="text-xs font-normal text-ink-2">{t("ovr.reasonNote")}</span>
          </span>
          <Textarea
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t("ovr.placeholder")}
            className="min-h-16 border-0 bg-surface-2"
          />
        </label>
        {mutation.isError && <div className="px-3 pt-2"><ErrorBanner message={t("ovr.error")} /></div>}
        <div className="flex items-center gap-3 px-3 py-3">
          {!valid && reason.length > 0 && <span className="text-xs text-ink-2">{t("ovr.reasonShort")}</span>}
          {mutation.isSuccess && !mutation.isPending && reason === "" && (
            <Check size={16} className="text-tile-green dark:text-[#7cc482]" aria-hidden />
          )}
          <Button
            type="submit"
            disabled={!valid || mutation.isPending}
            className={`ms-auto shadow-none ${ready || mutation.isPending ? `${PRIORITY_BG[priority]} text-white ${PRIORITY_HOVER[priority]}` : "bg-surface-2 text-ink-2 hover:bg-surface-2"}`}
          >
            {mutation.isPending ? t("ovr.saving") : t("ovr.save")}
          </Button>
        </div>
      </div>
    </form>
  );
}

export function ReportDrawer() {
  const { selectedId, selectedIds, select, setSelectedIds } = useUi();
  const { user } = useAuth();
  const { t, lang, dir, formatDateTime, formatDuration } = useI18n();
  const [, navigate] = useLocation();
  const detail = useReportDetail(selectedId);
  const viewers = useReportViewers(selectedId);
  const reviewLock = useReviewLock(selectedId);
  const lockRef = useRef(reviewLock);
  lockRef.current = reviewLock;
  const setStatus = useSetStatus();
  const [copied, setCopied] = useState(false);
  const [idCopy, setIdCopy] = useState<"ok" | "err" | null>(null);
  const [pdfState, setPdfState] = useState<"idle" | "busy" | "err">("idle");
  const [panelOpen, setPanelOpen] = useState(true);
  const [reviewing, setReviewing] = useState(false);

  useEffect(() => {
    setIdCopy(null);
    setPdfState("idle");
    setPanelOpen(true);
    setReviewing(false);
  }, [selectedId]);

  // View-report: first open of a clustered report selects the whole group when
  // the caller only passed a single id (e.g. reports table / deep link).
  useEffect(() => {
    const report = detail.data;
    if (!report || report.clusterSize <= 1) return;
    if (selectedId !== report.id) return;
    const memberIds = [report.id, ...report.clusterMembers.map((m) => m.id)];
    const memberSet = new Set(memberIds);
    const workingCluster = selectedIds.length > 0 && selectedIds.every((id) => memberSet.has(id));
    if (workingCluster) return;
    if (selectedIds.length === 1 && selectedIds[0] === report.id) {
      setSelectedIds(memberIds, report.id);
    }
  }, [detail.data, selectedId, selectedIds, setSelectedIds]);

  // Soft lock: heartbeat while the button is on; release on stop or leave.
  useEffect(() => {
    if (!selectedId || !reviewing || !panelOpen) return;
    const beat = () => lockRef.current.claim.mutate();
    beat();
    const timer = window.setInterval(beat, 15_000);
    return () => {
      window.clearInterval(timer);
      lockRef.current.release.mutate();
    };
  }, [selectedId, reviewing, panelOpen]);

  useEffect(() => {
    if (!idCopy) return;
    const timer = window.setTimeout(() => setIdCopy(null), 1500);
    return () => window.clearTimeout(timer);
  }, [idCopy]);

  useEffect(() => {
    if (!selectedId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (panelOpen) setPanelOpen(false);
      else select(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId, select, panelOpen]);

  if (!selectedId) return null;
  const r = detail.data;
  const Icon = r ? HAZARD_ICON[r.hazardType] : null;
  const weather = r ? weatherText(r.weather, r.weatherEscalation, lang) : null;
  const HideChevron = dir === "rtl" ? ChevronLeft : ChevronRight;
  const ShowChevron = dir === "rtl" ? ChevronRight : ChevronLeft;
  const otherViewers = (viewers.data?.viewers ?? []).filter((viewer) => viewer.email !== user?.email);
  const showReviewBanner = otherViewers.length > 0 || reviewing;

  if (!panelOpen) {
    return (
      <div className="report-drawer-tabs" role="toolbar" aria-label={t("detail.title", { id: r?.localId.slice(0, 8) ?? "" })}>
        <button type="button" className="report-side-tab" onClick={() => setPanelOpen(true)}>
          <ShowChevron size={14} aria-hidden />
          <FileText size={14} aria-hidden />
          <span>{t("detail.show")}</span>
        </button>
        <button type="button" className="report-side-tab report-side-tab-close" onClick={() => select(null)} aria-label={t("detail.closeAll")} title={t("detail.closeAll")}>
          <X size={14} strokeWidth={2.75} aria-hidden />
          <span>{t("detail.closeAll")}</span>
        </button>
      </div>
    );
  }

  return (
    <>
      <div className="fixed inset-0 z-[1300] bg-black/30 md:hidden" onClick={() => setPanelOpen(false)} aria-hidden />
      <Card
        role="dialog"
        aria-modal="true"
        aria-label={r ? t("detail.title", { id: r.localId.slice(0, 8) }) : t("common.loading")}
        className="sheet-panel fixed inset-y-0 end-0 z-[1400] flex w-full max-w-[460px] flex-col overflow-y-auto rounded-none border-y-0 border-e-0 shadow-2xl md:rounded-s-xl"
      >
        <header className="sticky top-0 z-10 border-b border-line bg-surface px-5 py-3.5">
          <div className="flex items-center gap-3">
            {Icon ? (
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-surface-2 text-tile-navy dark:text-[var(--focus)]" aria-hidden>
                <Icon size={22} strokeWidth={2.1} />
              </span>
            ) : null}
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-lg font-bold leading-tight tracking-tight">{r ? t(hazardKey(r.hazardType)) : t("common.loading")}</h2>
              {r ? (
                <div className="mt-1.5 flex min-w-0 items-center gap-2">
                  <span className="shrink-0 text-[10px] font-semibold uppercase tracking-[0.06em] text-ink-2">{t("detail.reportId")}</span>
                  <span className="h-3 w-px shrink-0 bg-line" aria-hidden />
                  <div dir="ltr" className="inline-flex min-w-0 max-w-full items-center gap-0.5 rounded-md border border-line/80 bg-surface-2/80 py-0.5 ps-2 pe-0.5">
                    <p className="min-w-0 truncate font-mono text-[11px] font-semibold tracking-wide text-ink" title={r.localId}>{r.localId}</p>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className={`h-6 w-6 shrink-0 ${idCopy === "ok" ? "text-[#1F7A45] dark:text-[#3DDC97]" : "text-ink-2 hover:text-ink"}`}
                      onClick={() => void copyReportId(r.localId, setIdCopy)}
                      aria-label={t("detail.copyId")}
                      title={t("detail.copyId")}
                    >
                      {idCopy === "ok" ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setPanelOpen(false)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface-2 px-2 text-[11px] font-semibold text-ink-2 hover:bg-surface hover:text-ink"
                aria-label={t("detail.hide")}
                title={t("detail.hide")}
              >
                <HideChevron size={14} aria-hidden />
                {t("detail.hide")}
              </button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-8 w-8 shrink-0 rounded-lg border border-line text-ink-2 hover:bg-surface-2 hover:text-ink"
                onClick={() => select(null)}
                aria-label={t("detail.closeAll")}
                title={t("detail.closeAll")}
              >
                <X size={15} strokeWidth={2.5} />
              </Button>
            </div>
          </div>
          {r ? (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <PriorityBadge priority={r.priority} score={r.score} />
              <StatusChip status={r.status} />
              {isDelayed(r) ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-dashed border-ink/40 px-2 py-0.5 text-[11px] font-semibold text-ink-2">
                  <Clock size={11} aria-hidden /> {t("detail.delayed", { d: formatDuration(r.delaySeconds) })}
                </span>
              ) : null}
              {idCopy === "ok" ? <p role="status" className="text-[11px] font-semibold text-[#1F7A45] dark:text-[#3DDC97]">{t("detail.idCopied")}</p> : null}
              {idCopy === "err" ? <p role="alert" className="text-[11px] text-[#C8325A] dark:text-[#FF8A80]">{t("detail.copyFailed")}</p> : null}
            </div>
          ) : null}
        </header>

        {showReviewBanner ? (
          <div
            role="status"
            className={`border-b px-5 py-2.5 text-sm ${otherViewers.length > 0 ? "border-[#b45309]/35 bg-[#b45309]/10 text-[#7c2d12] dark:border-[#fbbf24]/35 dark:bg-[#fbbf24]/10 dark:text-[#fde68a]" : "border-tile-navy/25 bg-tile-navy/10 text-tile-navy dark:border-[var(--focus)]/30 dark:bg-[var(--focus)]/10 dark:text-[#cfe6f8]"}`}
          >
            <p className="flex items-start gap-2 font-semibold leading-snug">
              <Eye size={15} className="mt-0.5 shrink-0" aria-hidden />
              <span>
                {otherViewers.length > 0
                  ? t("detail.reviewBanner", { names: otherViewers.map((viewer) => viewer.name).join(" · ") })
                  : t("detail.reviewSelf")}
              </span>
            </p>
          </div>
        ) : null}

        {detail.isLoading && <Spinner label={t("common.loading")} />}
        {detail.isError && !r && <div className="p-5"><ErrorBanner message={t("conn.noData")} onRetry={() => detail.refetch()} /></div>}

        {r && (
          <>
            <div className="space-y-2 px-5 py-4">
              <Button
                type="button"
                variant="outline"
                aria-pressed={reviewing}
                disabled={reviewLock.claim.isPending || reviewLock.release.isPending}
                className={`pressable h-auto w-full items-start justify-start gap-3 whitespace-normal rounded-xl px-3 py-2.5 text-start ${reviewing ? "border-tile-navy/40 bg-tile-navy/10 dark:border-[var(--focus)]/40 dark:bg-[var(--focus)]/10" : "bg-surface-2"}`}
                aria-label={reviewing ? t("detail.reviewStop") : t("detail.reviewStart")}
                title={t("detail.reviewHint")}
                onClick={() => setReviewing((on) => !on)}
              >
                <span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg ${reviewing ? "bg-tile-navy text-white dark:bg-[var(--focus)] dark:text-[#0e151c]" : "bg-card text-tile-navy dark:text-[var(--focus)]"}`}>
                  <Eye size={16} aria-hidden />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="font-semibold leading-5">{reviewing ? t("detail.reviewStop") : t("detail.reviewStart")}</span>
                  <span className="text-[11px] font-medium leading-4 text-ink-2">{t("detail.reviewHint")}</span>
                </span>
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={!hasLocation(r)}
                className="pressable h-auto w-full justify-start gap-3 rounded-xl bg-surface-2 px-3 py-2.5"
                aria-label={hasLocation(r) ? t("reports.showOnMapLabel", { hazard: t(hazardKey(r.hazardType)) }) : t("map.searchNoLocation")}
                title={hasLocation(r) ? t("reports.showOnMap") : t("map.searchNoLocation")}
                onClick={() => {
                  if (!hasLocation(r)) return;
                  dismissReport(r.id);
                  navigate(mapFocusPath(r.id));
                }}
              >
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-card text-tile-navy dark:text-[var(--focus)]">
                  <MapIcon size={16} aria-hidden />
                </span>
                <span className="flex-1 text-start">{t("reports.showOnMap")}</span>
                <ChevronRight className="text-ink-2 rtl:rotate-180" size={16} aria-hidden />
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={pdfState === "busy"}
                className="pressable h-auto w-full justify-start gap-3 rounded-xl bg-surface-2 px-3 py-2.5"
                aria-label={t("detail.pdfLabel")}
                title={t("detail.pdfLabel")}
                onClick={() => {
                  setPdfState("busy");
                  void downloadReportPdf(
                    buildReportSheet(r, lang),
                    `sahm-${r.localId.replace(/[^\w.-]+/g, "_").slice(0, 48)}.pdf`,
                  ).then(() => setPdfState("idle"), () => setPdfState("err"));
                }}
              >
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-card text-tile-crimson">
                  <FileDown size={16} aria-hidden />
                </span>
                <span className="flex-1 text-start">{pdfState === "busy" ? t("detail.pdfWorking") : t("detail.pdf")}</span>
              </Button>
              {pdfState === "err" && <p role="alert" className="text-xs font-semibold text-[#C8325A] dark:text-[#FF8A80]">{t("detail.pdfFailed")}</p>}
              {r.overridden && (
                <p className="rounded-lg bg-surface-2 p-3 text-sm">
                  <strong>{t("detail.overriddenBy", { name: r.overriddenBy ?? "" })}</strong>
                  {r.overrideReason ? `: ${r.overrideReason}` : ""}
                  <br />
                  <span className="text-ink-2">{t("detail.systemSuggested", { p: t(priorityKey(r.systemPriority)) })}</span>
                </p>
              )}
            </div>

            <Section>
              <div className="space-y-3">
                <ScoreBreakdown r={r} />
                {weather && <WeatherReadout weather={weather} />}
                {(r.breakdown.meta.locationReason || r.breakdown.meta.clusterReason) && (
                  <ul className="space-y-1 text-sm text-ink-2">
                    {r.breakdown.meta.locationReason && <li>{extraReasonText(r.breakdown.meta.locationReason, t)}</li>}
                    {r.breakdown.meta.clusterReason && <li>{extraReasonText(r.breakdown.meta.clusterReason, t)}</li>}
                  </ul>
                )}
              </div>
            </Section>

            <Section>
              <div className="space-y-3">
                <div className="overflow-hidden rounded-xl border border-line shadow-sm">
                  <div className={`flex items-center justify-between gap-3 px-3 py-3 text-white ${STATUS_TONE[r.status].well}`}>
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold leading-tight text-white">{t("detail.status")}</h3>
                      <p className="mt-0.5 truncate text-xs font-medium text-white/85">{t(statusKey(r.status))}</p>
                    </div>
                    {(() => {
                      const Current = STATUS_TONE[r.status].icon;
                      return (
                        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/15" aria-hidden>
                          <Current size={20} />
                        </span>
                      );
                    })()}
                  </div>
                  <div role="radiogroup" aria-label={t("detail.status")} className="grid grid-cols-2 gap-px bg-line">
                    {STATUSES.map((s: Status) => {
                      const on = r.status === s;
                      const tone = STATUS_TONE[s];
                      const Icon = tone.icon;
                      return (
                        <button
                          key={s}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          disabled={setStatus.isPending}
                          onClick={() => r.status !== s && setStatus.mutate({ id: r.id, status: s })}
                          className={`flex items-center gap-2.5 px-3 py-3 text-start transition-colors disabled:opacity-60 ${on ? `${tone.soft} outline outline-2 -outline-offset-2 ${tone.ring}` : "bg-surface hover:bg-surface-2"}`}
                        >
                          <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg text-white shadow-sm ${tone.well}`} aria-hidden>
                            <Icon size={15} />
                          </span>
                          <span className={`min-w-0 flex-1 text-sm font-semibold leading-snug ${on ? "text-ink" : "text-ink-2"}`}>{t(statusKey(s))}</span>
                          {on ? <Check size={16} className="shrink-0 text-ink" strokeWidth={2.75} aria-hidden /> : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {setStatus.isError && <ErrorBanner message={t("ovr.error")} />}
                {r.status === "resolved" && (
                  <StatusActionForm kind="reopen-report" clusterId={r.clusterId} reportId={r.id} count={1} />
                )}
              </div>
            </Section>

            <Section title={t("ovr.title")}>
              <OverrideForm r={r} />
            </Section>

            <Section title={t("detail.text")}>
              <CitizenNote description={r.description} signals={r.arabicSignals} flashKey={r.id} />
            </Section>

            <Section title={t("detail.location")}>
              <div className="space-y-3">
                {r.latitude !== null && r.longitude !== null ? (
                  <div className="flex items-center gap-3 rounded-xl border border-border bg-surface-2 px-3 py-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-card text-tile-navy dark:text-[var(--focus)]">
                      <MapPin size={18} aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p dir="ltr" className="text-start font-semibold tabular-nums tracking-wide">{r.latitude.toFixed(5)}, {r.longitude.toFixed(5)}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <AccuracyBadge accuracyM={r.locationAccuracyM} locationSource={r.locationSource} />
                        {r.locationAccuracyM !== null && <span className="text-xs text-ink-2">{t("detail.accuracy", { n: Math.round(r.locationAccuracyM) })}</span>}
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="h-8 w-8 shrink-0"
                      aria-label={copied ? t("detail.coordsCopied") : t("detail.copyPos")}
                      title={copied ? t("detail.coordsCopied") : t("detail.copyPos")}
                      onClick={() => {
                        void navigator.clipboard?.writeText(`${r.latitude}, ${r.longitude}`).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => {});
                      }}
                    >
                      {copied ? <Check size={15} /> : <Copy size={15} />}
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-border p-3 text-sm">
                    <span>{t("detail.noLocation")}</span>
                    <AccuracyBadge accuracyM={r.locationAccuracyM} locationSource={r.locationSource} />
                  </div>
                )}
                {(r.breakdown.meta.locationReason || r.breakdown.meta.clusterReason) && (
                  <ul className="space-y-1 text-sm text-ink-2">
                    {r.breakdown.meta.locationReason && <li>{extraReasonText(r.breakdown.meta.locationReason, t)}</li>}
                    {r.breakdown.meta.clusterReason && <li>{extraReasonText(r.breakdown.meta.clusterReason, t)}</li>}
                  </ul>
                )}
                <FactList>
                  {r.nearestFacility && (
                    <Fact label={t("detail.facility")}>
                      <span className="block">{r.nearestFacility}</span>
                      <span dir="ltr" className="mt-0.5 block whitespace-nowrap text-xs font-medium text-ink-2">{t("common.km", { n: r.facilityDistanceKm ?? 0 })}</span>
                    </Fact>
                  )}
                  <Fact label={t("detail.battery")} flashKey={r.battery !== null && r.battery <= 15 ? `${r.id}:battery` : null}>
                    <span dir="ltr" className={r.battery !== null && r.battery <= 15 ? "text-critical" : ""}>
                      {r.battery === null ? t("common.unknown") : `${r.battery}%`}
                    </span>
                  </Fact>
                </FactList>
              </div>
            </Section>

            <Section title={t("detail.times")} icon={<span className="grid h-8 w-8 place-items-center rounded-lg bg-surface-2 text-tile-navy dark:text-[var(--focus)]"><Clock size={16} aria-hidden /></span>}>
              <FactList>
                <Fact label={t("detail.created")}><span className="tabular-nums">{formatDateTime(r.createdAt)}</span></Fact>
                <Fact label={t("detail.received")}><span className="tabular-nums">{formatDateTime(r.receivedAt)}</span></Fact>
                <Fact label={t("detail.arrival")}>{isDelayed(r) ? t("detail.delayed", { d: formatDuration(r.delaySeconds) }) : t("detail.onTime")}</Fact>
              </FactList>
            </Section>

            <Section title={t("detail.cluster")} count={r.clusterSize}>
              {r.clusterSize > 1 && (
                <p className="mb-3 rounded-lg bg-surface-2 px-3 py-2 text-xs leading-5 text-ink">
                  {t("detail.clusterWhy", { hazard: t(hazardKey(r.hazardType)), m: 500, min: 30 })}
                  {r.breakdown.meta.clusterReason ? (
                    <span className="mt-1 block text-ink-2">{extraReasonText(r.breakdown.meta.clusterReason, t)}</span>
                  ) : null}
                </p>
              )}
              {r.clusterSize > 1 ? (
                <>
                  {(() => {
                    const memberIds = [r.id, ...r.clusterMembers.map((m) => m.id)];
                    const selectedInCluster = memberIds.filter((id) => selectedIds.includes(id)).length;
                    return (
                      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm font-semibold" role="status">
                        <span>{t("detail.clusterSelected", { n: selectedInCluster, m: r.clusterSize })}</span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setSelectedIds(memberIds, selectedId)}
                        >
                          {t("detail.clusterSelectAll")}
                        </Button>
                      </div>
                    );
                  })()}
                  <ul className="space-y-1.5">
                    <li className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-[var(--tile-navy)]"
                        checked={selectedIds.includes(r.id)}
                        aria-label={selectedIds.includes(r.id) ? t("detail.clusterMemberOn") : t("detail.clusterMemberOff")}
                        onChange={() => {
                          const next = selectedIds.includes(r.id)
                            ? selectedIds.filter((id) => id !== r.id)
                            : [...selectedIds, r.id];
                          setSelectedIds(next, next.includes(r.id) ? r.id : next[0] ?? null);
                        }}
                      />
                      <PriorityBadge priority={r.priority} />
                      <span dir="ltr" className="font-semibold">{r.localId.slice(0, 8)}</span>
                    </li>
                    {r.clusterMembers.map((m) => (
                      <li key={m.id} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-[var(--tile-navy)]"
                          checked={selectedIds.includes(m.id)}
                          aria-label={selectedIds.includes(m.id) ? t("detail.clusterMemberOn") : t("detail.clusterMemberOff")}
                          onChange={() => {
                            const next = selectedIds.includes(m.id)
                              ? selectedIds.filter((id) => id !== m.id)
                              : [...selectedIds, m.id];
                            setSelectedIds(next, next.includes(m.id) ? m.id : selectedId);
                          }}
                        />
                        <PriorityBadge priority={m.priority} />
                        <span dir="ltr" className="text-ink-2">{m.localId.slice(0, 8)}</span>
                        {m.distanceM !== null && <span className="tabular-nums text-ink-2">{t("common.meters", { n: m.distanceM })}</span>}
                        <Button type="button" variant="outline" size="sm" className="ms-auto" onClick={() => select(m.id)}>{t("detail.openReport")}</Button>
                      </li>
                    ))}
                  </ul>
                  <ClusterActions r={r} selectedIds={selectedIds} />
                </>
              ) : (
                <p className="text-sm text-ink-2">{t("detail.noCluster")}</p>
              )}
            </Section>
          </>
        )}
      </Card>
    </>
  );
}
