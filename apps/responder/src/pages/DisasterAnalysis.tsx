import type { DisasterCompareResult, DisasterWindowStats, HazardType } from "@sahm/api-zod";
import { HAZARD_TYPES } from "@sahm/api-zod";
import { useDisasterCompare } from "@sahm/api-client-react";
import { CircleMarker, MapContainer, TileLayer, useMap } from "react-leaflet";
import { GitCompareArrows, MapPinned, Plus, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { DayPicker } from "../components/DayPicker";
import { Button, EmptyState, ErrorBanner, Spinner } from "../components/ui";
import { useI18n, type Key } from "../i18n";
import { localDayKey } from "../lib/calendar";
import { hazardKey } from "../lib/meta";
import { cn } from "@/lib/utils";

const OMAN_CENTER: [number, number] = [21.5, 57];
const MAX_WINDOWS = 4;
const MIN_WINDOWS = 2;

type DraftWindow = { from: string; to: string };

const WINDOW_TONES = [
  {
    border: "border-tile-navy/35",
    title: "text-tile-navy dark:text-[var(--focus)]",
    panel: "border-tile-navy/25 bg-tile-navy/5",
    titleSoft: "text-tile-navy dark:text-[var(--focus)]",
    swatch: "bg-tile-navy",
    map: { color: "#0f766e", fillColor: "#14b8a6" },
  },
  {
    border: "border-[color-mix(in_srgb,var(--accent-scarlet)_40%,var(--line))]",
    title: "text-[var(--accent-scarlet)]",
    panel: "border-[color-mix(in_srgb,var(--accent-scarlet)_30%,var(--line))] bg-[color-mix(in_srgb,var(--accent-scarlet)_8%,transparent)]",
    titleSoft: "text-[var(--accent-scarlet)]",
    swatch: "bg-[var(--accent-scarlet)]",
    map: { color: "#be123c", fillColor: "#e11d48" },
  },
  {
    border: "border-tile-purple/40",
    title: "text-tile-purple",
    panel: "border-tile-purple/30 bg-tile-purple/10",
    titleSoft: "text-tile-purple",
    swatch: "bg-tile-purple",
    map: { color: "#6b4a7a", fillColor: "#8b5cf6" },
  },
  {
    border: "border-high/40",
    title: "text-high",
    panel: "border-high/30 bg-high/10",
    titleSoft: "text-high",
    swatch: "bg-high",
    map: { color: "#b84a0b", fillColor: "#f59e0b" },
  },
] as const;

const WINDOW_TITLE_KEYS = [
  "disaster.disaster1",
  "disaster.disaster2",
  "disaster.disaster3",
  "disaster.disaster4",
] as const satisfies readonly Key[];

function FitPoints({ points }: { points: Array<[number, number]> }) {
  const map = useMap();
  useEffect(() => {
    if (points.length === 0) {
      map.setView(OMAN_CENTER, 6);
      return;
    }
    if (points.length === 1) {
      map.setView(points[0]!, 10);
      return;
    }
    map.fitBounds(points, { padding: [28, 28], maxZoom: 11 });
  }, [map, points]);
  return null;
}

function StatCard({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface-2/40 px-3 py-3">
      <p className="text-[11px] font-semibold text-ink-2">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums text-ink">{value}</p>
      {note ? <p className="mt-1 text-[11px] leading-snug text-ink-2">{note}</p> : null}
    </div>
  );
}

function WindowResults({
  title,
  toneIndex,
  stats,
  formatDuration,
  hazardLabel,
}: {
  title: string;
  toneIndex: number;
  stats: DisasterWindowStats;
  formatDuration: (seconds: number) => string;
  hazardLabel: (hazard: string) => string;
}) {
  const { t } = useI18n();
  const tone = WINDOW_TONES[toneIndex] ?? WINDOW_TONES[0]!;
  const response =
    stats.medianResponseSeconds == null
      ? t("disaster.responseTooFew")
      : formatDuration(stats.medianResponseSeconds);
  return (
    <section className={cn("rounded-xl border bg-surface p-3 shadow-sm", tone.border)}>
      <h3 className={cn("text-sm font-bold", tone.title)}>{title}</h3>
      <p className="mt-0.5 text-[11px] tabular-nums text-ink-2" dir="ltr">
        {stats.from} → {stats.to}
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <StatCard label={t("disaster.total")} value={String(stats.totalReports)} />
        <StatCard
          label={t("disaster.response")}
          value={response}
          note={t("disaster.responseSample", { n: stats.responseSampleSize })}
        />
      </div>

      <div className="mt-4">
        <h4 className="text-xs font-bold text-ink">{t("disaster.hazards")}</h4>
        {stats.hazards.length === 0 ? (
          <p className="mt-1 text-xs text-ink-2">{t("disaster.none")}</p>
        ) : (
          <ul className="mt-2 space-y-1">
            {stats.hazards.map((row) => (
              <li key={row.hazardType} className="flex items-center justify-between gap-2 rounded-lg bg-surface-2/50 px-2 py-1.5 text-xs">
                <span className="font-semibold text-ink">{hazardLabel(row.hazardType)}</span>
                <span className="tabular-nums font-bold text-ink">{row.count}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div>
          <h4 className="text-xs font-bold text-ink">{t("disaster.density")}</h4>
          <p className="mt-1 rounded-lg border border-tile-navy/20 bg-tile-navy/10 px-2.5 py-1.5 text-[11px] leading-snug text-ink dark:border-[color-mix(in_srgb,var(--focus)_28%,transparent)] dark:bg-[color-mix(in_srgb,var(--focus)_12%,transparent)] dark:text-[#d7f5ef]">
            {t("disaster.densityNote")}
          </p>
          {stats.densityHotspots.length === 0 ? (
            <p className="mt-2 text-xs text-ink-2">{t("disaster.none")}</p>
          ) : (
            <ul className="mt-2 space-y-1">
              {stats.densityHotspots.map((spot) => (
                <li key={`d-${spot.latitude}-${spot.longitude}`} className="rounded-lg bg-surface-2/50 px-2 py-1.5 text-[11px]">
                  <p className="font-bold tabular-nums text-ink" dir="ltr">
                    {spot.latitude.toFixed(2)}, {spot.longitude.toFixed(2)}
                  </p>
                  <p className="text-ink-2">{t("disaster.reportsAt", { n: spot.reportCount })}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h4 className="text-xs font-bold text-ink">{t("disaster.severity")}</h4>
          <p className="mt-1 rounded-lg border border-[color-mix(in_srgb,var(--accent-scarlet)_28%,var(--line))] bg-[color-mix(in_srgb,var(--accent-scarlet)_10%,transparent)] px-2.5 py-1.5 text-[11px] leading-snug text-ink">
            {t("disaster.severityNote")}
          </p>
          {stats.severityHotspots.length === 0 ? (
            <p className="mt-2 text-xs text-ink-2">{t("disaster.none")}</p>
          ) : (
            <ul className="mt-2 space-y-1">
              {stats.severityHotspots.map((spot) => (
                <li key={`s-${spot.latitude}-${spot.longitude}`} className="rounded-lg bg-surface-2/50 px-2 py-1.5 text-[11px]">
                  <p className="font-bold tabular-nums text-ink" dir="ltr">
                    {spot.latitude.toFixed(2)}, {spot.longitude.toFixed(2)}
                  </p>
                  <p className="text-ink-2">
                    {t("disaster.severityAt", { load: spot.severityLoad, n: spot.reportCount })}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

function CompareMap({ data }: { data: DisasterCompareResult }) {
  const { t } = useI18n();
  const points = useMemo(
    () => data.windows.flatMap((window) => window.mapPoints.map((p) => [p.latitude, p.longitude] as [number, number])),
    [data],
  );

  return (
    <section className="overflow-hidden rounded-xl border border-line bg-surface shadow-sm">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <MapPinned size={14} className="text-tile-navy dark:text-[var(--focus)]" aria-hidden />
        <h3 className="text-sm font-bold text-ink">{t("disaster.map")}</h3>
        <span className="ms-auto inline-flex flex-wrap items-center justify-end gap-3 text-[10px] font-semibold text-ink-2">
          {data.windows.map((_, index) => {
            const tone = WINDOW_TONES[index] ?? WINDOW_TONES[0]!;
            return (
              <span key={index} className="inline-flex items-center gap-1">
                <span className={cn("h-2.5 w-2.5 rounded-full", tone.swatch)} aria-hidden />
                {t(WINDOW_TITLE_KEYS[index]!)}
              </span>
            );
          })}
        </span>
      </div>
      <div className="h-72">
        <MapContainer center={OMAN_CENTER} zoom={6} className="h-full w-full" scrollWheelZoom={false}>
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <FitPoints points={points} />
          {data.windows.map((window, windowIndex) => {
            const tone = WINDOW_TONES[windowIndex] ?? WINDOW_TONES[0]!;
            return window.mapPoints.map((point, index) => (
              <CircleMarker
                key={`${windowIndex}-${index}`}
                center={[point.latitude, point.longitude]}
                radius={5}
                pathOptions={{ ...tone.map, fillOpacity: 0.7, weight: 1 }}
              />
            ));
          })}
        </MapContainer>
      </div>
    </section>
  );
}

function emptyWindow(): DraftWindow {
  return { from: "", to: "" };
}

export function DisasterAnalysis() {
  const { t, formatDuration } = useI18n();
  const today = localDayKey(new Date());
  const [drafts, setDrafts] = useState<DraftWindow[]>(() => [emptyWindow(), emptyWindow()]);
  const [submitted, setSubmitted] = useState<DraftWindow[] | null>(null);

  const rangeError = drafts.some((draft) => draft.from && draft.to && draft.from > draft.to)
    ? t("disaster.rangeOrder")
    : null;
  const ready = drafts.every((draft) => draft.from && draft.to) && !rangeError;
  const compare = useDisasterCompare(submitted);

  const hazardLabel = (hazard: string) => {
    if ((HAZARD_TYPES as readonly string[]).includes(hazard)) return t(hazardKey(hazard as HazardType));
    return hazard;
  };

  const setDraft = (index: number, patch: Partial<DraftWindow>) => {
    setDrafts((current) => current.map((draft, i) => (i === index ? { ...draft, ...patch } : draft)));
  };

  const addWindow = () => {
    setDrafts((current) => (current.length >= MAX_WINDOWS ? current : [...current, emptyWindow()]));
  };

  const removeWindow = (index: number) => {
    setDrafts((current) => (current.length <= MIN_WINDOWS ? current : current.filter((_, i) => i !== index)));
  };

  return (
    <div className="space-y-4">
      <header className="rounded-xl border border-line bg-surface shadow-sm">
        <div className="flex items-center gap-2 rounded-t-xl bg-[var(--accent-scarlet)] px-3 py-2 text-white">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-white/15" aria-hidden>
            <GitCompareArrows size={15} />
          </span>
          <h1 className="min-w-0 truncate text-sm font-bold">{t("disaster.title")}</h1>
        </div>
        <div className="space-y-3 px-3 py-3">
          <p className="text-sm text-ink-2">{t("disaster.lead")}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <StatCard
              label={t("disaster.total")}
              value={compare.data ? String(compare.data.windows.reduce((n, w) => n + w.totalReports, 0)) : "—"}
              note={t("disaster.totalNote")}
            />
            <StatCard
              label={t("disaster.response")}
              value={
                compare.data
                  ? (() => {
                      const samples = compare.data.windows
                        .map((w) => w.medianResponseSeconds)
                        .filter((v): v is number => v != null);
                      if (samples.length === 0) return t("disaster.responseTooFew");
                      const avg = samples.reduce((n, v) => n + v, 0) / samples.length;
                      return formatDuration(avg);
                    })()
                  : "—"
              }
              note={t("disaster.responseMethod")}
            />
          </div>
        </div>
      </header>

      <section className="rounded-xl border border-line bg-surface p-3 shadow-sm" aria-labelledby="disaster-compare-h">
        <h2 id="disaster-compare-h" className="text-sm font-bold text-ink">{t("disaster.compare")}</h2>
        <p className="mt-1 text-xs text-ink-2">{t("disaster.compareLead")}</p>

        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          {drafts.map((draft, index) => {
            const tone = WINDOW_TONES[index] ?? WINDOW_TONES[0]!;
            return (
              <div key={index} className={cn("rounded-xl border p-3", tone.panel)}>
                <div className="mb-2 flex items-center gap-1.5">
                  <p className={cn("min-w-0 flex-1 text-xs font-bold", tone.titleSoft)}>
                    {t(WINDOW_TITLE_KEYS[index]!)}
                  </p>
                  {drafts.length > MIN_WINDOWS ? (
                    <button
                      type="button"
                      className="grid h-7 w-7 place-items-center rounded-md text-ink-2 hover:bg-surface hover:text-ink"
                      aria-label={t("disaster.removeWindow")}
                      onClick={() => removeWindow(index)}
                    >
                      <X size={14} aria-hidden />
                    </button>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <DayPicker
                    id={`disaster-w${index}-from`}
                    label={t("disaster.from")}
                    value={draft.from}
                    max={draft.to || today}
                    onChange={(from) => setDraft(index, { from })}
                  />
                  <DayPicker
                    id={`disaster-w${index}-to`}
                    label={t("disaster.to")}
                    value={draft.to}
                    min={draft.from || undefined}
                    max={today}
                    onChange={(to) => setDraft(index, { to })}
                  />
                </div>
              </div>
            );
          })}
        </div>

        {rangeError ? <p role="alert" className="mt-2 text-xs text-tile-crimson">{rangeError}</p> : null}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            type="button"
            className="h-9"
            disabled={!ready || compare.isFetching}
            onClick={() => setSubmitted(drafts.map((draft) => ({ ...draft })))}
          >
            {t("disaster.start")}
          </Button>
          {drafts.length < MAX_WINDOWS ? (
            <Button type="button" variant="outline" size="sm" className="h-9" onClick={addWindow}>
              <Plus size={14} aria-hidden />
              {t("disaster.addWindow")}
            </Button>
          ) : null}
          {submitted ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9"
              onClick={() => {
                setSubmitted(null);
                setDrafts([emptyWindow(), emptyWindow()]);
              }}
            >
              {t("disaster.clear")}
            </Button>
          ) : null}
          <p className="text-[11px] text-ink-2">{t("disaster.windowCount", { n: drafts.length, max: MAX_WINDOWS })}</p>
        </div>
      </section>

      <section className="space-y-3" aria-labelledby="disaster-results-h">
        <div>
          <h2 id="disaster-results-h" className="text-sm font-bold text-ink">{t("disaster.results")}</h2>
          <p className="text-xs text-ink-2">{t("disaster.resultsLead")}</p>
        </div>

        {!submitted ? (
          <EmptyState title={t("disaster.emptyTitle")} hint={t("disaster.emptyNote")} />
        ) : compare.isLoading ? (
          <Spinner label={t("common.loading")} />
        ) : compare.isError ? (
          <ErrorBanner message={t("disaster.error")} />
        ) : compare.data ? (
          <>
            <div className="grid gap-3 lg:grid-cols-2">
              {compare.data.windows.map((stats, index) => (
                <WindowResults
                  key={`${stats.from}-${stats.to}-${index}`}
                  title={t(WINDOW_TITLE_KEYS[index]!)}
                  toneIndex={index}
                  stats={stats}
                  formatDuration={formatDuration}
                  hazardLabel={hazardLabel}
                />
              ))}
            </div>
            <CompareMap data={compare.data} />
            <aside className="rounded-xl border border-line bg-surface-2/40 px-3.5 py-3" aria-labelledby="disaster-method-h">
              <h3 id="disaster-method-h" className="text-xs font-bold text-ink">{t("disaster.methodTitle")}</h3>
              <ul className="mt-2 space-y-2 text-xs leading-relaxed text-ink-2">
                <li className="flex gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-tile-navy dark:bg-[var(--focus)]" aria-hidden />
                  <span>{t("disaster.methodResponse")}</span>
                </li>
                <li className="flex gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-scarlet)]" aria-hidden />
                  <span>{t("disaster.methodHotspots")}</span>
                </li>
              </ul>
            </aside>
          </>
        ) : null}
      </section>
    </div>
  );
}
