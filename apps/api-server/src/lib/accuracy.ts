import * as C from "../config";

export type AccuracyBand = "high" | "medium" | "low" | "unknown";

/**
 * Classify a GPS accuracy radius. `null` stays unknown — never treated as 0 or as "good".
 * Thresholds come from config.ts and are provisional (supervisor sign-off).
 */
export function accuracyBand(accuracyM: number | null | undefined): AccuracyBand {
  if (accuracyM == null || !Number.isFinite(accuracyM) || accuracyM < 0) return "unknown";
  if (accuracyM <= C.ACCURACY_HIGH_MAX_M) return "high";
  if (accuracyM <= C.ACCURACY_MEDIUM_MAX_M) return "medium";
  return "low";
}

/** Null / invalid accuracy contributes 0 m — we never guess a GPS error radius. */
export function accuracyContributionM(accuracyM: number | null | undefined): number {
  if (accuracyM == null || !Number.isFinite(accuracyM) || accuracyM < 0) return 0;
  return accuracyM;
}

export function clusterToleranceM(a: number | null | undefined, b: number | null | undefined): number {
  return Math.min(accuracyContributionM(a) + accuracyContributionM(b), C.ACCURACY_TOLERANCE_CAP_M);
}

export function clusterMatchRadiusM(a: number | null | undefined, b: number | null | undefined): number {
  return C.CLUSTER_RADIUS_M + clusterToleranceM(a, b);
}

/** Bounding-box pre-filter must cover the largest possible match radius (500 m + cap). */
export const CLUSTER_PREFILTER_RADIUS_M = C.CLUSTER_RADIUS_M + C.ACCURACY_TOLERANCE_CAP_M;

export function approximateLocationReason(accuracyM: number | null | undefined): string | undefined {
  const band = accuracyBand(accuracyM);
  if (band === "low" || band === "unknown") return "Approximate location";
  return undefined;
}

export function groupedWithToleranceReason(toleranceM: number): string {
  return `Grouped using location tolerance (±${Math.round(toleranceM)} m) because accuracy was low`;
}
