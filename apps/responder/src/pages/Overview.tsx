import { CloudRain, Clock, Hourglass, OctagonAlert, Timer, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { useFacilities, useReports, useResolvedReports, useSummary } from "@sahm/api-client-react";
import { MapView, type Layers } from "../components/MapView";
import { MonthCalendar } from "../components/MonthCalendar";
import { QueueList } from "../components/QueueList";
import { WeatherOutlookCard } from "../components/WeatherOutlookCard";
import { HazardChart, WilayatChart } from "../components/WilayatChart";
import { Button, Card, EmptyState, ErrorBanner, KpiTile, ResponseTimeTile, Spinner } from "../components/ui";
import { useI18n } from "../i18n";
import { countReportsByDay } from "../lib/calendar";
import { mapWilayatPath } from "../lib/mapSearch";
import { isOpen } from "../lib/meta";
import { wilayatBounds } from "../lib/wilayat";
import { DEFAULT_FILTERS, useUi } from "../state";

const LAYERS: Layers = { reports: true, clusters: true, facilities: true, delayed: true, notes: true, heatmap: false, wadis: false, fuel: false, radar: false };

type ChartView = "wilayat" | "hazard";

const chartSeg = "grid h-full place-items-center px-2.5 text-[11px] font-semibold whitespace-nowrap";
const chartOn = "bg-tile-navy text-white";
const chartOff = "text-ink-2 hover:bg-surface-2/80 hover:text-ink";

export function Overview() {
  const { t, formatDuration } = useI18n();
  const [, navigate] = useLocation();
  const { setFilters, select, selectedId } = useUi();
  const reports = useReports();
  const resolved = useResolvedReports("all");
  const summary = useSummary();
  const facilities = useFacilities();
  const [layers] = useState(LAYERS);
  const [chartView, setChartView] = useState<ChartView>("wilayat");

  const open = useMemo(() => (reports.data ?? []).filter(isOpen), [reports.data]);
  const dayCounts = useMemo(
    () => countReportsByDay([...(reports.data ?? []), ...(resolved.data ?? [])]),
    [reports.data, resolved.data],
  );
  const go = (patch: Partial<typeof DEFAULT_FILTERS>) => {
    setFilters({ ...DEFAULT_FILTERS, ...patch });
    navigate("/reports");
  };
  const openDay = (day: string) => {
    setFilters({ ...DEFAULT_FILTERS, status: "all", day, sort: "newest" });
    navigate("/reports");
  };
  const openWilayatOnMap = (wilayatEn: string) => {
    if (!wilayatBounds(wilayatEn)) return;
    select(null);
    navigate(mapWilayatPath(wilayatEn));
  };
  const s = summary.data;
  const firstActionValue =
    s == null ? undefined : s.timeToFirstAction.medianSeconds == null ? null : formatDuration(s.timeToFirstAction.medianSeconds);
  const resolveValue =
    s == null ? undefined : s.timeToResolve.medianSeconds == null ? null : formatDuration(s.timeToResolve.medianSeconds);

  return (
    <div className="space-y-6">
      <h1 className="sr-only">{t("overview.title")}</h1>
      <div className="grid items-stretch gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(16rem,0.85fr)]">
        <div className="grid gap-4 sm:grid-cols-2">
          <KpiTile tone="crimson" motion="alert" icon={OctagonAlert} label={t("kpi.critical")} note={t("kpi.criticalNote")} count={s?.critical} onClick={() => go({ priority: "critical" })} />
          <KpiTile tone="navy" motion="rain" icon={CloudRain} label={t("kpi.weather")} note={t("kpi.weatherNote")} count={s?.weatherEscalated} onClick={() => go({ weatherOnly: true })} />
          <KpiTile tone="purple" motion="gather" icon={Users} label={t("kpi.clusters")} note={t("kpi.clustersNote")} count={s?.clusters} onClick={() => go({ clustersOnly: true })} />
          <KpiTile tone="green" motion="clock" icon={Clock} label={t("kpi.delayed")} note={t("kpi.delayedNote")} count={s?.delayed} onClick={() => go({ delayedOnly: true })} />
        </div>
        <Card className="relative flex min-h-64 flex-col overflow-hidden rounded-2xl border-white/60 bg-white/40 p-4 shadow-[0_10px_28px_rgb(15_23_32/0.08),inset_0_1px_0_rgb(255_255_255/0.7)] backdrop-blur-xl dark:border-white/15 dark:bg-white/[0.05] dark:shadow-[0_12px_32px_rgb(0_0_0/0.32),inset_0_1px_0_rgb(255_255_255/0.16)]" aria-labelledby="breakdown-h">
          <span aria-hidden className="pointer-events-none absolute -top-8 end-4 h-24 w-28 rounded-full bg-tile-navy opacity-25 blur-2xl dark:opacity-50" />
          <div className="relative flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 id="breakdown-h" className="text-sm font-bold">{chartView === "wilayat" ? t("chart.wilayats") : t("chart.hazards")}</h2>
              <p className="mb-2 text-xs text-ink-2">{chartView === "wilayat" ? t("chart.wilayatNote") : t("chart.hazardNote")}</p>
            </div>
            <div role="group" aria-label={t("chart.viewLabel")} className="inline-flex h-8 shrink-0 overflow-hidden rounded-lg border border-line bg-surface/70 backdrop-blur-sm">
              <button
                type="button"
                aria-pressed={chartView === "wilayat"}
                onClick={() => setChartView("wilayat")}
                className={`${chartSeg} ${chartView === "wilayat" ? chartOn : chartOff}`}
              >
                {t("chart.viewWilayats")}
              </button>
              <button
                type="button"
                aria-pressed={chartView === "hazard"}
                onClick={() => setChartView("hazard")}
                className={`${chartSeg} border-s border-line ${chartView === "hazard" ? chartOn : chartOff}`}
              >
                {t("chart.viewHazards")}
              </button>
            </div>
          </div>
          <div className="relative min-h-0 flex-1" key={chartView}>
            {reports.isLoading ? <Spinner label={t("common.loading")} /> : chartView === "wilayat" ? <WilayatChart rows={open} onSelectWilayat={openWilayatOnMap} /> : <HazardChart rows={open} />}
          </div>
        </Card>
      </div>

      <WeatherOutlookCard />

      <section
        className="response-times relative overflow-hidden rounded-2xl border border-white/60 bg-white/40 shadow-[0_10px_28px_rgb(15_23_32/0.08),inset_0_1px_0_rgb(255_255_255/0.7)] backdrop-blur-xl dark:border-white/15 dark:bg-white/[0.05] dark:shadow-[0_12px_32px_rgb(0_0_0/0.32),inset_0_1px_0_rgb(255_255_255/0.16)]"
        aria-labelledby="response-times-h"
      >
        <div className="relative border-b border-line/70 px-4 py-3">
          <h2 id="response-times-h" className="text-sm font-bold text-ink">{t("kpi.responseSection")}</h2>
          <p className="mt-0.5 max-w-2xl text-xs leading-5 text-ink-2">{t("kpi.responseNote")}</p>
        </div>
        <div className="relative grid gap-3 p-4 sm:grid-cols-2">
          <ResponseTimeTile
            tone="navy"
            motion="gather"
            icon={Timer}
            label={t("kpi.firstAction")}
            value={firstActionValue}
            emptyLabel={t("kpi.responseTooFew")}
            method={t("kpi.responseMethod")}
            sampleLabel={t("kpi.responseSample", { n: s?.timeToFirstAction.sampleSize ?? "…" })}
          />
          <ResponseTimeTile
            tone="purple"
            motion="clock"
            icon={Hourglass}
            label={t("kpi.resolveTime")}
            value={resolveValue}
            emptyLabel={t("kpi.responseTooFew")}
            method={t("kpi.responseMethod")}
            sampleLabel={t("kpi.responseSample", { n: s?.timeToResolve.sampleSize ?? "…" })}
          />
        </div>
      </section>

      <MonthCalendar counts={dayCounts} onSelectDay={openDay} />

      {(summary.isError && !s) && <ErrorBanner message={t("conn.noData")} onRetry={() => summary.refetch()} />}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="map-frame relative h-[460px]">
          <MapView className="map-surface h-full" reports={open} facilities={facilities.data ?? []} layers={layers} selectedId={selectedId} onSelect={select} />
          <span className="pointer-events-none absolute start-3 top-3 z-10 inline-flex items-center gap-2 rounded-full border border-[#1F7A45]/25 bg-surface/90 px-2.5 py-1 text-xs font-bold tracking-wide text-[#1F7A45] shadow-sm backdrop-blur-sm dark:border-[#3DDC97]/30 dark:text-[#3DDC97]">
            <span className="relative grid h-2.5 w-2.5 place-items-center" aria-hidden>
              <span className="live-ping absolute inset-0 rounded-full bg-current" />
              <span className="h-2 w-2 rounded-full bg-current" />
            </span>
            {t("overview.live")}
          </span>
        </div>
        <Card className="flex max-h-[460px] flex-col overflow-hidden" aria-labelledby="queue-h">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <h2 id="queue-h" className="font-bold">{t("overview.queue")}</h2>
            <Button type="button" variant="link" className="h-auto px-0" onClick={() => go({})}>{t("overview.viewAll")}</Button>
          </div>
          <div className="overflow-y-auto">
            {reports.isLoading ? <Spinner label={t("common.loading")} />
              : reports.isError && !reports.data ? <div className="p-4"><ErrorBanner message={t("conn.noData")} onRetry={() => reports.refetch()} /></div>
              : open.length === 0 ? <EmptyState title={t("overview.queueEmpty")} hint={t("reports.emptyHint")} />
              : <QueueList reports={open.slice(0, 12)} />}
          </div>
        </Card>
      </div>
    </div>
  );
}
