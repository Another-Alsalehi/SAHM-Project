import type { AuditEvent } from "@sahm/api-zod";
import { useAuditLog } from "@sahm/api-client-react";
import { Check, ChevronDown, Copy, FilePenLine, MapPin, ScrollText, Search, ShieldAlert, Users, Workflow, X, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import { DayPicker } from "../components/DayPicker";
import { Button, EmptyState, ErrorBanner, Input, Label, Spinner, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui";
import { useI18n, type Key } from "../i18n";
import { isAuditEventNew, readAuditLastVisit, writeAuditLastVisit } from "../lib/auditSeen";
import { localDayKey } from "../lib/calendar";
import { cn } from "@/lib/utils";
import { useUi } from "../state";

const REPORT_CHANGE_ACTIONS = new Set(["status_change", "priority_override", "priority_confirmed"]);

function activityStats(events: ReadonlyArray<AuditEvent>, day: string) {
  let operations = 0;
  let failedLogins = 0;
  let reportChanges = 0;
  const actors = new Set<string>();
  for (const event of events) {
    if (localDayKey(event.createdAt) !== day) continue;
    operations += 1;
    if (event.action === "login_failed") failedLogins += 1;
    if (REPORT_CHANGE_ACTIONS.has(event.action)) reportChanges += 1;
    if (event.action !== "login_failed" && event.actor.trim()) actors.add(event.actor.trim().toLowerCase());
  }
  return { operations, activeUsers: actors.size, failedLogins, reportChanges };
}

const ACTION_TONE: Record<string, string> = {
  report_created: "bg-tile-navy",
  priority_confirmed: "bg-tile-green",
  priority_override: "bg-tile-crimson",
  status_change: "bg-tile-purple",
  login: "bg-[#3d6f99]",
  login_failed: "bg-tile-crimson",
  map_note: "bg-[#b45309]",
};

const KNOWN: Record<string, true> = {
  "act.report_created": true,
  "act.priority_override": true,
  "act.priority_confirmed": true,
  "act.status_change": true,
  "act.login": true,
  "act.login_failed": true,
  "act.map_note": true,
};

async function copyText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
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
    return ok;
  } catch {
    return false;
  }
}

