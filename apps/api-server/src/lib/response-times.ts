import { sql } from "drizzle-orm";
import { db } from "@sahm/db";

export const RESPONSE_TIME_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const RESPONSE_TIME_MIN_SAMPLES = 3;

export type ResponseTimeMetric = {
  medianSeconds: number | null;
  sampleSize: number;
};

/** Median of the sample, or null when there are fewer than 3 values. Never invents a fill. */
export function medianSeconds(values: ReadonlyArray<number>): number | null {
  if (values.length < RESPONSE_TIME_MIN_SAMPLES) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export function metricFromSamples(values: ReadonlyArray<number>): ResponseTimeMetric {
  return { medianSeconds: medianSeconds(values), sampleSize: values.length };
}

export type TimedPair = {
  receivedAtMs: number | null;
  eventAtMs: number | null;
};

/**
 * Seconds from received → event for rows inside the window.
 * Missing timestamps and negative gaps are skipped, not treated as zero.
 */
export function durationSamples(rows: ReadonlyArray<TimedPair>, windowStartMs: number): number[] {
  const out: number[] = [];
  for (const row of rows) {
    if (row.receivedAtMs == null || row.eventAtMs == null) continue;
    if (!Number.isFinite(row.receivedAtMs) || !Number.isFinite(row.eventAtMs)) continue;
    if (row.receivedAtMs < windowStartMs) continue;
    const seconds = (row.eventAtMs - row.receivedAtMs) / 1000;
    if (!Number.isFinite(seconds) || seconds < 0) continue;
    out.push(seconds);
  }
  return out;
}

export type ResolveCandidate = TimedPair & {
  reportId: string;
  batchId: string | null;
};

/**
 * Time-to-resolve samples: one per report without a batch, one per cluster batch
 * (same batch_id counted once, using the lowest report id in that batch).
 */
export function resolveDurationSamples(rows: ReadonlyArray<ResolveCandidate>, windowStartMs: number): number[] {
  const best = new Map<string, ResolveCandidate>();
  for (const row of rows) {
    if (row.receivedAtMs == null || row.eventAtMs == null) continue;
    if (!Number.isFinite(row.receivedAtMs) || !Number.isFinite(row.eventAtMs)) continue;
    if (row.receivedAtMs < windowStartMs) continue;
    const key = row.batchId ?? row.reportId;
    const current = best.get(key);
    if (!current || row.reportId.localeCompare(current.reportId) < 0) best.set(key, row);
  }
  const out: number[] = [];
  for (const row of best.values()) {
    const seconds = (row.eventAtMs! - row.receivedAtMs!) / 1000;
    if (!Number.isFinite(seconds) || seconds < 0) continue;
    out.push(seconds);
  }
  return out;
}

function toMs(value: unknown): number | null {
  if (value == null) return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === "string" || typeof value === "number") {
    const ms = new Date(value).getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

/** Load both response-time metrics from existing reports + audit rows (read-only). */
export async function loadResponseTimeMetrics(
  executor: Pick<typeof db, "execute"> = db,
  nowMs: number = Date.now(),
): Promise<{ timeToFirstAction: ResponseTimeMetric; timeToResolve: ResponseTimeMetric }> {
  const since = new Date(nowMs - RESPONSE_TIME_WINDOW_MS);
  const windowStartMs = since.getTime();

  const firstRows = (
    await executor.execute(sql`
      SELECT DISTINCT ON (a.report_id)
        r.received_at AS received_at,
        a.created_at AS event_at
      FROM sahm_audit_events a
      INNER JOIN sahm_reports r ON r.id = a.report_id
      WHERE a.action = 'status_change'
        AND a.report_id IS NOT NULL
        AND a.metadata->>'from' = 'new'
        AND a.metadata->>'to' IN ('acknowledged', 'dispatched')
        AND r.received_at >= ${since}
      ORDER BY a.report_id, a.created_at ASC`)
  ).rows as Array<{ received_at: unknown; event_at: unknown }>;

  const resolveRows = (
    await executor.execute(sql`
      SELECT DISTINCT ON (a.report_id)
        a.report_id AS report_id,
        a.batch_id AS batch_id,
        r.received_at AS received_at,
        a.created_at AS event_at
      FROM sahm_audit_events a
      INNER JOIN sahm_reports r ON r.id = a.report_id
      WHERE r.status = 'resolved'
        AND a.action = 'status_change'
        AND a.report_id IS NOT NULL
        AND a.metadata->>'to' = 'resolved'
        AND r.received_at >= ${since}
      ORDER BY a.report_id, a.created_at DESC`)
  ).rows as Array<{ report_id: string; batch_id: string | null; received_at: unknown; event_at: unknown }>;

  const firstAction = metricFromSamples(
    durationSamples(
      firstRows.map((row) => ({ receivedAtMs: toMs(row.received_at), eventAtMs: toMs(row.event_at) })),
      windowStartMs,
    ),
  );

  const timeToResolve = metricFromSamples(
    resolveDurationSamples(
      resolveRows.map((row) => ({
        reportId: row.report_id,
        batchId: row.batch_id ?? null,
        receivedAtMs: toMs(row.received_at),
        eventAtMs: toMs(row.event_at),
      })),
      windowStartMs,
    ),
  );

  return { timeToFirstAction: firstAction, timeToResolve };
}
