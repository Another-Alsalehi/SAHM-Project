/**
 * Resolved layer of the dashboard map: real HTTP server + real PostgreSQL, in its own database
 * (like the acceptance and security suites) so it never races the other files.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import pg from "pg";
import { assertDbReachable } from "./db-guard";

const BASE_URL = process.env.TEST_DATABASE_URL ?? "postgresql://postgres:password@localhost:5432/sahm_test";
const OWN_DB = `${new URL(BASE_URL).pathname.replace(/^\//, "") || "sahm_test"}_resolved`;
const TEST_URL = (() => {
  const url = new URL(BASE_URL);
  url.pathname = `/${OWN_DB}`;
  return url.toString();
})();

process.env.DATABASE_URL = TEST_URL;
process.env.JWT_SECRET = "resolved-secret-0123456789abcdef012345678";
process.env.TRUST_PROXY = "1";

let reachable = true;
const probe = new pg.Client({ connectionString: BASE_URL });
try {
  await probe.connect();
  const { rows } = await probe.query("SELECT 1 FROM pg_database WHERE datname = $1", [OWN_DB]);
  if (rows.length === 0) await probe.query(`CREATE DATABASE "${OWN_DB}"`);
} catch {
  reachable = false;
}
assertDbReachable(reachable, BASE_URL);

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes("api.open-meteo.com")) {
    return new Response(JSON.stringify({ current: { precipitation: 0, wind_speed_10m: 5 } }), { status: 200 });
  }
  return realFetch(input, init);
}) as typeof fetch;

type Row = Record<string, any>;
const P = { lat: 23.6, lon: 58.5 };
const REASON = "Field team confirmed the area is clear";

describe("SAHM resolved layer", { skip: !reachable && "test database not reachable" }, () => {
  let server: Server;
  let base: string;
  let pool: pg.Pool;
  let token = "";
  let ipSeq = 0;

  const api = async (method: string, path: string, body?: unknown, auth: string | false = token) => {
    ipSeq += 1;
    const res = await realFetch(base + path, {
      method,
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": `198.${(ipSeq >> 16) & 255}.${(ipSeq >> 8) & 255}.${ipSeq & 255}`,
        ...(auth ? { authorization: `Bearer ${auth}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as any };
  };

  const report = (over: Record<string, unknown> = {}) => ({
    localId: randomUUID(),
    hazardType: "flood",
    latitude: P.lat,
    longitude: P.lon,
    locationAccuracyM: 10,
    battery: 80,
    description: null,
    createdAt: new Date().toISOString(),
    queued: false,
    ...over,
  });
  const submit = async (over: Record<string, unknown> = {}) => {
    const res = await api("POST", "/api/reports", report(over), false);
    assert.equal(res.status, 201);
    return res.body.id as string;
  };
  const row = async (id: string) => (await pool.query("SELECT * FROM sahm_reports WHERE id = $1", [id])).rows[0] as Row;
  const statusOf = async (ids: string[]) => Promise.all(ids.map(async (id) => (await row(id)).status as string));
  const audit = async (where = "TRUE", args: unknown[] = []) =>
    (await pool.query(`SELECT * FROM sahm_audit_events WHERE ${where} ORDER BY created_at, id`, args)).rows as Row[];

  /** Three flood reports at the same spot: one cluster. */
  const makeCluster = async () => {
    const ids = [await submit(), await submit(), await submit()];
    const clusterId = (await row(ids[0])).cluster_id as string;
    assert.deepEqual(await Promise.all(ids.map(async (id) => (await row(id)).cluster_id)), [clusterId, clusterId, clusterId]);
    return { ids, clusterId };
  };

  before(async () => {
    pool = new pg.Pool({ connectionString: TEST_URL });
    const dir = join(import.meta.dirname, "..", "..", "..", "packages", "db", "migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await pool.query(readFileSync(join(dir, f), "utf8"));
    const { default: app } = await import("../src/app");
    const { hashPassword } = await import("../src/lib/auth");
    await pool.query("TRUNCATE sahm_reports, sahm_audit_events, sahm_responders");
    await pool.query("INSERT INTO sahm_responders (id,email,name,password_hash,role,created_at) VALUES ($1,$2,$3,$4,'responder',now())", [
      randomUUID(), "ops@sahm.test", "Ops Officer", await hashPassword("correct-horse-battery"),
    ]);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    token = (await api("POST", "/api/auth/login", { email: "ops@sahm.test", password: "correct-horse-battery" }, false)).body.token;
  });

  beforeEach(async () => {
    await pool.query("TRUNCATE sahm_reports, sahm_audit_events");
    (await import("../src/lib/weather")).clearWeatherCache();
  });

  after(async () => {
    server?.close();
    await pool?.end();
    await probe.end().catch(() => {});
    const { pool: appPool } = await import("@sahm/db");
    await appPool.end();
  });

  const DAY = 24 * 60 * 60 * 1000;
  const setResolvedAt = (id: string, at: Date) =>
    pool.query("UPDATE sahm_audit_events SET created_at = $2 WHERE report_id = $1 AND metadata->>'to' = 'resolved'", [id, at]);

  it("the default list holds open reports only, priority-ordered, and does not grow with resolved ones", async () => {
    const low = await submit({ hazardType: "other", latitude: 24.5 });
    const high = await submit({ hazardType: "fire", latitude: 22.5, description: "إصابة" });
    const done = await submit({ hazardType: "flood", latitude: 21.5 });
    await api("PATCH", `/api/reports/${done}/status`, { status: "resolved" });
    const live = await api("GET", "/api/reports");
    assert.equal(live.status, 200);
    assert.deepEqual(live.body.map((r: Row) => r.id), [high, low]);
    assert.ok(live.body.every((r: Row) => r.status !== "resolved"));
    assert.ok(live.body.every((r: Row) => !("resolvedAt" in r)));
  });

  it("returns resolved reports only when asked, with who, when, why and the original priority and score", async () => {
    const { ids, clusterId } = await makeCluster();
    const open = await submit({ hazardType: "fire", latitude: 22.5 });
    const before = await row(ids[0]);
    const t0 = Date.now();
    await api("POST", `/api/clusters/${clusterId}/resolve`, { reason: REASON });
    const res = await api("GET", "/api/reports?resolved=all");
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.map((r: Row) => r.id).sort(), [...ids].sort());
    assert.ok(!res.body.some((r: Row) => r.id === open));
    const r = res.body.find((x: Row) => x.id === ids[0]);
    assert.equal(r.status, "resolved");
    assert.equal(r.resolvedBy, "ops@sahm.test");
    assert.equal(r.resolveReason, REASON);
    assert.ok(Math.abs(new Date(r.resolvedAt).getTime() - t0) < 10_000);
    assert.equal(r.priority, before.priority);
    assert.equal(r.score, before.score);
    assert.equal(r.hazardType, "flood");
    assert.equal(r.clusterId, clusterId);
    assert.ok(r.createdAt);
    // The live list never shows them.
    assert.deepEqual((await api("GET", "/api/reports")).body.map((x: Row) => x.id), [open]);
  });

  it("a report resolved one by one (no reason) is listed with a null reason, not an invented one", async () => {
    const id = await submit();
    await api("PATCH", `/api/reports/${id}/status`, { status: "resolved" });
    const [r] = (await api("GET", "/api/reports?resolved=7d")).body;
    assert.equal(r.id, id);
    assert.equal(r.resolvedBy, "ops@sahm.test");
    assert.equal(r.resolveReason, null);
    assert.ok(r.resolvedAt);
  });

  it("time filter boundaries are inclusive on the lower edge, on resolve time", async () => {
    const { resolvedSince, listResolvedReports } = await import("../src/lib/resolved");
    const now = new Date("2026-11-08T12:00:00.000Z");
    assert.equal(resolvedSince("24h", now)!.toISOString(), "2026-11-07T12:00:00.000Z");
    assert.equal(resolvedSince("7d", now)!.toISOString(), "2026-11-01T12:00:00.000Z");
    assert.equal(resolvedSince("all", now), null);

    const ids = { in24: "", edge24: "", out24: "", edge7: "", out7: "", legacy: "" };
    for (const k of Object.keys(ids) as Array<keyof typeof ids>) {
      ids[k] = await submit({ latitude: 20 + Object.keys(ids).indexOf(k) });
      await api("PATCH", `/api/reports/${ids[k]}/status`, { status: "resolved" });
    }
    await setResolvedAt(ids.in24, new Date(now.getTime() - DAY + 1000));
    await setResolvedAt(ids.edge24, new Date(now.getTime() - DAY));
    await setResolvedAt(ids.out24, new Date(now.getTime() - DAY - 1));
    await setResolvedAt(ids.edge7, new Date(now.getTime() - 7 * DAY));
    await setResolvedAt(ids.out7, new Date(now.getTime() - 7 * DAY - 1));
    await pool.query("DELETE FROM sahm_audit_events WHERE report_id = $1", [ids.legacy]); // resolved with no audit record

    const idsOf = async (w: "24h" | "7d" | "all") => (await listResolvedReports(w, now)).map((r) => r.id).sort();
    assert.deepEqual(await idsOf("24h"), [ids.in24, ids.edge24].sort());
    assert.deepEqual(await idsOf("7d"), [ids.in24, ids.edge24, ids.out24, ids.edge7].sort());
    assert.deepEqual(await idsOf("all"), Object.values(ids).sort());
    const legacy = (await listResolvedReports("all", now)).find((r) => r.id === ids.legacy)!;
    assert.deepEqual([legacy.resolvedAt, legacy.resolvedBy, legacy.resolveReason], [null, null, null]);
  });

  it("the time filter is applied by the server through the HTTP parameter", async () => {
    const recent = await submit({ latitude: 20 });
    const old = await submit({ latitude: 21 });
    const ancient = await submit({ latitude: 22 });
    for (const id of [recent, old, ancient]) await api("PATCH", `/api/reports/${id}/status`, { status: "resolved" });
    await setResolvedAt(recent, new Date(Date.now() - 23.9 * 60 * 60 * 1000));
    await setResolvedAt(old, new Date(Date.now() - 24.1 * 60 * 60 * 1000));
    await setResolvedAt(ancient, new Date(Date.now() - 8 * DAY));
    const ids = async (w: string) => (await api("GET", `/api/reports?resolved=${w}`)).body.map((r: Row) => r.id);
    assert.deepEqual(await ids("24h"), [recent]);
    assert.deepEqual(await ids("7d"), [recent, old]);
    assert.deepEqual(await ids("all"), [recent, old, ancient]);
  });

  it("uses the latest resolve event, and a reopened report leaves the resolved list", async () => {
    const id = await submit();
    await api("PATCH", `/api/reports/${id}/status`, { status: "resolved" });
    await setResolvedAt(id, new Date(Date.now() - 3 * DAY));
    assert.equal((await api("GET", "/api/reports?resolved=24h")).body.length, 0);
    await api("POST", `/api/reports/${id}/reopen`, { reason: "not fixed" });
    assert.equal((await api("GET", "/api/reports?resolved=all")).body.length, 0);
    assert.equal((await api("GET", "/api/reports")).body.length, 1);
    await api("PATCH", `/api/reports/${id}/status`, { status: "resolved" });
    const [r] = (await api("GET", "/api/reports?resolved=24h")).body;
    assert.equal(r.id, id, "resolved again just now: inside 24h even though the first resolve was 3 days ago");
  });

  it("resolved reports do not count in the live summary or the live cluster count", async () => {
    const { clusterId } = await makeCluster();
    const before = (await api("GET", "/api/dashboard/summary")).body;
    assert.equal(before.clusters, 1);
    assert.equal(before.open, 3);
    await api("POST", `/api/clusters/${clusterId}/resolve`, { reason: REASON });
    const after = (await api("GET", "/api/dashboard/summary")).body;
    assert.equal(after.clusters, 0);
    assert.equal(after.open, 0);
    assert.equal((await api("GET", "/api/reports")).body.length, 0);
  });

  it("validates the parameter and requires a responder login", async () => {
    await submit();
    for (const bad of ["resolved=", "resolved=1h", "resolved=ALL", "resolved=24h&resolved=7d", "resolved[]=all", "resolved=true"]) {
      assert.equal((await api("GET", `/api/reports?${bad}`)).status, 400, bad);
    }
    assert.equal((await api("GET", "/api/reports?resolved=all", undefined, false)).status, 401);
    assert.equal((await api("GET", "/api/reports?resolved=all", undefined, "bad-token")).status, 401);
    assert.equal((await api("GET", "/api/reports")).status, 200);
  });
});
