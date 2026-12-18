import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildReport, cleanBattery, cleanDescription, delaySeconds, shortRef } from "../src/core/report";
import { classifyResponse, createHttpSender, toWireBody, type Sender, type SendResult } from "../src/core/sender";
import { backoffDelayMs, runSync, SyncCoordinator, type ReportStore } from "../src/core/sync";
import type { LocalReport } from "../src/core/types";

const fixed = (iso: string) => ({ uuid: (() => { let n = 0; return () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`; })(), now: () => new Date(iso) });
const draft = { hazardType: "flood" as const, latitude: 23.6, longitude: 58.5, accuracyM: 12, battery: 55, description: "ماء" };

class MemoryStore implements ReportStore {
  rows = new Map<string, LocalReport>();
  add(r: LocalReport) { this.rows.set(r.id, r); return r; }
  async listQueued() { return [...this.rows.values()].filter((r) => r.delivery === "queued").sort((a, b) => a.createdAt.localeCompare(b.createdAt)); }
  async markSent(id: string, ack: { status: any; receivedAt: string }, sentAt: string) { Object.assign(this.rows.get(id)!, { delivery: "sent", serverStatus: ack.status, receivedAt: ack.receivedAt, sentAt }); }
  async markRetry(id: string, error: string, next: number) { const r = this.rows.get(id)!; r.attempts++; r.lastError = error; r.nextAttemptAt = next; }
  async markRejected(id: string, error: string) { const r = this.rows.get(id)!; r.delivery = "rejected"; r.lastError = error; }
}
const ok = (dup = false): SendResult => ({ kind: "ok", ack: { status: "new", receivedAt: "2026-01-01T00:00:10Z", duplicate: dup } });
const scripted = (fn: (r: LocalReport, ctx: { queued: boolean }) => SendResult | Promise<SendResult>) => {
  const calls: Array<{ id: string; queued: boolean }> = [];
  const sender: Sender = { async send(r, ctx) { calls.push({ id: r.id, queued: ctx.queued }); return fn(r, ctx); } };
  return { sender, calls };
};
const make = (store: MemoryStore, minute: number, over: Partial<LocalReport> = {}) =>
  store.add({ ...buildReport(draft, { uuid: () => `id-${minute}-${Math.random().toString(36).slice(2, 8)}`, now: () => new Date(Date.UTC(2026, 0, 1, 0, minute)) }), ...over });

describe("buildReport: never invents data", () => {
  it("keeps null location and null battery as null (no default city, no 0%)", () => {
    const r = buildReport({ ...draft, latitude: null, longitude: null, accuracyM: null, battery: null }, fixed("2026-01-01T00:00:00Z"));
    assert.equal(r.latitude, null); assert.equal(r.longitude, null); assert.equal(r.accuracyM, null); assert.equal(r.battery, null);
  });
  it("treats expo-battery's -1 (unavailable) as null", () => { assert.equal(cleanBattery(-1), null); assert.equal(cleanBattery(NaN), null); assert.equal(cleanBattery(0), 0); assert.equal(cleanBattery(55.4), 55); });
  it("coordinates are all-or-nothing and range checked", () => {
    assert.equal(buildReport({ ...draft, longitude: null }, fixed("2026-01-01T00:00:00Z")).latitude, null);
    assert.equal(buildReport({ ...draft, latitude: 123 }, fixed("2026-01-01T00:00:00Z")).longitude, null);
  });
  it("description is sanitised, capped at 240 and empty becomes null", () => {
    assert.equal(cleanDescription("  hi\u0000 there "), "hi there");
    assert.equal(cleanDescription("   "), null);
    assert.equal(cleanDescription("x".repeat(500))!.length, 240);
  });
  it("starts queued with zero attempts; ids are unique; ref is 8 chars", () => {
    const d = fixed("2026-01-01T00:00:00Z");
    const a = buildReport(draft, d), b = buildReport(draft, d);
    assert.equal(a.delivery, "queued"); assert.equal(a.attempts, 0); assert.notEqual(a.id, b.id); assert.equal(shortRef(a.id).length, 8);
  });
  it("wire body carries the queued flag and the null fields", () => {
    const r = buildReport({ ...draft, battery: null }, fixed("2026-01-01T00:00:00Z"));
    const w = toWireBody(r, true);
    assert.equal(w.queued, true); assert.equal(w.battery, null); assert.equal(w.localId, r.id);
    assert.equal(w.locationSource, "gps");
  });
  it("delaySeconds measures created → received", () => {
    assert.equal(delaySeconds({ createdAt: "2026-01-01T00:00:00Z", receivedAt: "2026-01-01T00:10:00Z" }), 600);
    assert.equal(delaySeconds({ createdAt: "2026-01-01T00:00:00Z", receivedAt: null }), null);
  });
});

describe("classifyResponse", () => {
  it("201 and 200 (duplicate) are both success — a duplicate must clear the queue", () => {
    assert.equal(classifyResponse(201, { status: "new", receivedAt: "t", duplicate: false }).kind, "ok");
    const dup = classifyResponse(200, { status: "acknowledged", receivedAt: "t", duplicate: true });
    assert.equal(dup.kind, "ok");
  });
  it("only payload errors are terminal; 401/404/426/429/5xx keep the report", () => {
    for (const s of [400, 413, 422]) assert.equal(classifyResponse(s, { error: "bad" }).kind, "rejected");
    for (const s of [401, 403, 404, 408, 426, 429, 500, 502, 503]) assert.equal(classifyResponse(s, null).kind, "retry");
  });
  it("a 200 with a garbage body (captive portal) is retried, not trusted", () => { assert.equal(classifyResponse(200, "<html>").kind, "retry"); });
  it("honours Retry-After", () => { assert.equal((classifyResponse(429, null, "30") as any).retryAfterMs, 30000); });
});

describe("createHttpSender", () => {
  const r = buildReport(draft, fixed("2026-01-01T00:00:00Z"));
  it("network failure → retry (never throws)", async () => {
    const s = createHttpSender("http://x", { fetchImpl: (async () => { throw new TypeError("Network request failed"); }) as any });
    assert.equal((await s.send(r, { queued: false })).kind, "retry");
  });
  it("timeout → retry", async () => {
    const s = createHttpSender("http://x", { timeoutMs: 20, fetchImpl: ((_u: any, init: any) => new Promise((_res, rej) => init.signal.addEventListener("abort", () => rej(Object.assign(new Error("abort"), { name: "AbortError" }))))) as any });
    const res = await s.send(r, { queued: false });
    assert.deepEqual([res.kind, (res as any).message], ["retry", "Timed out"]);
  });
  it("posts JSON to /api/reports and parses the ack", async () => {
    let seen: any;
    const s = createHttpSender("http://x/", { fetchImpl: (async (url: string, init: any) => { seen = { url, body: JSON.parse(init.body) }; return new Response(JSON.stringify({ status: "new", receivedAt: "t", duplicate: false }), { status: 201 }); }) as any });
    assert.equal((await s.send(r, { queued: true })).kind, "ok");
    assert.equal(seen.url, "http://x/api/reports");
    assert.equal(seen.body.queued, true);
  });
});

describe("runSync (the queue)", () => {
  it("sends oldest first, one at a time, and each success clears only its own report", async () => {
    const store = new MemoryStore();
    const a = make(store, 3), b = make(store, 1), c = make(store, 2);
    let inFlight = 0, maxInFlight = 0;
    const { sender, calls } = scripted(async () => { inFlight++; maxInFlight = Math.max(maxInFlight, inFlight); await new Promise((r) => setTimeout(r, 5)); inFlight--; return ok(); });
    const summary = await runSync(store, sender);
    assert.deepEqual(calls.map((x) => x.id), [b.id, c.id, a.id]);
    assert.equal(maxInFlight, 1);
    assert.equal(summary.sent, 3);
    assert.ok([a, b, c].every((r) => r.delivery === "sent"));
    assert.equal((await store.listQueued()).length, 0);
  });

  it("a network failure keeps the report, stops the run (no battery-draining loop), and backs off", async () => {
    const store = new MemoryStore();
    const a = make(store, 1), b = make(store, 2);
    const { sender, calls } = scripted(() => ({ kind: "retry", message: "No connection" }));
    const summary = await runSync(store, sender, { now: () => 1000 });
    assert.equal(calls.length, 1);
    assert.equal(summary.networkDown, true);
    assert.equal(a.delivery, "queued"); assert.equal(a.attempts, 1); assert.equal(a.nextAttemptAt, 1000 + 5000);
    assert.equal(b.attempts, 0);
  });

  it("respects backoff unless forced (connectivity restored)", async () => {
    const store = new MemoryStore();
    const a = make(store, 1, { attempts: 2, nextAttemptAt: 10_000 });
    const { sender, calls } = scripted(() => ok());
    await runSync(store, sender, { now: () => 5_000 });
    assert.equal(calls.length, 0);
    await runSync(store, sender, { now: () => 5_000, force: true });
    assert.equal(calls.length, 1);
    assert.equal(a.delivery, "sent");
  });

  it("flags reports that were retried as queued=true; first attempts as false", async () => {
    const store = new MemoryStore();
    make(store, 1); make(store, 2, { attempts: 3 });
    const { sender, calls } = scripted(() => ok());
    await runSync(store, sender, { force: true });
    assert.deepEqual(calls.map((c) => c.queued), [false, true]);
  });

  it("a rejected report is marked and does not block the ones behind it", async () => {
    const store = new MemoryStore();
    const bad = make(store, 1), good = make(store, 2);
    const { sender } = scripted((r) => (r.id === bad.id ? { kind: "rejected", message: "Invalid report" } : ok()));
    const s = await runSync(store, sender);
    assert.equal(bad.delivery, "rejected"); assert.equal(bad.lastError, "Invalid report");
    assert.equal(good.delivery, "sent"); assert.equal(s.rejected, 1); assert.equal(s.sent, 1);
  });

  it("server 'duplicate' ack clears the queue (retry after a lost response)", async () => {
    const store = new MemoryStore();
    const a = make(store, 1, { attempts: 1 });
    await runSync(store, scripted(() => ok(true)).sender, { force: true });
    assert.equal(a.delivery, "sent");
  });

  it("Retry-After longer than backoff wins", async () => {
    const store = new MemoryStore();
    const a = make(store, 1);
    await runSync(store, scripted(() => ({ kind: "retry", message: "429", retryAfterMs: 60_000 })).sender, { now: () => 0 });
    assert.equal(a.nextAttemptAt, 60_000);
  });

  it("backoff doubles and is capped at 2 minutes", () => {
    assert.deepEqual([1, 2, 3, 4, 5, 6, 9].map(backoffDelayMs), [5000, 10000, 20000, 40000, 80000, 120000, 120000]);
  });
});

describe("SyncCoordinator", () => {
  it("never runs two syncs at once and never double-sends a report", async () => {
    const store = new MemoryStore();
    const a = make(store, 1);
    const { sender, calls } = scripted(async () => { await new Promise((r) => setTimeout(r, 20)); return ok(); });
    const c = new SyncCoordinator(store, sender);
    await Promise.all([c.trigger(), c.trigger(), c.trigger({ force: true })]);
    assert.equal(calls.filter((x) => x.id === a.id).length, 1);
    assert.equal(a.delivery, "sent");
  });

  it("a report created while a sync is running is sent right after, not on the next timer tick", async () => {
    const store = new MemoryStore();
    make(store, 1);
    let late: LocalReport | undefined;
    const { sender, calls } = scripted(async () => {
      if (!late) { late = make(store, 2); void c.trigger({ force: true }); }
      return ok();
    });
    const c = new SyncCoordinator(store, sender);
    await c.trigger();
    assert.equal(calls.length, 2);
    assert.equal(late!.delivery, "sent");
  });

  it("a storage error inside a run cannot crash the app", async () => {
    const store = new MemoryStore();
    store.listQueued = async () => { throw new Error("db locked"); };
    const c = new SyncCoordinator(store, scripted(() => ok()).sender);
    await c.trigger();
    assert.equal(c.isRunning, false);
  });
});
