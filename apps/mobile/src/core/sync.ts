import type { LocalReport, ServerStatus } from "./types";
import type { Ack, Sender } from "./sender";

/** What the sync engine needs from persistence. Implemented on SQLite in src/data. */
export interface ReportStore {
  /** delivery = 'queued', oldest first. */
  listQueued(): Promise<LocalReport[]>;
  markSent(id: string, ack: Ack, sentAtIso: string): Promise<void>;
  /** Increments attempts, records the error and the earliest next automatic attempt. */
  markRetry(id: string, error: string, nextAttemptAt: number): Promise<void>;
  markRejected(id: string, error: string): Promise<void>;
}

export interface SyncSummary {
  sent: number;
  rejected: number;
  retryLater: number;
  /** true when the run stopped early because the network looks down. */
  networkDown: boolean;
}

const BASE_DELAY_MS = 5_000;
const MAX_DELAY_MS = 120_000;

/** 5 s, 10 s, 20 s … capped at 2 min. Short on purpose: in an emergency we would rather retry than wait. */
export function backoffDelayMs(attempts: number): number {
  return Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** Math.max(0, attempts - 1));
}

export interface RunOptions {
  /** Ignore per-report backoff (used when connectivity has just returned or the user taps "retry"). */
  force?: boolean;
  now?: () => number;
}

/**
 * Sends queued reports ONE AT A TIME, oldest first.
 * Each success updates only its own record — a failure on one report can never make another one linger.
 */
export async function runSync(store: ReportStore, sender: Sender, options: RunOptions = {}): Promise<SyncSummary> {
  const now = options.now ?? Date.now;
  const summary: SyncSummary = { sent: 0, rejected: 0, retryLater: 0, networkDown: false };

  for (const report of await store.listQueued()) {
    if (!options.force && report.nextAttemptAt !== null && report.nextAttemptAt > now()) {
      summary.retryLater++;
      continue;
    }
    const result = await sender.send(report, { queued: report.attempts > 0 });
    if (result.kind === "ok") {
      await store.markSent(report.id, result.ack, new Date(now()).toISOString());
      summary.sent++;
    } else if (result.kind === "rejected") {
      await store.markRejected(report.id, result.message);
      summary.rejected++;
    } else {
      const delay = Math.max(result.retryAfterMs ?? 0, backoffDelayMs(report.attempts + 1));
      await store.markRetry(report.id, result.message, now() + delay);
      summary.retryLater++;
      // The link is down or the server is unhealthy: hammering the rest of the queue only drains the battery.
      summary.networkDown = true;
      break;
    }
  }
  return summary;
}

/**
 * Guarantees one sync at a time. A trigger that arrives while a run is in progress is remembered and
 * runs again right after, so a report created mid-sync is never left waiting for the next timer tick.
 */
export class SyncCoordinator {
  private running: Promise<void> | null = null;
  private rerun: { force: boolean } | null = null;

  constructor(
    private readonly store: ReportStore,
    private readonly sender: Sender,
    private readonly hooks: { onStart?: () => void; onFinish?: (summary: SyncSummary) => void; now?: () => number } = {},
  ) {}

  get isRunning() {
    return this.running !== null;
  }

  trigger(options: { force?: boolean } = {}): Promise<void> {
    if (this.running) {
      this.rerun = { force: (this.rerun?.force ?? false) || !!options.force };
      return this.running;
    }
    this.running = (async () => {
      let next: { force: boolean } | null = { force: !!options.force };
      while (next) {
        this.rerun = null;
        this.hooks.onStart?.();
        let summary: SyncSummary = { sent: 0, rejected: 0, retryLater: 0, networkDown: false };
        try {
          summary = await runSync(this.store, this.sender, { force: next.force, now: this.hooks.now });
        } catch {
          summary.networkDown = true; // e.g. storage error: never crash the app from a background sync
        }
        this.hooks.onFinish?.(summary);
        // Only loop if someone asked for another pass DURING this run (e.g. a report was just created).
        // With no new request we stop, even when the network is down: the timer / connectivity event retries.
        next = this.rerun;
      }
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }
}

export type { ServerStatus };
