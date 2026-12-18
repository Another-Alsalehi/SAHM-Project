import type { Report } from "@sahm/api-zod";
import { formatI18nDuration, translate, type Key, type Lang } from "../i18n";
import type { ReportSheet } from "./report-pdf";
import {
  pdfAutoIsolate,
  pdfFacilityValue,
  pdfLtrIsolate,
  pdfNoteText,
  pdfPercent,
  pdfPlusPoints,
  pdfScoreOutOf,
  pdfSignedPoints,
  pdfWeatherLead,
} from "./report-pdf-lines";
import { extraReasonText, hasLocation, hazardKey, isDelayed, priorityKey, statusKey, weatherText } from "./meta";

/** Same factor list and point formula as the dashboard ScoreBreakdown. */
const DASHBOARD_FACTORS: Array<{
  key: "hazard" | "weather" | "battery" | "cluster" | "facility" | "text";
  label: Key;
}> = [
  { key: "hazard", label: "bd.hazard" },
  { key: "weather", label: "bd.weather" },
  { key: "battery", label: "bd.battery" },
  { key: "cluster", label: "bd.cluster" },
  { key: "facility", label: "bd.facility" },
  { key: "text", label: "bd.text" },
];

export function sheetStamp(iso: string) {
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Points the dashboard shows for one factor on this report. */
export function dashboardFactorPoints(r: Report, key: (typeof DASHBOARD_FACTORS)[number]["key"]): number {
  const b = r.breakdown;
  return key === "text" ? (b.text ?? 0) + (b.injury ?? 0) : (b[key] ?? 0);
}

export function buildReportSheet(r: Report, lang: Lang, exportedAt = sheetStamp(new Date().toISOString())): ReportSheet {
  const t = (key: Key, vars?: Record<string, string | number>) => translate(lang, key, vars);
  const dir: "rtl" | "ltr" = lang === "ar" ? "rtl" : "ltr";
  const formatDuration = (seconds: number) => formatI18nDuration(lang, seconds);
  const coordinates = hasLocation(r) ? `${r.latitude.toFixed(5)},${r.longitude.toFixed(5)}` : null;
  const weather = weatherText(r.weather, r.weatherEscalation, lang);
  const b = r.breakdown;
  const delayValue = isDelayed(r)
    ? `${t("detail.delayed", { d: formatDuration(r.delaySeconds) })} · ${t("detail.pdfAsOf", { time: pdfLtrIsolate(exportedAt) })}`
    : `${t("detail.pdfReceivedNow")} · ${t("detail.pdfAsOf", { time: pdfLtrIsolate(exportedAt) })}`;
  const source = r.locationSource === "manual" ? t("detail.pdfManual") : t("detail.pdfGps");
  const accuracy = r.locationAccuracyM != null
    ? t("detail.accuracy", { n: Math.round(r.locationAccuracyM) })
    : t("detail.pdfAccuracyUnknown");
  const locationValue = b.meta.locationReason
    ? `${source} · ${accuracy} · ${extraReasonText(b.meta.locationReason, t)}`
    : `${source} · ${accuracy}`;
  const rain = weather.rain != null && weather.wind != null
    ? `${t("weather.rain", { n: weather.rain, rate: weather.rate ?? "" })} · ${t("weather.wind", { n: weather.wind })}`
    : null;
  const sep = dir === "rtl" ? "، " : ", ";
  const textSignals = (b.meta.signals ?? []).filter((s) => s !== "injury");
  const textReason = textSignals.map((s) => {
    const key = `sig.${s}` as Key;
    const label = t(key);
    return label === key ? s : label;
  }).join(sep);
  const injury = b.injury ?? 0;
  const injuryReason = b.meta.injuryKeyword
    ? pdfAutoIsolate(b.meta.injuryKeyword)
    : (injury ? t("sig.injury") : "");
  const combinedTextReason = [injuryReason, textReason].filter(Boolean).join(sep);
  const raw = b.hazard + b.weather + b.battery + b.cluster + b.text + injury + (b.facility ?? 0);
  const facilityReason = r.nearestFacility
    ? pdfFacilityValue(r.nearestFacility, r.facilityDistanceKm ?? 0, dir)
    : (b.meta.facilityReason ?? "");
  const clusterReason = b.meta.clusterReason
    ? extraReasonText(b.meta.clusterReason, t)
    : pdfLtrIsolate(String(r.clusterSize));
  const weatherPoints = weather.points;

  const reasonFor = (key: (typeof DASHBOARD_FACTORS)[number]["key"]): string => {
    if (key === "hazard") return t(hazardKey(r.hazardType));
    if (key === "weather") return t(`weather.kind.${weather.kind}` as Key);
    if (key === "battery") return r.battery === null ? t("common.unknown") : pdfPercent(r.battery, dir);
    if (key === "cluster") return clusterReason;
    if (key === "facility") return facilityReason;
    return combinedTextReason;
  };

  return {
    dir,
    appName: t("app.name"),
    title: t("detail.pdfTitle"),
    internalUse: t("detail.pdfInternal"),
    hazard: t(hazardKey(r.hazardType)),
    localId: r.localId,
    priorityLabel: t(priorityKey(r.priority)),
    priority: r.priority,
    scoreOutOf: pdfScoreOutOf(r.score, dir),
    facts: [
      { label: t("detail.status"), value: t(statusKey(r.status)) },
      { label: t("detail.created"), value: pdfLtrIsolate(sheetStamp(r.createdAt)), ltr: true },
      { label: t("detail.received"), value: pdfLtrIsolate(sheetStamp(r.receivedAt)), ltr: true },
      { label: t("detail.pdfDelay"), value: delayValue },
      { label: t("detail.location"), value: locationValue },
      ...(r.nearestFacility
        ? [{ label: t("detail.facility"), value: pdfFacilityValue(r.nearestFacility, r.facilityDistanceKm ?? 0, dir) }]
        : []),
      r.battery === null
        ? { label: t("detail.battery"), value: t("common.unknown") }
        : { label: t("detail.battery"), value: pdfPercent(r.battery, dir), ltr: true },
      { label: t("detail.cluster"), value: pdfLtrIsolate(String(r.clusterSize)), ltr: true },
    ],
    breakdownHeading: t("detail.why"),
    breakdownColumns: { factor: t("detail.pdfFactor"), points: t("detail.pdfPoints"), reason: t("detail.pdfReason") },
    breakdown: [
      ...DASHBOARD_FACTORS
        .filter(({ key }) => key !== "facility" || b.facility !== undefined)
        .map(({ key, label }) => ({
          factor: t(label),
          points: pdfSignedPoints(dashboardFactorPoints(r, key), dir),
          reason: reasonFor(key),
        })),
      { factor: t("bd.total"), points: pdfLtrIsolate(String(r.score)), reason: raw > 100 ? t("detail.pdfCap", { n: raw }) : "" },
    ],
    capNote: raw > 100 ? t("detail.pdfCap", { n: raw }) : undefined,
    extras: [
      ...(r.overridden ? [
        r.overrideReason ? `${t("detail.overriddenBy", { name: r.overriddenBy ?? "" })}: ${r.overrideReason}` : t("detail.overriddenBy", { name: r.overriddenBy ?? "" }),
        t("detail.systemSuggested", { p: t(priorityKey(r.systemPriority)) }),
      ] : []),
    ],
    weatherHeading: t("detail.weather"),
    weatherLead: pdfWeatherLead({
      weatherLabel: t("detail.weather"),
      kindLabel: t(`weather.kind.${weather.kind}` as Key),
      rainWind: rain,
    }),
    weatherPoints: pdfPlusPoints(weatherPoints, dir),
    weatherNote: weather.note,
    noteLabel: t("detail.text"),
    note: pdfNoteText(r.description?.trim() || t("detail.noText")),
    locationLabel: t("detail.location"),
    locationDetail: coordinates ? pdfLtrIsolate(coordinates) : `${source} · ${accuracy}`,
    barcode: coordinates,
    barcodeCaption: t("detail.pdfBarcode"),
    noBarcode: t("detail.pdfNoBarcode"),
  };
}
