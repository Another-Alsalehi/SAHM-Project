import { CloudRain, Flame, HeartPulse, Mountain, TriangleAlert, Wind, type LucideIcon } from "lucide-react";
import type { HazardType, Priority, Report, Status } from "@sahm/api-zod";
import type { Key } from "../i18n";
import { weatherExplanation, type WeatherLang } from "../../../api-server/src/lib/weatherWording";

export const HAZARD_ICON: Record<HazardType, LucideIcon> = {
  flood: CloudRain,
  storm: Wind,
  landslide: Mountain,
  fire: Flame,
  medical: HeartPulse,
  other: TriangleAlert,
};
export const hazardKey = (h: HazardType) => `hazard.${h}` as Key;
export const priorityKey = (p: Priority) => `priority.${p}` as Key;
export const statusKey = (s: Status) => `status.${s}` as Key;

export const PRIORITY_BG: Record<Priority, string> = {
  critical: "bg-critical",
  high: "bg-high",
  medium: "bg-medium",
  low: "bg-low",
};

/** A report counts as "delayed" when it reached the server more than a minute after it was created. */
export const DELAY_THRESHOLD_S = 60;
export const isDelayed = (r: Pick<Report, "delaySeconds">) => r.delaySeconds > DELAY_THRESHOLD_S;
export const isOpen = (r: Pick<Report, "status">) => r.status !== "resolved";
export const hasLocation = (r: Report): r is Report & { latitude: number; longitude: number } =>
  r.latitude !== null && r.longitude !== null;

/**
 * GPS accuracy band shown on the dashboard.
 * Keep thresholds in sync with apps/api-server/src/config.ts
 * (ACCURACY_HIGH_MAX_M = 20, ACCURACY_MEDIUM_MAX_M = 100). Provisional.
 */
export type AccuracyBand = "high" | "medium" | "low" | "unknown";
export function accuracyBand(accuracyM: number | null | undefined): AccuracyBand {
  if (accuracyM == null || !Number.isFinite(accuracyM) || accuracyM < 0) return "unknown";
  if (accuracyM <= 20) return "high";
  if (accuracyM <= 100) return "medium";
  return "low";
}
export const accuracyKey = (band: AccuracyBand) => `acc.${band}` as Key;

/** Server stores extra explanation lines in English; show them in the interface language. */
export function extraReasonText(
  reason: string,
  t: (k: Key, v?: Record<string, string | number>) => string,
): string {
  if (reason === "Approximate location") return t("detail.approxLocation");
  const grouped = /^Grouped using location tolerance \(±(\d+) m\) because accuracy was low$/.exec(reason);
  if (grouped) return t("detail.groupedTolerance", { n: grouped[1] });
  return reason;
}

/** The server stores an English weather sentence; show the unified line in the interface language. */
export function weatherText(label: string, points: number, lang: WeatherLang) {
  return weatherExplanation(label, points, lang);
}
