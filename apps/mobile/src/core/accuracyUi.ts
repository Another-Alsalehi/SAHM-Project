/**
 * Home-screen location accuracy display helpers (display only).
 *
 * Thresholds must stay in sync with apps/api-server/src/config.ts:
 *   ACCURACY_HIGH_MAX_M = 20
 *   ACCURACY_MEDIUM_MAX_M = 100
 * (provisional there; do not invent other bands here).
 */

/** Inclusive upper bound for "High" — sync with server ACCURACY_HIGH_MAX_M. */
export const ACCURACY_HIGH_MAX_M = 20;
/** Inclusive upper bound for "Medium" — sync with server ACCURACY_MEDIUM_MAX_M. */
export const ACCURACY_MEDIUM_MAX_M = 100;

/** A GPS reading older than this is not shown as current. */
export const ACCURACY_STALE_MS = 60_000;

export type AccuracyWord = "high" | "medium" | "low";
export type AccuracyViewKind = "gps" | "manual" | "unavailable" | "outdated";

export interface AccuracyView {
  kind: AccuracyViewKind;
  /** Metres when kind is gps; otherwise null. */
  accuracyM: number | null;
  word: AccuracyWord | null;
  /** True when GPS reading is older than ACCURACY_STALE_MS. */
  stale: boolean;
}

export function accuracyWord(accuracyM: number): AccuracyWord {
  if (accuracyM <= ACCURACY_HIGH_MAX_M) return "high";
  if (accuracyM <= ACCURACY_MEDIUM_MAX_M) return "medium";
  return "low";
}

/**
 * Pure mapping from a home-screen location reading to what the status row shows.
 * Never invents a metre value; never treats a stale GPS fix as current.
 */
export function accuracyView(input: {
  source: "gps" | "manual" | "none";
  accuracyM: number | null;
  timestampMs: number | null;
  nowMs: number;
}): AccuracyView {
  if (input.source === "manual") {
    return { kind: "manual", accuracyM: null, word: null, stale: false };
  }
  if (input.source !== "gps") {
    return { kind: "unavailable", accuracyM: null, word: null, stale: false };
  }
  if (input.accuracyM == null || !Number.isFinite(input.accuracyM) || input.accuracyM < 0) {
    return { kind: "unavailable", accuracyM: null, word: null, stale: false };
  }
  if (input.timestampMs == null || !Number.isFinite(input.timestampMs)) {
    return { kind: "unavailable", accuracyM: null, word: null, stale: false };
  }
  const age = input.nowMs - input.timestampMs;
  if (age > ACCURACY_STALE_MS) {
    return { kind: "outdated", accuracyM: null, word: null, stale: true };
  }
  return {
    kind: "gps",
    accuracyM: input.accuracyM,
    word: accuracyWord(input.accuracyM),
    stale: false,
  };
}
