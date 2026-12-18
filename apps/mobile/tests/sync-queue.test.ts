import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildReport } from "../src/core/report";
import { createHttpSender, type Sender, type SendResult } from "../src/core/sender";
import { backoffDelayMs, runSync, type ReportStore } from "../src/core/sync";
import type { LocalReport } from "../src/core/types";

const draft = { hazardType: "flood" as const, latitude: 23.6, longitude: 58.5, accuracyM: 12, battery: 55, description: "ماء" };

class MemoryStore implements ReportStore {
  rows = new Map<string, LocalReport>();
  add(minute: number, over: Partial<LocalReport> = {}) {
    const report = { ...buildReport(draft, { uuid: () => `id-${minute}`, now: () => new Date(Date.UTC(2026, 0, 1, 0, minute)) }), ...over };
    this.rows.set(report.id, report);
    return report;
  }
  async listQueued() {
    return [...this.rows.values()].filter((r) => r.delivery === "queued").sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  async markSent(id: string, ack: { status: any; receivedAt: string }, sentAt: string) {
    Object.assign(this.rows.get(id)!, { delivery: "sent", serverStatus: ack.status, receivedAt: ack.receivedAt, sentAt });
  }
  async markRetry(id: string, error: string, next: number) {
    const r = this.rows.get(id)!;
    r.attempts++;
    r.lastError = error;
    r.nextAttemptAt = next;
  }
  async markRejected(id: string, error: string) {
    const r = this.rows.get(id)!;
    r.delivery = "rejected";
    r.lastError = error;
  }
}

const OK: SendResult = { kind: "ok", ack: { status: "new", receivedAt: "2026-01-01T00:00:10Z", duplicate: false } };
const fails = (retryAfterMs?: number): SendResult => ({ kind: "retry", message: "No connection", retryAfterMs });
const scripted = (fn: (r: LocalReport, call: number) => SendResult) => {
  const calls: string[] = [];
  const sender: Sender = {
    async send(r) {
      calls.push(r.id);
      return fn(r, calls.length);
    },
  };
  return { sender, calls };
};

describe("sync backoff over repeated failures", () => {
  it("one report that keeps failing waits 5 s, 10 s, 20 s, 40 s, 80 s and then 2 min every time", async () => {
    const store = new MemoryStore();
    const report = store.add(1);
    const { sender } = scripted(() => fails());
    let now = 1_000_000;
    const waits: number[] = [];
    for (let attempt = 1; attempt <= 8; attempt++) {
      await runSync(store, sender, { now: () => now });
      assert.equal(report.attempts, attempt);
      waits.push(report.nextAttemptAt! - now);
      now = report.nextAttemptAt!;
    }
    assert.deepEqual(waits, [5_000, 10_000, 20_000, 40_000, 80_000, 120_000, 120_000, 120_000]);
  });

  it("a report is retried exactly when its wait ends, not a millisecond earlier", async () => {
    const store = new MemoryStore();
    const report = store.add(1, { attempts: 1, nextAttemptAt: 50_000 });
    const { sender, calls } = scripted(() => OK);

    const early = await runSync(store, sender, { now: () => 49_999 });
    assert.deepEqual(calls, []);
    assert.equal(early.retryLater, 1);
    assert.equal(report.delivery, "queued");

    await runSync(store, sender, { now: () => 50_000 });
    assert.deepEqual(calls, [report.id]);
    assert.equal(report.delivery, "sent");
  });

  it("an absurd attempt count still gives the 2 minute cap, and zero attempts gives the first 5 s step", () => {
    assert.equal(backoffDelayMs(5_000), 120_000);
    assert.equal(backoffDelayMs(Number.MAX_SAFE_INTEGER), 120_000);
    assert.equal(backoffDelayMs(0), 5_000);
  });

  it("the 2 minute cap does not shorten a longer Retry-After from the server", async () => {
    const store = new MemoryStore();
    const report = store.add(1, { attempts: 9 });
    await runSync(store, scripted(() => fails(300_000)).sender, { now: () => 0 });
    assert.equal(report.nextAttemptAt, 300_000);
  });

  it("a Retry-After shorter than the backoff never shortens the wait", async () => {
    const store = new MemoryStore();
    const report = store.add(1);
    await runSync(store, scripted(() => fails(1_000)).sender, { now: () => 0 });
    assert.equal(report.nextAttemptAt, 5_000);
  });
});

describe("a failed report does not hold back the next one", () => {
  it("while the oldest report waits out its backoff, the next run delivers the newer report", async () => {
    const store = new MemoryStore();
    const oldest = store.add(1);
    const newer = store.add(2);
    const { sender, calls } = scripted((r, call) => (r.id === oldest.id && call === 1 ? fails() : OK));

    const first = await runSync(store, sender, { now: () => 1_000 });
    assert.deepEqual(calls, [oldest.id], "the failed run stops at the first failure");
    assert.equal(first.networkDown, true);
    assert.equal(newer.attempts, 0);

    const second = await runSync(store, sender, { now: () => 2_000 });
    assert.deepEqual(calls, [oldest.id, newer.id], "the report still in backoff is skipped, not retried");
    assert.deepEqual(second, { sent: 1, rejected: 0, retryLater: 1, networkDown: false });
    assert.equal(newer.delivery, "sent");
    assert.equal(oldest.delivery, "queued");
    assert.equal(oldest.attempts, 1);

    await runSync(store, sender, { now: () => 6_000 });
    assert.equal(oldest.delivery, "sent");
  });
});

describe("a lost acknowledgement", () => {
  it("is repaired by the duplicate ack: one record on the server and on the phone, never a second send", async () => {
    const serverRecords = new Map<string, string>();
    const wire: Array<{ localId: string; queued: boolean }> = [];
    let responsesToLose = 1;
    const fetchImpl = (async (_url: unknown, init: { body: string }) => {
      const body = JSON.parse(init.body) as { localId: string; queued: boolean };
      wire.push({ localId: body.localId, queued: body.queued });
      const known = serverRecords.has(body.localId);
      if (!known) serverRecords.set(body.localId, "2026-01-01T00:00:05Z");
      if (responsesToLose > 0) {
        responsesToLose -= 1;
        throw new TypeError("connection dropped before the reply");
      }
      return new Response(
        JSON.stringify({ id: "server-1", localId: body.localId, status: "new", receivedAt: serverRecords.get(body.localId), duplicate: known }),
        { status: known ? 200 : 201 },
      );
    }) as unknown as typeof fetch;

    const store = new MemoryStore();
    const report = store.add(1);
    const sender = createHttpSender("https://sahm.test", { fetchImpl });

    const lost = await runSync(store, sender, { now: () => 0 });
    assert.equal(lost.networkDown, true);
    assert.equal(report.delivery, "queued");

    const repaired = await runSync(store, sender, { now: () => 5_000 });
    assert.equal(repaired.sent, 1);
    assert.equal(report.delivery, "sent");
    assert.equal(report.serverStatus, "new");
    assert.equal(report.receivedAt, "2026-01-01T00:00:05Z");
    assert.equal(store.rows.size, 1);
    assert.equal(serverRecords.size, 1);
    assert.deepEqual(wire, [
      { localId: report.id, queued: false },
      { localId: report.id, queued: true },
    ]);

    const after = await runSync(store, sender, { now: () => 10_000 });
    assert.equal(after.sent, 0);
    assert.equal(wire.length, 2, "a report that is already sent is never posted again");
  });
});
