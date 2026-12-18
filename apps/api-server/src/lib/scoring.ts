import type { HazardType, Priority } from "@sahm/api-zod";
import type { ScoreBreakdown } from "@sahm/db/schema";
import * as C from "../config";
import { weatherExplanation } from "./weatherWording";

const LEGACY_WEATHER_SKIP = "Weather not a factor";

/**
 * Cluster growth re-scores earlier members. Weather points already on the row stay.
 * A member stored when weather was skipped for its hazard type ("not a factor")
 * takes the weather just read for the new report: same hazard, same place.
 */
export function applyWeatherOnRescore(
  previous: ScoreBreakdown,
  storedWeatherLabel: string,
  incoming: { escalation: number; label: string },
): ScoreBreakdown {
  const skipped =
    storedWeatherLabel.startsWith(LEGACY_WEATHER_SKIP) ||
    (previous.meta.weatherLabel ?? "").startsWith(LEGACY_WEATHER_SKIP);
  if (!skipped) return previous;
  return {
    ...previous,
    weather: incoming.escalation,
    meta: { ...previous.meta, weatherLabel: incoming.label },
  };
}

export interface ScoreInput {
  hazardType: HazardType;
  weatherEscalation: number;
  /** null = unknown. Unknown battery contributes nothing (never treated as 0 %). */
  battery: number | null;
  /**
   * Unique Arabic signals from analyzeArabic. The `injury` signal is scored
   * separately (INJURY_TEXT_POINTS, outside the text cap). Other signals use
   * TEXT_POINTS_PER_SIGNAL, capped at TEXT_MAX_POINTS.
   */
  arabicSignals?: readonly string[];
  /** Count of non-injury text signals. Used when `arabicSignals` is omitted. */
  arabicSignalCount?: number;
  clusterSize: number;
  /**
   * Nearest facility of a kind relevant to the hazard. `null` is the safety net:
   * no distance could be computed, so 0 points and the reason goes in the explanation.
   */
  facility: FacilityContext;
}

export type FacilityContext = { distanceKm: number; kind: string } | null;

export function priorityFromScore(score: number): Priority {
  for (const [min, priority] of C.PRIORITY_THRESHOLDS) if (score >= min) return priority;
  return "low";
}

export function batteryPoints(battery: number | null): number {
  if (battery === null) return 0;
  if (battery <= C.BATTERY_LOW) return C.BATTERY_LOW_POINTS;
  if (battery <= C.BATTERY_MID) return C.BATTERY_MID_POINTS;
  return 0;
}

/** Lower edge inclusive: exactly 5 km = +5, exactly 15 km = +10, exactly 30 km = +15. */
export function facilityPoints(distanceKm: number | null): number {
  if (distanceKm === null || !Number.isFinite(distanceKm) || distanceKm < 0) return 0;
  for (const [minKm, points] of C.FACILITY_DISTANCE_TIERS) if (distanceKm >= minKm) return points;
  return 0;
}

export function clusterPoints(clusterSize: number): number {
  return Math.min(C.CLUSTER_MAX_POINTS, Math.max(0, (clusterSize - 1) * C.CLUSTER_POINTS_PER_EXTRA_REPORT));
}

/** Non-injury Arabic signals only. Injury is scored by injuryTextPoints. */
export function textPoints(signalCount: number): number {
  return Math.min(C.TEXT_MAX_POINTS, signalCount * C.TEXT_POINTS_PER_SIGNAL);
}

export function injuryTextPoints(hasInjury: boolean): number {
  return hasInjury ? C.INJURY_TEXT_POINTS : 0;
}

function textAndInjury(input: ScoreInput): { text: number; injury: number } {
  const signals = input.arabicSignals;
  const hasInjury = signals ? signals.includes("injury") : false;
  const nonInjuryCount = signals ? signals.filter((s) => s !== "injury").length : (input.arabicSignalCount ?? 0);
  return { text: textPoints(nonInjuryCount), injury: injuryTextPoints(hasInjury) };
}

export type ScoreMeta = {
  weatherLabel: string;
  signals: string[];
  locationReason?: string;
  clusterReason?: string;
  injuryKeyword?: string;
  /** Used only when `facility` is null: why no distance was available. */
  facilityReason?: string;
};

