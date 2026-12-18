import { locationSourceOrGps } from "./location";
import { MAX_DESCRIPTION, type LocalReport, type ReportDraft } from "./types";

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function cleanDescription(text: string | null | undefined): string | null {
  const cleaned = (text ?? "").replace(CONTROL_CHARS, "").trim().slice(0, MAX_DESCRIPTION).trim();
  return cleaned.length ? cleaned : null;
}

export function cleanBattery(level: number | null | undefined): number | null {
  if (level === null || level === undefined || !Number.isFinite(level) || level < 0) return null;
  return Math.min(100, Math.round(level));
}

/**
 * Builds the record that is written to SQLite BEFORE anything is sent.
 * Coordinates are all-or-nothing and range-checked; anything doubtful becomes null, never a guess.
 */
export function buildReport(draft: ReportDraft, deps: { uuid: () => string; now: () => Date }): LocalReport {
  const lat = draft.latitude;
  const lon = draft.longitude;
  const validLocation =
    lat !== null && lon !== null && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  return {
    id: deps.uuid(),
    hazardType: draft.hazardType,
    latitude: validLocation ? lat : null,
    longitude: validLocation ? lon : null,
    accuracyM: validLocation && draft.accuracyM !== null && Number.isFinite(draft.accuracyM) && draft.accuracyM >= 0 ? draft.accuracyM : null,
    locationSource: locationSourceOrGps(draft.locationSource),
    battery: cleanBattery(draft.battery),
    description: cleanDescription(draft.description),
    createdAt: deps.now().toISOString(),
    delivery: "queued",
    attempts: 0,
    lastError: null,
    nextAttemptAt: null,
    sentAt: null,
    receivedAt: null,
    serverStatus: null,
  };
}

/** Shown as the reference the citizen can read out on the phone: first 8 chars of the UUID. */
export const shortRef = (id: string) => id.replace(/-/g, "").slice(0, 8).toUpperCase();

/** Seconds between creation on the phone and receipt by the server (the "delayed" signal). */
export function delaySeconds(report: Pick<LocalReport, "createdAt" | "receivedAt">): number | null {
  if (!report.receivedAt) return null;
  return Math.max(0, Math.round((new Date(report.receivedAt).getTime() - new Date(report.createdAt).getTime()) / 1000));
}
