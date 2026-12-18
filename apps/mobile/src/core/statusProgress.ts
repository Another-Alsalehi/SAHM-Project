import type { ServerStatus } from "./types";

/** Order of responder-recorded statuses from GET /api/reports/status. */
export const STATUS_PROGRESS_STEPS = ["new", "acknowledged", "dispatched", "resolved"] as const;
export type StatusProgressStep = (typeof STATUS_PROGRESS_STEPS)[number];

/**
 * Maps a recorded server status to the 4-step progress bar index.
 * Returns null when there is no bar: queued (not yet on the server), missing, or unknown values.
 * Never throws on unexpected strings.
 */
export function progressIndexForReport(input: {
  delivery: string;
  serverStatus: string | null | undefined;
}): number | null {
  if (input.delivery === "queued") return null;
  const status = input.serverStatus;
  if (status == null || typeof status !== "string") return null;
  const index = (STATUS_PROGRESS_STEPS as readonly string[]).indexOf(status);
  return index >= 0 ? index : null;
}

/** Convenience: steps that are filled for a given index (inclusive). */
export function filledThrough(index: number | null): ReadonlySet<ServerStatus> {
  if (index == null || index < 0) return new Set();
  return new Set(STATUS_PROGRESS_STEPS.slice(0, index + 1));
}
