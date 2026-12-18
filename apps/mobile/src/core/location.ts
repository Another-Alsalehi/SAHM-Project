/**
 * Location policy for SAHM reports. Pure functions only — no React Native / Expo.
 *
 * A report is never created without coordinates. GPS is not refined: a fresh live
 * fix is accepted at any accuracy and stored with that real value. Last-known is
 * a fallback with a strict age and accuracy gate, not a history of readings.
 */

/** Last-known is usable only at this accuracy or better (metres). Documented constant. */
export const LAST_KNOWN_MAX_ACCURACY_M = 100;

/** Last-known is usable only when strictly younger than this (10 minutes). */
export const LAST_KNOWN_MAX_AGE_MS = 10 * 60 * 1000;

/**
 * Accuracy stored for a map pick. 100 m is the existing Medium band and the
 * clustering-tolerance threshold already used by the dashboard. Do not invent
 * another value.
 */
export const MANUAL_PICK_ACCURACY_M = 100;

export const CONFIRM_FIX_TIMEOUT_MS = 12_000;
export const QUICK_TAP_FIX_TIMEOUT_MS = 3_500;
/** Automatic live-GPS attempts on the confirm screen before last-known. */
export const CONFIRM_LIVE_ATTEMPTS = 3;

/** Fallback map centre when there is no last-known position (Oman). */
export const OMAN_DEFAULT_CENTER = { latitude: 21.5, longitude: 56 } as const;

/** Leaflet is vendored in the app (`src/vendor/leaflet`). OSM tiles still need internet. */
export const LEAFLET_VERSION = "1.9.4";

export type LocationSource = "gps" | "manual";
export type LocationFlowState = "permission_denied" | "services_off" | "timeout" | "ok";
export type PermissionKind = "granted" | "denied" | "undetermined";

export interface LastKnownReading {
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  timestampMs: number;
}

export interface UsableFix {
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  origin: "live" | "last_known" | "manual";
}

export function classifyLocationState(input: {
  permission: PermissionKind;
  servicesEnabled: boolean;
  hasUsableFix: boolean;
}): LocationFlowState {
  if (input.permission !== "granted") return "permission_denied";
  if (!input.servicesEnabled) return "services_off";
  if (input.hasUsableFix) return "ok";
  return "timeout";
}

export function hasCoordinates(
  latitude: number | null | undefined,
  longitude: number | null | undefined,
): boolean {
  return (
    latitude !== null &&
    latitude !== undefined &&
    longitude !== null &&
    longitude !== undefined &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180
  );
}

/** Send stays disabled / submit refuses while this is false. */
export function canSubmitReport(coords: {
  latitude: number | null | undefined;
  longitude: number | null | undefined;
}): boolean {
  return hasCoordinates(coords.latitude, coords.longitude);
}

export class MissingCoordinatesError extends Error {
  readonly code = "SAHM_NO_COORDINATES" as const;
  constructor() {
    super("coordinates required");
    this.name = "MissingCoordinatesError";
  }
}

export function requireCoordinates(coords: {
  latitude: number | null | undefined;
  longitude: number | null | undefined;
}): void {
  if (!canSubmitReport(coords)) throw new MissingCoordinatesError();
}

/**
 * Last-known is valid ONLY if its age is under 10 minutes AND its accuracy is
 * 100 m or better. Missing accuracy is rejected. This is the last known
 * position, not a history of readings.
 */
export function isUsableLastKnown(reading: LastKnownReading | null | undefined, nowMs: number): boolean {
  if (!reading || !hasCoordinates(reading.latitude, reading.longitude)) return false;
  const age = nowMs - reading.timestampMs;
  if (!Number.isFinite(age) || age < 0 || age >= LAST_KNOWN_MAX_AGE_MS) return false;
  if (reading.accuracyM === null || reading.accuracyM === undefined || !Number.isFinite(reading.accuracyM)) return false;
  if (reading.accuracyM > LAST_KNOWN_MAX_ACCURACY_M) return false;
  if (reading.accuracyM < 0) return false;
  return true;
}

export type ConfirmLocateAction = "live" | "last_known" | "timeout";

