import { useEffect, useMemo, useState } from "react";
import { useWeatherOutlook } from "@sahm/api-client-react";
import { Button, Card, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Spinner } from "./ui";
import { useI18n } from "../i18n";
import { listWilayatCentres } from "../lib/wilayat";
import { weatherCondition } from "../lib/weatherCondition";

const STORAGE_KEY = "sahm.outlookWilayat";
const DEFAULT_WILAYAT = "Muscat";

function readStoredWilayat(options: string[]): string {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && options.includes(saved)) return saved;
  } catch { /* ignore */ }
  if (options.includes(DEFAULT_WILAYAT)) return DEFAULT_WILAYAT;
  return options[0] ?? DEFAULT_WILAYAT;
}

function formatTemp(n: number | null): string {
  return n == null ? "—" : `${Math.round(n)}°`;
}

function formatPct(n: number | null): string {
  return n == null ? "—" : `${Math.round(n)}`;
}

/** Information-only Open-Meteo card. Location is a wilayat centre — no browser geolocation. */
export function WeatherOutlookCard() {
  const { t, lang } = useI18n();
  const wilayats = useMemo(() => listWilayatCentres(), []);
  const [wilayatEn, setWilayatEn] = useState(() => readStoredWilayat(wilayats.map((row) => row.en)));
  const selected = wilayats.find((row) => row.en === wilayatEn) ?? wilayats[0] ?? null;
  const outlook = useWeatherOutlook(selected?.lat ?? null, selected?.lng ?? null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, wilayatEn);
    } catch { /* ignore */ }
  }, [wilayatEn]);

  const locale = lang === "ar" ? "ar-OM-u-nu-latn" : "en-GB";
  const hourFmt = (iso: string) =>
    new Date(iso).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  const dayFmt = (date: string) =>
    new Date(`${date}T12:00:00`).toLocaleDateString(locale, { weekday: "short", day: "numeric" });

  const current = outlook.data?.current;
  const cond = weatherCondition(current?.weatherCode ?? null);
  const CurrentIcon = cond.Icon;
  const hours = (outlook.data?.hours ?? []).slice(0, 6);
  const days = (outlook.data?.days ?? []).slice(0, 5);
  const rainNow = hours[0]?.precipProbabilityPct ?? null;

  return (
    <Card
      className="relative flex flex-col overflow-hidden rounded-2xl border-white/60 bg-white/40 shadow-[0_10px_28px_rgb(15_23_32/0.08),inset_0_1px_0_rgb(255_255_255/0.7)] backdrop-blur-xl dark:border-white/15 dark:bg-white/[0.05] dark:shadow-[0_12px_32px_rgb(0_0_0/0.32),inset_0_1px_0_rgb(255_255_255/0.16)]"
      aria-labelledby="outlook-h"
    >
      <div className="relative flex flex-wrap items-start justify-between gap-3 border-b border-line/70 px-4 py-3">
        <div className="min-w-0">
          <h2 id="outlook-h" className="text-xl font-bold tracking-tight text-ink md:text-2xl">{t("outlook.title")}</h2>
        </div>
        <label className="flex min-w-[10rem] flex-col gap-1">
          <span className="text-[11px] font-semibold text-ink-2">{t("outlook.wilayat")}</span>
          <Select value={wilayatEn} onValueChange={setWilayatEn}>
            <SelectTrigger aria-label={t("outlook.wilayat")} className="h-8 w-full max-w-[14rem] bg-surface/80 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-64">
              {wilayats.map((row) => (
                <SelectItem key={row.en} value={row.en}>
                  {lang === "ar" ? row.ar : row.en}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
      </div>

      <div className="relative flex flex-1 flex-col gap-4 p-4">
        {outlook.isLoading ? <Spinner label={t("outlook.loading")} /> : null}

        {outlook.isError ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-ink-2">{t("outlook.unavailable")}</p>
            <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => void outlook.refetch()}>
              {t("outlook.retry")}
            </Button>
          </div>
        ) : null}

        {!outlook.isLoading && !outlook.isError && outlook.data && current?.temperatureC == null && hours.length === 0 && days.length === 0 ? (
          <p className="text-sm text-ink-2">{t("outlook.empty")}</p>
        ) : null}

        {!outlook.isLoading && !outlook.isError && outlook.data && (current?.temperatureC != null || hours.length > 0 || days.length > 0) ? (
          <>
            <div className="flex w-full flex-col gap-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
              <div className="flex items-center gap-3">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-tile-navy/10 text-tile-navy dark:bg-[var(--focus)]/15 dark:text-[var(--focus)]" aria-hidden>
                  <CurrentIcon size={28} />
                </span>
                <div>
                  <p className="text-3xl font-semibold tabular-nums leading-none text-ink">{formatTemp(current?.temperatureC ?? null)}</p>
                  <p className="mt-1 text-sm font-semibold text-ink">{t(cond.key)}</p>
                </div>
              </div>
              <dl className="flex flex-wrap items-stretch gap-x-0 gap-y-2 text-start sm:ms-auto">
                {current?.feelsLikeC != null ? (
                  <div className="min-w-[4.5rem] px-3 first:ps-0 sm:border-s sm:border-line/70 sm:first:border-s-0 sm:first:ps-0 sm:px-4">
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-ink-2">{t("outlook.feelsLikeLabel")}</dt>
                    <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink">{Math.round(current.feelsLikeC)}°</dd>
                  </div>
                ) : null}
                {rainNow != null ? (
                  <div className="min-w-[4.5rem] px-3 sm:border-s sm:border-line/70 sm:px-4">
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-ink-2">{t("outlook.rainLabel")}</dt>
                    <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink">{formatPct(rainNow)}%</dd>
                  </div>
                ) : null}
                {current?.windKmh != null ? (
                  <div className="min-w-[4.5rem] px-3 sm:border-s sm:border-line/70 sm:px-4">
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-ink-2">{t("outlook.windLabel")}</dt>
                    <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink">{Math.round(current.windKmh)} <span className="text-[11px] font-medium text-ink-2">{t("outlook.windUnit")}</span></dd>
                  </div>
                ) : null}
                {current?.humidityPct != null ? (
                  <div className="min-w-[4.5rem] px-3 pe-0 sm:border-s sm:border-line/70 sm:px-4 sm:pe-0">
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-ink-2">{t("outlook.humidityLabel")}</dt>
                    <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink">{Math.round(current.humidityPct)}%</dd>
                  </div>
                ) : null}
              </dl>
            </div>

            {hours.length > 0 ? (
              <div className="w-full">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-2">{t("outlook.hours")}</p>
                <ul className="grid w-full grid-cols-3 gap-2 sm:grid-cols-6" aria-label={t("outlook.hours")}>
                  {hours.map((hour) => {
                    const hourCond = weatherCondition(hour.weatherCode);
                    const HourIcon = hourCond.Icon;
                    return (
                      <li
                        key={hour.time}
                        className="flex min-w-0 flex-col items-center gap-1 rounded-xl border border-line/80 bg-surface/70 px-2 py-2.5 text-center"
                      >
                        <span className="text-[11px] font-semibold tabular-nums text-ink-2">{hourFmt(hour.time)}</span>
                        <HourIcon size={18} className="text-tile-navy dark:text-[var(--focus)]" aria-hidden />
                        <span className="text-sm font-semibold tabular-nums text-ink">{formatTemp(hour.temperatureC)}</span>
                        <span className="text-[10px] text-ink-2">{hour.precipProbabilityPct == null ? "—" : `${Math.round(hour.precipProbabilityPct)}%`}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}

            {days.length > 0 ? (
              <div className="w-full">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-2">{t("outlook.days")}</p>
                <ul className="grid w-full grid-cols-3 gap-2 sm:grid-cols-5" aria-label={t("outlook.days")}>
                  {days.map((day) => {
                    const dayCond = weatherCondition(day.weatherCode);
                    const DayIcon = dayCond.Icon;
                    return (
                      <li
                        key={day.date}
                        className="flex min-w-0 flex-col items-center gap-1 rounded-xl border border-line/80 bg-surface/70 px-2 py-2.5 text-center"
                      >
                        <span className="text-[11px] font-semibold text-ink-2">{dayFmt(day.date)}</span>
                        <DayIcon size={18} className="text-tile-navy dark:text-[var(--focus)]" aria-hidden />
                        <span className="text-xs font-semibold tabular-nums text-ink">
                          {formatTemp(day.tempMaxC)}
                          <span className="text-ink-2"> / {formatTemp(day.tempMinC)}</span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}
          </>
        ) : null}

        <p className="mt-auto text-[11px] leading-4 text-ink-2">
          {t("outlook.footerLead")}{" "}
          <a
            href="https://open-meteo.com/"
            target="_blank"
            rel="noreferrer"
            className="font-semibold text-tile-navy underline-offset-2 hover:underline dark:text-[var(--focus)]"
          >
            {t("outlook.openMeteo")}
          </a>{" "}
          {t("outlook.footerTail")}
        </p>
      </div>
    </Card>
  );
}