function CopyPlace({ value }: { value: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="inline-flex h-5 items-center gap-1 rounded-md px-1 text-[11px] font-semibold text-ink-2 hover:bg-surface-2 hover:text-ink"
      aria-label={copied ? t("detail.coordsCopied") : t("detail.copyPos")}
      onClick={() => {
        void copyText(value).then((ok) => {
          if (!ok) return;
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
      {copied ? t("detail.coordsCopied") : t("detail.copyPos")}
    </button>
  );
}

function actionLabel(action: string, t: (key: Key, vars?: Record<string, string | number>) => string) {
  const key = `act.${action}`;
  return key in KNOWN ? t(key as Key) : action;
}

const STATUS_KEYS: Record<string, Key> = {
  new: "status.new",
  acknowledged: "status.acknowledged",
  dispatched: "status.dispatched",
  resolved: "status.resolved",
};

const PRIORITY_KEYS: Record<string, Key> = {
  critical: "priority.critical",
  high: "priority.high",
  medium: "priority.medium",
  low: "priority.low",
};

function statusLabel(value: string, t: (key: Key, vars?: Record<string, string | number>) => string) {
  return value in STATUS_KEYS ? t(STATUS_KEYS[value]!) : value;
}

function priorityLabel(value: string, t: (key: Key, vars?: Record<string, string | number>) => string) {
  return value in PRIORITY_KEYS ? t(PRIORITY_KEYS[value]!) : value;
}

function ChangeField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="text-[11px] font-semibold text-ink-2">{label}</div>
      <div className="font-medium text-ink">{children}</div>
    </div>
  );
}

function eventMatches(
  event: AuditEvent,
  needle: string,
  label: string,
  t: (key: Key, vars?: Record<string, string | number>) => string,
): boolean {
  if (!needle) return true;
  const from = typeof event.metadata.from === "string" ? event.metadata.from : "";
  const to = typeof event.metadata.to === "string" ? event.metadata.to : "";
  const hay = [
    event.actor,
    event.detail,
    event.action,
    label,
    event.reportId ?? "",
    event.batchId ?? "",
    typeof event.metadata.latitude === "number" ? event.metadata.latitude.toFixed(5) : "",
    typeof event.metadata.longitude === "number" ? event.metadata.longitude.toFixed(5) : "",
    typeof event.metadata.reason === "string" ? event.metadata.reason : "",
    from,
    to,
    from ? statusLabel(from, t) : "",
    to ? statusLabel(to, t) : "",
    from ? priorityLabel(from, t) : "",
    to ? priorityLabel(to, t) : "",
  ]
    .join("\n")
    .toLowerCase();
  return hay.includes(needle);
}

export function Audit() {
  const { t, formatDateTime } = useI18n();
  const { select } = useUi();
  const [, navigate] = useLocation();
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [q, setQ] = useState("");
  /** Frozen at mount so marks stay stable for this visit. */
  const [lastVisit] = useState(() => readAuditLastVisit());
  const today = localDayKey(new Date());

  const rangeError = from && to && from > to ? t("audit.rangeOrder") : null;
  const canQuery = !rangeError;
  const audit = useAuditLog(canQuery && from ? from : null, canQuery && to ? to : null);
  const todayAudit = useAuditLog(today, today);
  const filtered = Boolean(from || to || q.trim());
  const needle = q.trim().toLowerCase();
  const todayStats = useMemo(
    () => activityStats(todayAudit.data ?? [], today),
    [todayAudit.data, today],
  );
  const statsReady = todayAudit.isSuccess || todayAudit.isError;

  const pendingOpen = useRef<string[] | null>(null);
  useEffect(() => {
    if (pendingOpen.current) {
      setOpen(new Set(pendingOpen.current));
      pendingOpen.current = null;
      return;
    }
    setOpen(new Set());
  }, [from, to]);

  useEffect(() => {
    return () => {
      writeAuditLastVisit();
    };
  }, []);

  const groups = useMemo(() => {
    const by = new Map<string, AuditEvent[]>();
    for (const event of audit.data ?? []) {
      const label = actionLabel(event.action, t);
      if (!eventMatches(event, needle, label, t)) continue;
      const list = by.get(event.action);
      if (list) list.push(event);
      else by.set(event.action, [event]);
    }
    return [...by.entries()]
      .map(([action, events]) => ({
        action,
        events,
        newCount: events.reduce((n, event) => n + (isAuditEventNew(event.createdAt, lastVisit) ? 1 : 0), 0),
      }))
      .sort((a, b) => Date.parse(b.events[0].createdAt) - Date.parse(a.events[0].createdAt));
  }, [audit.data, lastVisit, needle, t]);

  /** While searching, open every group that still has matches so results are visible. */
  useEffect(() => {
    if (!needle) return;
    setOpen(new Set(groups.map((group) => group.action)));
  }, [needle, groups]);

  const totalNew = useMemo(() => groups.reduce((n, group) => n + group.newCount, 0), [groups]);

  const allOpen = groups.length > 0 && groups.every((group) => open.has(group.action));
  const noneOpen = open.size === 0;

  const toggleGroup = (action: string) => {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(action)) next.delete(action);
      else next.add(action);
      return next;
    });
  };

  const expandAll = () => setOpen(new Set(groups.map((group) => group.action)));
  const collapseAll = () => setOpen(new Set());

  const clearRange = () => {
    setFrom("");
    setTo("");
  };

  const clearSearch = () => setQ("");

  const showToday = (actions?: string[]) => {
    pendingOpen.current = actions ?? null;
    setFrom(today);
    setTo(today);
    setQ("");
  };

  const stats: Array<{
    key: string;
    label: Key;
    note: Key;
    count: number;
    icon: LucideIcon;
    tone: string;
    onClick: () => void;
  }> = [
    {
      key: "ops",
      label: "audit.statOps",
      note: "audit.statOpsNote",
      count: todayStats.operations,
      icon: Workflow,
      tone: "bg-tile-navy",
      onClick: () => showToday(),
    },
    {
      key: "users",
      label: "audit.statUsers",
      note: "audit.statUsersNote",
      count: todayStats.activeUsers,
      icon: Users,
      tone: "bg-tile-green",
      onClick: () => showToday(),
    },
    {
      key: "failed",
      label: "audit.statFailed",
      note: "audit.statFailedNote",
      count: todayStats.failedLogins,
      icon: ShieldAlert,
      tone: "bg-tile-crimson",
      onClick: () => showToday(["login_failed"]),
    },
    {
      key: "reports",
      label: "audit.statReportChanges",
      note: "audit.statReportChangesNote",
      count: todayStats.reportChanges,
      icon: FilePenLine,
      tone: "bg-tile-purple",
      onClick: () => showToday(["status_change", "priority_override", "priority_confirmed"]),
    },
  ];

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-line bg-surface shadow-sm" aria-labelledby="audit-stats-h">
        <div className="flex items-center gap-2 border-b border-line px-3 py-2">
          <h2 id="audit-stats-h" className="text-sm font-bold text-ink">{t("audit.statsTitle")}</h2>
          <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-bold tabular-nums text-ink-2">
            {t("audit.statsToday")}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2 p-3 lg:grid-cols-4">
          {stats.map((stat) => {
            const Icon = stat.icon;
            return (
              <button
                key={stat.key}
                type="button"
                onClick={stat.onClick}
                className="pressable flex flex-col gap-2 rounded-xl border border-line bg-surface-2/40 px-3 py-2.5 text-start hover:bg-surface-2"
                aria-label={`${t(stat.label)}: ${statsReady ? stat.count : "…"}. ${t(stat.note)}`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold leading-snug text-ink-2">{t(stat.label)}</span>
                  <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-lg text-white", stat.tone)} aria-hidden>
                    <Icon size={14} />
                  </span>
                </span>
                <span className="text-2xl font-bold tabular-nums leading-none text-ink">
                  {statsReady ? stat.count : "–"}
                </span>
                <span className="text-[11px] leading-snug text-ink-2">{t(stat.note)}</span>
              </button>
            );
          })}
        </div>
      </section>

      <header className="rounded-xl border border-line bg-surface shadow-sm">
        <div className={cn("flex items-center gap-2 bg-[var(--accent-scarlet)] px-3 py-2 text-white", "rounded-t-xl")}>
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-white/15" aria-hidden>
            <ScrollText size={15} />
          </span>
          <h1 className="min-w-0 truncate text-sm font-bold">{t("audit.title")}</h1>
          {totalNew > 0 ? (
            <span className="rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-bold tabular-nums">
              {t("audit.newCount", { n: totalNew })}
            </span>
          ) : null}
          <p className="sr-only">{t("audit.lead")}</p>
        </div>

        <div className="flex flex-wrap items-end gap-3 border-b border-line px-3 py-3">
          <div className="flex min-w-[14rem] flex-1 flex-col gap-1">
            <Label htmlFor="audit-q" className="text-[11px] font-semibold text-ink-2">{t("audit.search")}</Label>
            <div className="relative">
              <Search size={15} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-2" aria-hidden />
              <Input
                id="audit-q"
                type="search"
                value={q}
                onChange={(event) => setQ(event.target.value)}
                placeholder={t("audit.searchHint")}
                className="h-9 pe-9 ps-9"
                autoComplete="off"
              />
              {q ? (
                <button
                  type="button"
                  className="absolute end-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-md text-ink-2 hover:bg-surface-2 hover:text-ink"
                  aria-label={t("audit.clearSearch")}
                  onClick={clearSearch}
                >
                  <X size={14} aria-hidden />
                </button>
              ) : null}
            </div>
          </div>
          <DayPicker
            id="audit-from"
            label={t("audit.from")}
            value={from}
            max={to || today}
            onChange={setFrom}
          />
          <DayPicker
            id="audit-to"
            label={t("audit.to")}
            value={to}
            min={from || undefined}
            max={today}
            onChange={setTo}
          />
          <Button type="button" size="sm" variant="outline" className="h-9" disabled={!from && !to} onClick={clearRange}>
            {t("audit.clearRange")}
          </Button>
          {rangeError ? <p role="alert" className="basis-full text-xs text-tile-crimson">{rangeError}</p> : null}
        </div>

      </header>
      {audit.isLoading ? <Spinner label={t("common.loading")} />
        : audit.isError && !audit.data ? <ErrorBanner message={t("conn.noData")} onRetry={() => audit.refetch()} />
        : groups.length === 0 ? (
          <EmptyState
            title={needle ? t("audit.emptySearch") : filtered ? t("audit.emptyRange") : t("audit.empty")}
          />
        )
        : (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button type="button" size="sm" variant="outline" className="h-8" disabled={allOpen} onClick={expandAll}>
                {t("audit.expandAll")}
              </Button>
              <Button type="button" size="sm" variant="outline" className="h-8" disabled={noneOpen} onClick={collapseAll}>
                {t("audit.collapseAll")}
              </Button>
            </div>
            {groups.map((group) => {
              const expanded = open.has(group.action);
              const label = actionLabel(group.action, t);
              const panelId = `audit-${group.action}`;
              return (
                <section
                  key={group.action}
                  className={cn(
                    "overflow-hidden rounded-xl border border-line bg-surface",
                    group.newCount > 0 && "audit-group-new border-tile-navy/40 dark:border-[var(--focus)]/35",
                  )}
                >
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-controls={panelId}
                    onClick={() => toggleGroup(group.action)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-surface-2"
                  >
                    <ChevronDown size={16} aria-hidden className={cn("shrink-0 text-ink-2 transition-transform", expanded && "rotate-180")} />
                    <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", ACTION_TONE[group.action] ?? "bg-ink-2")} aria-hidden />
                    <span className="text-sm font-bold">{label}</span>
                    {group.newCount > 0 ? (
                      <span className="rounded-full bg-tile-navy px-2 py-0.5 text-[10px] font-bold text-white dark:bg-[var(--focus)] dark:text-[#0b1c2c]">
                        {t("audit.new")}
                      </span>
                    ) : null}
                    <span className="ms-auto rounded-full bg-surface-2 px-2 py-0.5 text-xs font-bold tabular-nums text-ink">{group.events.length}</span>
                    <span className="hidden whitespace-nowrap text-xs tabular-nums text-ink-2 sm:inline">{formatDateTime(group.events[0].createdAt)}</span>
                  </button>
                  {expanded ? (
                    <div id={panelId} className="border-t border-line">
                      <Table containerClassName="max-h-80 overflow-y-auto">
                        <TableHeader className="sticky top-0 z-10 bg-surface">
                          <TableRow className="hover:bg-transparent">
                            {(["col.time", "col.actor", "col.detail"] as const).map((column) => (
                              <TableHead key={column} scope="col">{t(column)}</TableHead>
                            ))}
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {group.events.map((event) => {
                            const isNew = isAuditEventNew(event.createdAt, lastVisit);
                            return (
                            <TableRow key={event.id} className={cn("align-top hover:bg-transparent", isNew && "audit-new")}>
                              <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">
                                <span className="inline-flex items-center gap-1.5">
                                  {formatDateTime(event.createdAt)}
                                  {isNew ? (
                                    <span className="rounded-full bg-tile-navy px-1.5 py-px text-[10px] font-bold text-white dark:bg-[var(--focus)] dark:text-[#0b1c2c]">
                                      {t("audit.new")}
                                    </span>
                                  ) : null}
                                </span>
                              </TableCell>
                              <TableCell dir="ltr" className="text-start">{event.actor}</TableCell>
                              <TableCell dir="auto" className="break-anywhere">
                                {event.action === "map_note" ? (
                                  <div className="space-y-1.5">
                                    <div>
                                      <div className="text-[11px] font-semibold text-ink-2">{t("audit.note")}</div>
                                      <div dir="auto" className="font-medium text-ink">{event.detail}</div>
                                    </div>
                                    {typeof event.metadata.areaSqM === "number" && event.metadata.areaSqM > 0 && (
                                      <div>
                                        <div className="text-[11px] font-semibold text-ink-2">{t("audit.area")}</div>
                                        <div className="inline-flex items-center rounded-md bg-[#0f766e]/15 px-1.5 py-0.5 text-xs font-bold tabular-nums text-[#0f766e] dark:bg-[#5eead4]/15 dark:text-[#5eead4]">
                                          {event.metadata.areaSqM >= 1_000_000
                                            ? t("map.areaKm", { n: event.metadata.areaSqM / 1_000_000 >= 10 ? (event.metadata.areaSqM / 1_000_000).toFixed(1) : (event.metadata.areaSqM / 1_000_000).toFixed(2) })
                                            : t("map.areaM", { n: Math.round(event.metadata.areaSqM) })}
                                        </div>
                                      </div>
                                    )}
                                    {typeof event.metadata.latitude === "number" && typeof event.metadata.longitude === "number" && (
                                      <div>
                                        <div className="text-[11px] font-semibold text-ink-2">{t("audit.place")}</div>
                                        <div className="flex flex-wrap items-center gap-1">
                                          <div dir="ltr" className="inline-flex items-center gap-1 rounded-md bg-surface-2 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-ink">
                                            <MapPin size={12} className={typeof event.metadata.areaSqM === "number" ? "text-[#0f766e]" : "text-[#b45309]"} aria-hidden />
                                            {event.metadata.latitude.toFixed(5)}, {event.metadata.longitude.toFixed(5)}
                                          </div>
                                          <CopyPlace value={`${event.metadata.latitude.toFixed(5)}, ${event.metadata.longitude.toFixed(5)}`} />
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                ) : event.action === "status_change" && typeof event.metadata.from === "string" && typeof event.metadata.to === "string" ? (
                                  <div className="space-y-1.5">
                                    <ChangeField label={t("audit.prevStatus")}>
                                      <span className="inline-flex rounded-md bg-surface-2 px-1.5 py-0.5 text-xs font-semibold">
                                        {statusLabel(event.metadata.from, t)}
                                      </span>
                                    </ChangeField>
                                    <ChangeField label={t("audit.nextStatus")}>
                                      <span className="inline-flex rounded-md bg-tile-purple/15 px-1.5 py-0.5 text-xs font-semibold text-tile-purple dark:text-[#b58ae0]">
                                        {statusLabel(event.metadata.to, t)}
                                      </span>
                                    </ChangeField>
                                    <ChangeField label={t("audit.changedBy")}>
                                      <span dir="ltr" className="text-sm">{event.actor}</span>
                                    </ChangeField>
                                    <ChangeField label={t("audit.changedAt")}>
                                      <span className="tabular-nums text-sm">{formatDateTime(event.createdAt)}</span>
                                    </ChangeField>
                                    {typeof event.metadata.reason === "string" && event.metadata.reason.trim() ? (
                                      <ChangeField label={t("audit.reason")}>
                                        <span dir="auto">{event.metadata.reason}</span>
                                      </ChangeField>
                                    ) : null}
                                  </div>
                                ) : event.action === "priority_override" && typeof event.metadata.from === "string" && typeof event.metadata.to === "string" ? (
                                  <div className="space-y-1.5">
                                    <ChangeField label={t("audit.prevPriority")}>
                                      <span className="inline-flex rounded-md bg-surface-2 px-1.5 py-0.5 text-xs font-semibold">
                                        {priorityLabel(event.metadata.from, t)}
                                      </span>
                                    </ChangeField>
                                    <ChangeField label={t("audit.nextPriority")}>
                                      <span className="inline-flex rounded-md bg-tile-crimson/15 px-1.5 py-0.5 text-xs font-semibold text-tile-crimson">
                                        {priorityLabel(event.metadata.to, t)}
                                      </span>
                                    </ChangeField>
                                    <ChangeField label={t("audit.changedBy")}>
                                      <span dir="ltr" className="text-sm">{event.actor}</span>
                                    </ChangeField>
                                    <ChangeField label={t("audit.changedAt")}>
                                      <span className="tabular-nums text-sm">{formatDateTime(event.createdAt)}</span>
                                    </ChangeField>
                                    {typeof event.metadata.reason === "string" && event.metadata.reason.trim() ? (
                                      <ChangeField label={t("audit.reason")}>
                                        <span dir="auto">{event.metadata.reason}</span>
                                      </ChangeField>
                                    ) : null}
                                  </div>
                                ) : (
                                  <>
                                    {event.detail}
                                    {typeof event.metadata.latitude === "number" && typeof event.metadata.longitude === "number" && (
                                      <span dir="ltr" className="mt-1 block text-xs tabular-nums text-ink-2">{event.metadata.latitude.toFixed(5)}, {event.metadata.longitude.toFixed(5)}</span>
                                    )}
                                  </>
                                )}
                                {event.batchId && (
                                  <span dir="ltr" className="ms-2 rounded-md bg-surface-2 px-1.5 py-0.5 text-xs text-ink-2" title={event.batchId}>{t("audit.batch", { id: event.batchId.slice(0, 8) })}</span>
                                )}
                                {event.reportId && (
                                  <Button type="button" variant="outline" size="sm" className="ms-2" onClick={() => { select(event.reportId); navigate("/reports"); }}>{t("detail.openReport")}</Button>
                                )}
                              </TableCell>
                            </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  ) : null}
                </section>
              );
            })}
          </div>
        )}
    </div>
  );
}
