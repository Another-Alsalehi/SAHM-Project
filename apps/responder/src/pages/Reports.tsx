import { ClipboardList, Clock, MapPin, Search, Siren, Users, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { HAZARD_TYPES, PRIORITIES, STATUSES, type Priority, type Report } from "@sahm/api-zod";
import { useReports, useResolvedReports } from "@sahm/api-client-react";
import { Button, Card, Checkbox, EmptyState, ErrorBanner, Input, Label, PriorityBadge, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Spinner, StatusChip, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui";
import { useI18n } from "../i18n";
import { cn } from "@/lib/utils";
import { formatDayLabel, localDayKey } from "../lib/calendar";
import { mapFocusPath } from "../lib/mapSearch";
import { HAZARD_ICON, hasLocation, hazardKey, isDelayed, isOpen, priorityKey, statusKey } from "../lib/meta";
import { dismissZoneAlert, useGeofence, zoneForPoint } from "../lib/geofence";
import { dismissReport, noteReportIds } from "../lib/newReports";
import { DEFAULT_FILTERS, useUi, type ReportFilters } from "../state";

const PRIORITY_RANK = { critical: 0, high: 1, medium: 2, low: 3 } as const;
const PRIORITY_RING: Record<Priority, string> = {
  critical: "var(--critical)",
  high: "var(--high)",
  medium: "var(--medium)",
  low: "var(--low)",
};

/** Counts from zero once, when the page first has numbers to show. */
function useOpenCount(active: boolean) {
  const reduceAtStart = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [progress, setProgress] = useState(reduceAtStart ? 1 : 0);
  const finished = useRef(reduceAtStart);
  useEffect(() => {
    if (!active || finished.current) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      finished.current = true;
      setProgress(1);
      return;
    }
    let frame = 0;
    let cancelled = false;
    const start = performance.now();
    const duration = 1100;
    setProgress(0);
    const tick = (now: number) => {
      if (cancelled) return;
      const t = Math.min(1, (now - start) / duration);
      setProgress(1 - (1 - t) ** 3);
      if (t < 1) frame = requestAnimationFrame(tick);
      else finished.current = true;
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [active]);
  return progress;
}

/** A full dial. Each arc is one priority that is actually in the list, in that priority's own color. */
function ReportDial({ rows, size = 76, progress = 1 }: { rows: Report[]; size?: number; progress?: number }) {
  const { t } = useI18n();
  const total = rows.length;
  const parts = PRIORITIES.map((priority) => ({ priority, count: rows.filter((r) => r.priority === priority).length })).filter((part) => part.count > 0);
  const stroke = size < 70 ? 7 : 8;
  const radius = (size - stroke) / 2;
  const turn = 2 * Math.PI * radius;
  const gap = parts.length > 1 ? 3.5 : 0;
  let cursor = 0;
  let remain = progress * turn;
  const label = [t("reports.count", { n: total }), ...parts.map((part) => `${t(priorityKey(part.priority))} ${part.count}`)].join(". ");
  const shown = Math.round(total * progress);
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--surface-2)" strokeWidth={stroke} />
        {total > 0 && parts.map((part) => {
          const length = (part.count / total) * turn;
          const visible = Math.min(length, Math.max(0, remain));
          remain -= length;
          const share = length > 0 ? visible / length : 0;
          const drawn = visible <= 0.4 ? 0 : Math.max(visible - gap * share, 0.8);
          const node = drawn > 0.4 ? (
            <circle
              key={part.priority}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={PRIORITY_RING[part.priority]}
              strokeWidth={stroke}
              strokeDasharray={`${drawn} ${turn - drawn}`}
              strokeDashoffset={-cursor}
            >
              <title>{`${t(priorityKey(part.priority))} ${part.count}`}</title>
            </circle>
          ) : null;
          cursor += length;
          return node;
        })}
      </svg>
      <span className={cn("pointer-events-none absolute inset-0 grid place-items-center overflow-hidden font-semibold tabular-nums leading-none", size < 70 ? "text-lg" : "text-xl")}>
        <span key={shown} className="count-rise">{shown}</span>
      </span>
    </div>
  );
}
const HIGHLIGHT_MS = 8000;
/** When the breath began. Survives a row moving in the table, which would otherwise restart the animation. */
const highlightStarted = new Map<string, number>();

/** Drops the highlight after one play. A real unmount (a filter hiding the row) ends it so a later mount does not restart the breath. */
function ArriveWatch({ id, onEnd }: { id: string; onEnd: (id: string) => void }) {
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;
  useEffect(() => {
    let stayed = false;
    const mark = window.setTimeout(() => {
      stayed = true;
    }, 0);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const stop = window.setTimeout(() => onEndRef.current(id), reduce ? HIGHLIGHT_MS : HIGHLIGHT_MS + 400);
    return () => {
      window.clearTimeout(mark);
      window.clearTimeout(stop);
      if (stayed) onEndRef.current(id);
    };
  }, [id]);
  return null;
}

export function Reports() {
  const { t, lang, dir, formatAgo, formatDuration } = useI18n();
  const [, navigate] = useLocation();
  const { filters, setFilters, resetFilters, select, selectReport, selectedId, selectedIds } = useUi();
  const dayLocale = lang === "ar" ? "ar-OM-u-nu-latn" : "en-GB";
  const [unseen, setUnseen] = useState<string[]>([]);
  const [pulsing, setPulsing] = useState<ReadonlySet<string>>(() => new Set());
  const [arrived, setArrived] = useState("");
  const reports = useReports();
  // The live list holds open reports only; resolved ones are fetched just when the filter can show them.
  const wantResolved = filters.status === "resolved" || filters.status === "all";
  const resolved = useResolvedReports("all", { enabled: wantResolved });
  const source = useMemo(
    () => (wantResolved ? [...(reports.data ?? []), ...(resolved.data ?? [])] : (reports.data ?? [])),
    [wantResolved, reports.data, resolved.data],
  );

  const idKey = (reports.data ?? []).map((r) => r.id).join("\n");
  useEffect(() => {
    if (!reports.data) return;
    const { unseen: next, fresh } = noteReportIds(reports.data.map((r) => r.id));
    setUnseen(next);
    if (fresh.length === 0) return;
    const now = performance.now();
    for (const id of fresh) {
      if (!highlightStarted.has(id)) highlightStarted.set(id, now);
    }
    setPulsing((current) => {
      const merged = new Set(current);
      for (const id of fresh) merged.add(id);
      return merged;
    });
    const names = fresh.map((id) => {
      const report = reports.data?.find((item) => item.id === id);
      return report ? t(hazardKey(report.hazardType)) : "";
    }).filter(Boolean);
    if (names.length > 0) setArrived(names.map((hazard) => t("reports.arrived", { hazard })).join(". "));
  }, [idKey, reports.data, t]);

  const unseenSet = useMemo(() => new Set(unseen), [unseen]);
  // Moving a row (a new sort order) detaches it, and the browser starts the breath from the top.
  // Put it back to the time already elapsed before the browser paints.
  useLayoutEffect(() => {
    const rows = document.querySelectorAll<HTMLTableRowElement>("tr.report-arrive");
    rows.forEach((row) => {
      const id = row.dataset.reportId;
      const start = id ? highlightStarted.get(id) : undefined;
      if (start == null) return;
      const elapsed = performance.now() - start;
      if (elapsed < 80 || elapsed >= HIGHLIGHT_MS) return;
      const running = row.getAnimations().find((item): item is CSSAnimation => item instanceof CSSAnimation && item.animationName === "report-arrive");
      if (!running) return;
      const current = Number(running.currentTime ?? 0);
      if (Math.abs(current - elapsed) > 200) running.currentTime = elapsed;
    });
  });
  const endHighlight = (id: string) => {
    highlightStarted.delete(id);
    setPulsing((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  };
  const forget = (id: string) => {
    setUnseen(dismissReport(id));
    setPulsing((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  };
  const openReport = (id: string) => {
    forget(id);
    dismissZoneAlert(id);
    const report = source.find((row) => row.id === id);
    if (!report) {
      select(id);
      return;
    }
    const members =
      report.clusterSize > 1
        ? source.filter((row) => row.clusterId === report.clusterId).map((row) => row.id)
        : [report.id];
    selectReport(
      { id: report.id, clusterId: report.clusterId, clusterSize: report.clusterSize },
      members,
    );
  };
  const showOnMap = (report: Report) => {
    if (!hasLocation(report)) return;
    forget(report.id);
    navigate(mapFocusPath(report.id));
  };

  const rows = useMemo(() => {
    const needle = filters.q.trim().toLowerCase();
    const list = source.filter((r) =>
      (filters.hazard === "all" || r.hazardType === filters.hazard) &&
      (filters.priority === "all" || r.priority === filters.priority) &&
      (filters.status === "all" || (filters.status === "open" ? isOpen(r) : r.status === filters.status)) &&
      (!filters.clustersOnly || r.clusterSize > 1) &&
      (!filters.delayedOnly || isDelayed(r)) &&
      (!filters.weatherOnly || r.weatherEscalation > 0) &&
      (!filters.day || localDayKey(r.receivedAt || r.createdAt) === filters.day) &&
      (!needle || r.localId.toLowerCase().includes(needle) || (r.description ?? "").toLowerCase().includes(needle)),
    );
    const sorters: Record<ReportFilters["sort"], (a: typeof list[number], b: typeof list[number]) => number> = {
      priority: (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.score - a.score || +new Date(b.createdAt) - +new Date(a.createdAt),
      newest: (a, b) => +new Date(b.receivedAt) - +new Date(a.receivedAt),
      oldest: (a, b) => +new Date(a.receivedAt) - +new Date(b.receivedAt),
      score: (a, b) => b.score - a.score,
      // Nearest relevant facility first; reports without a distance sink to the end.
      facility: (a, b) => {
        const da = a.facilityDistanceKm;
        const db = b.facilityDistanceKm;
        const aMissing = da == null || !Number.isFinite(da);
        const bMissing = db == null || !Number.isFinite(db);
        if (aMissing !== bMissing) return aMissing ? 1 : -1;
        if (!aMissing && !bMissing && da !== db) return da - db;
        return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.score - a.score;
      },
    };
    return [...list].sort(sorters[filters.sort]);
  }, [source, filters]);

  const priorityCounts = useMemo(() => {
    const needle = filters.q.trim().toLowerCase();
    const list = source.filter((r) =>
      (filters.hazard === "all" || r.hazardType === filters.hazard) &&
      (filters.status === "all" || (filters.status === "open" ? isOpen(r) : r.status === filters.status)) &&
      (!filters.clustersOnly || r.clusterSize > 1) &&
      (!filters.delayedOnly || isDelayed(r)) &&
      (!filters.weatherOnly || r.weatherEscalation > 0) &&
      (!filters.day || localDayKey(r.receivedAt || r.createdAt) === filters.day) &&
      (!needle || r.localId.toLowerCase().includes(needle) || (r.description ?? "").toLowerCase().includes(needle)),
    );
    return Object.fromEntries(PRIORITIES.map((priority) => [priority, list.filter((r) => r.priority === priority).length])) as Record<Priority, number>;
  }, [source, filters]);

  const countProgress = useOpenCount(source.length > 0);
  const geofence = useGeofence();
  const zoneAlertSet = useMemo(() => new Set(geofence.alerts), [geofence.alerts]);
  const zoneHits = source.filter((report) => zoneAlertSet.has(report.id)).length;
  const filtersDirty =
    filters.q !== DEFAULT_FILTERS.q ||
    filters.hazard !== DEFAULT_FILTERS.hazard ||
    filters.priority !== DEFAULT_FILTERS.priority ||
    filters.status !== DEFAULT_FILTERS.status ||
    filters.clustersOnly !== DEFAULT_FILTERS.clustersOnly ||
    filters.delayedOnly !== DEFAULT_FILTERS.delayedOnly ||
    filters.weatherOnly !== DEFAULT_FILTERS.weatherOnly ||
    filters.day !== DEFAULT_FILTERS.day ||
    filters.sort !== DEFAULT_FILTERS.sort;
  const field = "h-9 w-full bg-surface-2 shadow-none";
  const check = (label: string, key: "clustersOnly" | "delayedOnly" | "weatherOnly") => (
    <div className="flex items-center gap-2">
      <Checkbox id={`filter-${key}`} checked={filters[key]} onCheckedChange={(value) => setFilters({ [key]: value === true })} />
      <Label htmlFor={`filter-${key}`} className="font-normal text-ink">{label}</Label>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="relative h-[5.5rem] max-md:h-auto max-md:min-h-[5.5rem] max-md:pe-[2.75rem]" style={{ filter: "drop-shadow(0 1px 1px rgb(15 23 32 / 0.08))" }}>
        <header
          className="relative flex min-h-[5.5rem] flex-col overflow-hidden rounded-s-xl border border-e-0 border-line bg-surface max-md:rounded-e-xl md:absolute md:inset-y-0 md:start-0 md:end-[2.75rem]"
          style={{
            maskImage: `radial-gradient(circle at ${dir === "rtl" ? "left" : "right"} center, transparent calc(2.75rem - 2px), #000 2.75rem)`,
            WebkitMaskImage: `radial-gradient(circle at ${dir === "rtl" ? "left" : "right"} center, transparent calc(2.75rem - 2px), #000 2.75rem)`,
          }}
        >
          <div className="flex h-11 shrink-0 items-center gap-2 bg-[var(--accent-scarlet)] px-3 pe-12 text-white">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-white/15" aria-hidden>
              <ClipboardList size={15} />
            </span>
            <h1 className="min-w-0 truncate text-sm font-bold">{t("reports.title")}</h1>
            <p className="sr-only">{t("reports.lead")}</p>
          </div>
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto px-3 pe-12 max-md:flex-wrap max-md:overflow-visible max-md:py-1.5" role="group" aria-label={t("reports.priority")}>
            {PRIORITIES.map((priority) => {
              const on = filters.priority === priority;
              return (
                <button
                  key={priority}
                  type="button"
                  aria-pressed={on}
                  aria-label={`${t(priorityKey(priority))} ${priorityCounts[priority]}`}
                  onClick={() => setFilters({ priority: on ? "all" : priority })}
                  className={cn("inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-1 text-[11px] font-semibold", on ? "border-transparent bg-surface-2 text-ink" : "border-line text-ink-2 hover:text-ink")}
                >
                  <span className={cn("h-2 w-2 shrink-0 rounded-full", priority === "critical" ? "bg-critical" : priority === "high" ? "bg-high" : priority === "medium" ? "bg-medium" : "bg-low")} aria-hidden />
                  <span aria-hidden>{t(priorityKey(priority))}</span>
                  <span className="inline-grid overflow-hidden tabular-nums" aria-hidden>
                    <span key={Math.round(priorityCounts[priority] * countProgress)} className="count-rise">{Math.round(priorityCounts[priority] * countProgress)}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </header>
        <div className="absolute end-0 z-10 w-[5.5rem] max-md:top-1/2 max-md:h-[5.5rem] max-md:-translate-y-1/2 md:inset-y-0">
          <svg viewBox="0 0 88 88" className="pointer-events-none h-full w-full" style={{ transform: dir === "rtl" ? "scaleX(-1)" : undefined }} aria-hidden>
            <circle cx="44" cy="44" r="46" fill="var(--surface)" />
            <circle cx="44" cy="44" r="42.4" fill="none" stroke="var(--line)" strokeWidth="1.5" strokeLinecap="round" strokeDasharray={`${2 * Math.PI * 42.4 * (292 / 360)} ${2 * Math.PI * 42.4 * (68 / 360)}`} strokeDashoffset={-(2 * Math.PI * 42.4 * (68 / 360)) / 2} />
          </svg>
          <div className="absolute inset-0 grid place-items-center">
            <ReportDial rows={rows} size={62} progress={countProgress} />
          </div>
        </div>
        <p className="sr-only" role="status" aria-live="polite">{arrived}</p>
      </div>

      <div className="space-y-3 border-y border-line py-3">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-ink-2">{t("reports.search")}</span>
          <span className="relative block">
            <Search size={15} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-2" aria-hidden />
            <Input className={`${field} ps-9`} value={filters.q} onChange={(e) => setFilters({ q: e.target.value })} />
          </span>
        </label>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <label className="block min-w-0">
            <span className="mb-1 block text-xs font-medium text-ink-2">{t("reports.hazard")}</span>
            <Select value={filters.hazard} onValueChange={(value) => setFilters({ hazard: value as ReportFilters["hazard"] })}>
              <SelectTrigger aria-label={t("reports.hazard")} className={field}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("common.all")}</SelectItem>
                {HAZARD_TYPES.map((h) => <SelectItem key={h} value={h}>{t(hazardKey(h))}</SelectItem>)}
              </SelectContent>
            </Select>
          </label>
          <label className="block min-w-0">
            <span className="mb-1 block text-xs font-medium text-ink-2">{t("reports.priority")}</span>
            <Select value={filters.priority} onValueChange={(value) => setFilters({ priority: value as ReportFilters["priority"] })}>
              <SelectTrigger aria-label={t("reports.priority")} className={field}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("common.all")}</SelectItem>
                {PRIORITIES.map((p) => <SelectItem key={p} value={p}>{t(priorityKey(p))}</SelectItem>)}
              </SelectContent>
            </Select>
          </label>
          <label className="block min-w-0">
            <span className="mb-1 block text-xs font-medium text-ink-2">{t("reports.status")}</span>
            <Select value={filters.status} onValueChange={(value) => setFilters({ status: value as ReportFilters["status"] })}>
              <SelectTrigger aria-label={t("reports.status")} className={field}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="open">{t("reports.showOpen")}</SelectItem>
                <SelectItem value="all">{t("common.all")}</SelectItem>
                {STATUSES.map((s) => <SelectItem key={s} value={s}>{t(statusKey(s))}</SelectItem>)}
              </SelectContent>
            </Select>
          </label>
          <label className="block min-w-0">
            <span className="mb-1 block text-xs font-medium text-ink-2">{t("reports.sort")}</span>
            <Select value={filters.sort} onValueChange={(value) => setFilters({ sort: value as ReportFilters["sort"] })}>
              <SelectTrigger aria-label={t("reports.sort")} className={field}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="priority">{t("reports.sortPriority")}</SelectItem>
                <SelectItem value="newest">{t("reports.sortNewest")}</SelectItem>
                <SelectItem value="oldest">{t("reports.sortOldest")}</SelectItem>
                <SelectItem value="score">{t("reports.sortScore")}</SelectItem>
                <SelectItem value="facility">{t("reports.sortFacility")}</SelectItem>
              </SelectContent>
            </Select>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          {check(t("reports.onlyClusters"), "clustersOnly")}
          {check(t("reports.onlyDelayed"), "delayedOnly")}
          {check(t("reports.onlyWeather"), "weatherOnly")}
          {filters.day ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--neon-bar-edge)_50%,transparent)] bg-[color-mix(in_srgb,var(--neon-bar-mid)_14%,transparent)] px-2.5 py-1 text-xs font-semibold text-ink">
              {t("reports.dayFilter", { day: formatDayLabel(filters.day, dayLocale) })}
              <button
                type="button"
                className="grid h-5 w-5 place-items-center rounded-full text-ink-2 hover:bg-surface-2 hover:text-ink"
                aria-label={t("reports.clearDay")}
                onClick={() => setFilters({ day: null })}
              >
                <X size={12} aria-hidden />
              </button>
            </span>
          ) : null}
          {filtersDirty && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="ms-auto h-8 gap-1.5 border-line bg-surface px-2.5 text-ink hover:bg-surface-2"
              onClick={resetFilters}
            >
              <X size={14} aria-hidden />
              {t("reports.clear")}
            </Button>
          )}
        </div>
      </div>

      {zoneHits > 0 && (
        <p role="status" className="flex items-center gap-2 rounded-xl border border-tile-crimson/40 bg-tile-crimson/10 px-3 py-2 text-sm font-semibold text-ink">
          <Siren size={16} className="shrink-0 text-tile-crimson" aria-hidden />
          {t("reports.zoneBanner", { n: zoneHits })}
        </p>
      )}

      <Card className="overflow-hidden">
        {reports.isLoading || (wantResolved && resolved.isLoading) ? <Spinner label={t("common.loading")} />
          : (reports.isError && !reports.data) || (wantResolved && resolved.isError && !resolved.data) ? <div className="p-4"><ErrorBanner message={t("conn.noData")} onRetry={() => { void reports.refetch(); if (wantResolved) void resolved.refetch(); }} /></div>
          : rows.length === 0 ? (
            <EmptyState title={t("reports.empty")} hint={t("reports.emptyHint")}
              action={<Button type="button" variant="outline" size="sm" className="mt-2" onClick={resetFilters}>{t("reports.clear")}</Button>} />
          ) : (
              <Table className="reports-table min-w-[980px]">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    {(["col.priority", "col.hazard", "col.text", "col.place", "col.cluster", "col.received", "col.status", "col.map"] as const).map((c) => (
                      <TableHead key={c} scope="col">{t(c)}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => {
                    const Icon = HAZARD_ICON[r.hazardType];
                    const isNew = unseenSet.has(r.id);
                    const zoneHit =
                      r.latitude != null && r.longitude != null
                        ? zoneForPoint(r.latitude, r.longitude, geofence.zones)
                        : null;
                    const inZone = zoneAlertSet.has(r.id) || !!zoneHit;
                    const located = hasLocation(r);
                    const hazard = t(hazardKey(r.hazardType));
                    const rowSelected = selectedIds.includes(r.id) || selectedId === r.id;
                    return (
                      <TableRow
                        key={r.id}
                        tabIndex={0}
                        aria-selected={rowSelected}
                        onClick={() => openReport(r.id)}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            openReport(r.id);
                          }
                        }}
                        onAnimationEnd={(e) => {
                          if (e.target !== e.currentTarget || e.animationName !== "report-arrive") return;
                          const start = highlightStarted.get(r.id);
                          if (start != null && performance.now() - start < HIGHLIGHT_MS - 250) return;
                          endHighlight(r.id);
                        }}
                        data-report-id={r.id}
                        className={`cursor-pointer hover:bg-surface-2 ${rowSelected ? "bg-surface-2" : ""} ${zoneHit ? "ring-1 ring-inset ring-tile-crimson/40" : ""} ${isNew ? "report-new" : ""} ${isNew && pulsing.has(r.id) ? "report-arrive" : ""}`}
                      >
                        {isNew && pulsing.has(r.id) && <ArriveWatch id={r.id} onEnd={endHighlight} />}
                        <TableCell><PriorityBadge priority={r.priority} score={r.score} />{r.overridden && <span className="ms-1 text-xs text-ink-2">*</span>}</TableCell>
                        <TableCell>
                          <span className="flex flex-wrap items-center gap-2 font-semibold">
                            <Icon size={18} className="text-ink-2" aria-hidden />
                            {hazard}
                            {zoneHit && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-tile-crimson px-2 py-0.5 text-xs font-bold text-white">
                                <Siren size={12} aria-hidden />
                                {t("reports.zoneTag", { name: zoneHit.name })}
                              </span>
                            )}
                            {!zoneHit && inZone && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-tile-crimson px-2 py-0.5 text-xs font-bold text-white">
                                <Siren size={12} aria-hidden />
                                {t("reports.zoneAlert")}
                              </span>
                            )}
                            {isNew && (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-[var(--focus)] py-0.5 ps-2 pe-0.5 text-xs font-bold text-white dark:text-[#0e151c]">
                                {t("reports.new")}
                                <button
                                  type="button"
                                  className="rounded-full p-0.5 hover:bg-black/10"
                                  aria-label={t("reports.dismissNew")}
                                  onClick={(e) => { e.stopPropagation(); forget(r.id); }}
                                  onKeyDown={(e) => e.stopPropagation()}
                                >
                                  <X size={12} aria-hidden />
                                </button>
                              </span>
                            )}
                          </span>
                        </TableCell>
                        <TableCell dir="auto" className="max-w-64 truncate text-muted-foreground">{r.description ?? "–"}</TableCell>
                        <TableCell className="text-muted-foreground">{r.nearestFacility ? `${r.nearestFacility} · ${t("common.km", { n: r.facilityDistanceKm ?? 0 })}` : "–"}</TableCell>
                        <TableCell>{r.clusterSize > 1 ? <span className="inline-flex items-center gap-1 font-semibold text-tile-purple dark:text-[#b58ae0]"><Users size={14} aria-hidden />×{r.clusterSize}</span> : "–"}</TableCell>
                        <TableCell>
                          <span className="block">{formatAgo(r.receivedAt)}</span>
                          {isDelayed(r) && <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Clock size={12} aria-hidden />{t("detail.delayed", { d: formatDuration(r.delaySeconds) })}</span>}
                        </TableCell>
                        <TableCell><StatusChip status={r.status} /></TableCell>
                        <TableCell>
                          <span className="inline-flex" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={!located}
                              aria-label={located ? t("reports.showOnMapLabel", { hazard }) : t("map.searchNoLocation")}
                              title={located ? t("reports.showOnMapLabel", { hazard }) : t("map.searchNoLocation")}
                              onClick={() => showOnMap(r)}
                            >
                              <MapPin size={14} aria-hidden />
                              {t("reports.showOnMap")}
                            </Button>
                          </span>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
          )}
      </Card>
    </div>
  );
}