/** Confirm screen: live GPS up to 3 times, then last-known, then the timeout UI. */
export function nextConfirmLocateAction(state: {
  liveAttemptsDone: number;
  lastKnownTried: boolean;
}): ConfirmLocateAction {
  if (state.liveAttemptsDone < CONFIRM_LIVE_ATTEMPTS) return "live";
  if (!state.lastKnownTried) return "last_known";
  return "timeout";
}

export function mapCenterForPick(
  lastKnown: Pick<LastKnownReading, "latitude" | "longitude"> | null | undefined,
): { latitude: number; longitude: number } {
  if (lastKnown && hasCoordinates(lastKnown.latitude, lastKnown.longitude)) {
    return { latitude: lastKnown.latitude, longitude: lastKnown.longitude };
  }
  return { latitude: OMAN_DEFAULT_CENTER.latitude, longitude: OMAN_DEFAULT_CENTER.longitude };
}

export function locationSourceOrGps(value: LocationSource | null | undefined): LocationSource {
  return value === "manual" ? "manual" : "gps";
}

export function manualPickFix(latitude: number, longitude: number): UsableFix {
  return { latitude, longitude, accuracyM: MANUAL_PICK_ACCURACY_M, origin: "manual" };
}

export type OneTapLocateAction = "last_known" | "live" | "give_up";

/** One-tap: last-known first (instant), then one live reading, then stay on home. Never opens confirm. */
export function nextOneTapLocateAction(state: { lastKnownTried: boolean; liveTried: boolean }): OneTapLocateAction {
  if (!state.lastKnownTried) return "last_known";
  if (!state.liveTried) return "live";
  return "give_up";
}

/**
 * One-tap resolver. Last-known only when it passes the age/accuracy gate.
 * A live fix of any accuracy is accepted. No coordinates are invented.
 */
export function resolveOneTapLocation(opts: {
  lastKnown: LastKnownReading | null;
  live: { latitude: number; longitude: number; accuracyM: number | null } | null;
  nowMs: number;
}): { kind: "ok"; fix: UsableFix } | { kind: "give_up" } {
  if (isUsableLastKnown(opts.lastKnown, opts.nowMs) && opts.lastKnown) {
    return {
      kind: "ok",
      fix: {
        latitude: opts.lastKnown.latitude,
        longitude: opts.lastKnown.longitude,
        accuracyM: opts.lastKnown.accuracyM,
        origin: "last_known",
      },
    };
  }
  if (opts.live && hasCoordinates(opts.live.latitude, opts.live.longitude)) {
    return { kind: "ok", fix: { ...opts.live, origin: "live" } };
  }
  return { kind: "give_up" };
}

/**
 * Confirm-screen resolver: walk live attempts, then last-known, else timeout.
 * A live fix of any accuracy (including 300 m) is accepted and stored as-is.
 */
export function resolveConfirmLocation(opts: {
  liveResults: ReadonlyArray<{ latitude: number; longitude: number; accuracyM: number | null } | null>;
  lastKnown: LastKnownReading | null;
  nowMs: number;
}):
  | { kind: "ok"; fix: UsableFix }
  | { kind: "timeout"; mapCenter: { latitude: number; longitude: number } } {
  const planned: ConfirmLocateAction[] = [];
  let liveAttemptsDone = 0;
  let lastKnownTried = false;
  for (;;) {
    const action = nextConfirmLocateAction({ liveAttemptsDone, lastKnownTried });
    planned.push(action);
    if (action === "live") {
      const live = opts.liveResults[liveAttemptsDone] ?? null;
      liveAttemptsDone += 1;
      if (live && hasCoordinates(live.latitude, live.longitude)) {
        return { kind: "ok", fix: { ...live, origin: "live" } };
      }
      continue;
    }
    if (action === "last_known") {
      lastKnownTried = true;
      if (isUsableLastKnown(opts.lastKnown, opts.nowMs) && opts.lastKnown) {
        return {
          kind: "ok",
          fix: {
            latitude: opts.lastKnown.latitude,
            longitude: opts.lastKnown.longitude,
            accuracyM: opts.lastKnown.accuracyM,
            origin: "last_known",
          },
        };
      }
      continue;
    }
    return { kind: "timeout", mapCenter: mapCenterForPick(opts.lastKnown) };
  }
}