export function computeScore(input: ScoreInput, meta: ScoreMeta) {
  const { text, injury } = textAndInjury(input);
  const parts = {
    hazard: C.HAZARD_WEIGHTS[input.hazardType] ?? C.HAZARD_WEIGHTS.other,
    weather: input.weatherEscalation,
    battery: batteryPoints(input.battery),
    cluster: clusterPoints(input.clusterSize),
    text,
    injury,
    facility: facilityPoints(input.facility?.distanceKm ?? null),
  };
  const { facilityReason, ...restMeta } = meta;
  const facilityMeta = input.facility
    ? { facilityKm: input.facility.distanceKm, facilityKind: input.facility.kind }
    : { facilityReason: facilityReason ?? "distance could not be computed" };
  const score = Math.min(
    100,
    parts.hazard + parts.weather + parts.battery + parts.cluster + parts.text + parts.injury + parts.facility,
  );
  const breakdown: ScoreBreakdown = {
    ...parts,
    meta: { hazardType: input.hazardType, ...restMeta, ...facilityMeta },
  };
  return { score, priority: priorityFromScore(score), breakdown, explanation: buildExplanation(breakdown, input.clusterSize) };
}

/** Re-score an existing report after its cluster changed; everything else is kept as computed at intake. */
export function rescoreForCluster(previous: ScoreBreakdown, clusterSize: number) {
  const injury = previous.injury ?? 0;
  // Facility points are kept as computed at intake (rows from before the factor existed stay unscored for it).
  const parts: ScoreBreakdown = { ...previous, cluster: clusterPoints(clusterSize), injury };
  const score = Math.min(
    100,
    parts.hazard + parts.weather + parts.battery + parts.cluster + parts.text + injury + (parts.facility ?? 0),
  );
  return { score, priority: priorityFromScore(score), breakdown: parts, explanation: buildExplanation(parts, clusterSize) };
}

function formatKm(km: number): string {
  // Truncate (never round up) so a value just under a boundary never reads as the boundary itself.
  const v = Math.floor(km * 10 + 1e-9) / 10;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

function weatherParts(b: ScoreBreakdown): { line: string; note: string | null } {
  return weatherExplanation(b.meta.weatherLabel ?? "", b.weather ?? 0, "en");
}

function facilityLine(b: ScoreBreakdown): string | null {
  if (b.facility === undefined) return null;
  if (typeof b.meta.facilityKm === "number") {
    const kind = (b.meta.facilityKind ?? "facility").replace("-", " ");
    return `Nearest ${kind} is ${formatKm(b.meta.facilityKm)} km away: +${b.facility}`;
  }
  return `Nearest facility distance unavailable (${b.meta.facilityReason ?? "distance could not be computed"}): +0`;
}

export function buildExplanation(b: ScoreBreakdown, clusterSize: number): string {
  const injury = b.injury ?? 0;
  const otherSignals = (b.meta.signals ?? []).filter((s) => s !== "injury");
  const textLine = b.text
    ? `Arabic text signals +${b.text}${otherSignals.length ? ` (${otherSignals.join(", ")})` : ""}`
    : injury
      ? null
      : "no Arabic text signal";
  const injuryLine = injury
    ? b.meta.injuryKeyword
      ? `injury text signal +${injury} (${b.meta.injuryKeyword})`
      : `injury text signal +${injury}`
    : null;
  const weather = weatherParts(b);
  const lines = [
    `${b.meta.hazardType} hazard +${b.hazard}`,
    weather.line,
    ...(weather.note ? [weather.note] : []),
    b.battery ? `low battery +${b.battery}` : "battery not a factor",
    b.cluster ? `cluster of ${clusterSize} +${b.cluster}` : "no nearby cluster",
    ...(facilityLine(b) ? [facilityLine(b)!] : []),
    ...(injuryLine ? [injuryLine] : []),
    ...(textLine ? [textLine] : []),
  ];
  const raw = b.hazard + b.weather + b.battery + b.cluster + b.text + injury + (b.facility ?? 0);
  if (raw > 100) lines.push(`score capped at 100 (raw total ${raw})`);
  if (b.meta.locationReason) lines.push(b.meta.locationReason);
  if (b.meta.clusterReason) lines.push(b.meta.clusterReason);
  return lines.join(" · ");
}
