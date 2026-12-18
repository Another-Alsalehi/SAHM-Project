/**
 * Resolve / reopen cluster: real HTTP server + real PostgreSQL, in its own database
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
const OWN_DB = `${new URL(BASE_URL).pathname.replace(/^\//, "") || "sahm_test"}_clusters`;
const TEST_URL = (() => {
  const url = new URL(BASE_URL);
  url.pathname = `/${OWN_DB}`;
  return url.toString();
})();

process.env.DATABASE_URL = TEST_URL;
process.env.JWT_SECRET = "cluster-secret-0123456789abcdef0123456789ab";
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

describe("SAHM resolve / reopen cluster", { skip: !reachable && "test database not reachable" }, () => {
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

  it("resolves every open report of the cluster in one call and leaves other clusters alone", async () => {
    const { ids, clusterId } = await makeCluster();
    const otherHazard = await submit({ hazardType: "fire" });
    const res = await api("POST", `/api/clusters/${clusterId}/resolve`, { reason: REASON, expectedCount: 3 });
    assert.equal(res.status, 200);
    assert.equal(res.body.changedCount, 3);
    assert.equal(res.body.skippedCount, 0);
    assert.equal(res.body.action, "resolve");
    assert.deepEqual([...res.body.reportIds].sort(), [...ids].sort());
    assert.deepEqual(await statusOf(ids), ["resolved", "resolved", "resolved"]);
    assert.deepEqual(await statusOf([otherHazard]), ["new"]);
  });

  it("skips reports that are already resolved and only audits the ones it changed", async () => {
    const { ids, clusterId } = await makeCluster();
    assert.equal((await api("PATCH", `/api/reports/${ids[0]}/status`, { status: "resolved" })).status, 200);
    const res = await api("POST", `/api/clusters/${clusterId}/resolve`, { reason: REASON, expectedCount: 2 });
    assert.equal(res.status, 200);
    assert.equal(res.body.changedCount, 2);
    assert.equal(res.body.skippedCount, 1);
    assert.ok(!res.body.reportIds.includes(ids[0]));
    const batch = await audit("batch_id = $1", [res.body.batchId]);
    assert.equal(batch.length, 2);
    assert.ok(batch.every((a) => a.report_id !== ids[0]));
    // Resolving again: nothing is open, so it is refused and writes nothing.
    const again = await api("POST", `/api/clusters/${clusterId}/resolve`, { reason: REASON });
    assert.equal(again.status, 409);
    assert.equal((await audit("batch_id IS NOT NULL")).length, 2);
  });

  it("writes one audit row per report with who, when, reason, old/new status and a shared batch id", async () => {
    const { ids, clusterId } = await makeCluster();
    await api("PATCH", `/api/reports/${ids[2]}/status`, { status: "dispatched" });
    const before = Date.now();
    const res = await api("POST", `/api/clusters/${clusterId}/resolve`, { reason: `  ${REASON}  ` });
    assert.equal(res.status, 200);
    const rows = await audit("batch_id = $1", [res.body.batchId]);
    assert.equal(rows.length, 3);
    assert.deepEqual(rows.map((r) => r.report_id).sort(), [...ids].sort());
    for (const r of rows) {
      assert.equal(r.action, "status_change");
      assert.equal(r.actor, "ops@sahm.test");
      assert.ok(r.created_at.getTime() >= before - 1000 && r.created_at.getTime() <= Date.now() + 1000);
      assert.equal(r.metadata.to, "resolved");
      assert.equal(r.metadata.reason, REASON, "reason is trimmed");
      assert.equal(r.metadata.scope, "cluster");
      assert.equal(r.metadata.clusterId, clusterId);
      assert.equal(r.metadata.batchSize, 3);
      assert.equal(r.detail, `Status ${r.metadata.from} → resolved (cluster resolve): ${REASON}`);
    }
    assert.equal(rows.find((r) => r.report_id === ids[2])!.metadata.from, "dispatched");
    assert.equal(rows.find((r) => r.report_id === ids[0])!.metadata.from, "new");

    // The existing per-report formats are unchanged and carry no batch id.
    const single = await audit("action = 'status_change' AND batch_id IS NULL");
    assert.equal(single.length, 1);
    assert.equal(single[0].detail, "Status new → dispatched");
    assert.deepEqual(single[0].metadata, { from: "new", to: "dispatched" });
    const override = await api("PATCH", `/api/reports/${ids[0]}/priority`, { priority: "low", reason: "checked by phone" });
    assert.equal(override.status, 200);
    const ov = (await audit("action = 'priority_override'"))[0];
    assert.equal(ov.batch_id, null);
    assert.match(ov.detail, /^Priority \w+ → low \(system suggested \w+\): checked by phone$/);
  });

  it("is all or nothing: if one report fails, nothing is resolved and nothing is audited", async () => {
    const { ids, clusterId } = await makeCluster();
    const auditBefore = (await audit("action = 'status_change'")).length;
    await pool.query(`
      CREATE OR REPLACE FUNCTION sahm_test_fail_audit() RETURNS trigger AS $$
      BEGIN
        -- Fail the THIRD audit row of the batch, so two reports were already updated when it blows up.
        IF NEW.batch_id IS NOT NULL AND (SELECT count(*) FROM sahm_audit_events WHERE batch_id = NEW.batch_id) >= 2 THEN
          RAISE EXCEPTION 'injected failure';
        END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql;
      CREATE TRIGGER sahm_test_fail BEFORE INSERT ON sahm_audit_events FOR EACH ROW EXECUTE FUNCTION sahm_test_fail_audit();`);
    try {
      const res = await api("POST", `/api/clusters/${clusterId}/resolve`, { reason: REASON });
      assert.equal(res.status, 500);
      assert.match(res.body.error, /Nothing was changed/);
    } finally {
      await pool.query("DROP TRIGGER IF EXISTS sahm_test_fail ON sahm_audit_events; DROP FUNCTION IF EXISTS sahm_test_fail_audit()");
    }
    assert.deepEqual(await statusOf(ids), ["new", "new", "new"]);
    assert.equal((await audit("action = 'status_change'")).length, auditBefore);
    assert.equal((await audit("batch_id IS NOT NULL")).length, 0);
    // The failure left no lock or half state behind: the same call now succeeds.
    assert.equal((await api("POST", `/api/clusters/${clusterId}/resolve`, { reason: REASON })).status, 200);
    assert.deepEqual(await statusOf(ids), ["resolved", "resolved", "resolved"]);
  });

  it("reopens the whole cluster (only resolved members) with its own audited batch", async () => {
    const { ids, clusterId } = await makeCluster();
    const resolved = await api("POST", `/api/clusters/${clusterId}/resolve`, { reason: REASON });
    await api("PATCH", `/api/reports/${ids[0]}/status`, { status: "dispatched" }); // one member is open again
    const res = await api("POST", `/api/clusters/${clusterId}/reopen`, { reason: "Water is rising again", expectedCount: 2 });
    assert.equal(res.status, 200);
    assert.equal(res.body.action, "reopen");
    assert.equal(res.body.changedCount, 2);
    assert.equal(res.body.skippedCount, 1);
    assert.notEqual(res.body.batchId, resolved.body.batchId);
    assert.deepEqual(await statusOf(ids), ["dispatched", "new", "new"]);
    const rows = await audit("batch_id = $1", [res.body.batchId]);
    assert.equal(rows.length, 2);
    for (const r of rows) {
      assert.equal(r.actor, "ops@sahm.test");
      assert.equal(r.metadata.from, "resolved");
      assert.equal(r.metadata.to, "new");
      assert.equal(r.metadata.reason, "Water is rising again");
      assert.match(r.detail, /^Status resolved → new \(cluster reopen\): Water is rising again$/);
    }
    // Nothing resolved left: refused.
    await api("POST", `/api/clusters/${clusterId}/resolve`, { reason: REASON });
    await api("POST", `/api/clusters/${clusterId}/reopen`, { reason: REASON });
    assert.equal((await api("POST", `/api/clusters/${clusterId}/reopen`, { reason: REASON })).status, 409);
  });

  it("reopens a single report with a required reason, audited the same way", async () => {
    const { ids, clusterId } = await makeCluster();
    await api("POST", `/api/clusters/${clusterId}/resolve`, { reason: REASON });
    assert.equal((await api("POST", `/api/reports/${ids[1]}/reopen`, {})).status, 400);
    assert.equal((await api("POST", `/api/reports/${ids[1]}/reopen`, { reason: "ab" })).status, 400);
    assert.deepEqual(await statusOf(ids), ["resolved", "resolved", "resolved"]);
    const res = await api("POST", `/api/reports/${ids[1]}/reopen`, { reason: "Caller says it is not fixed" });
    assert.equal(res.status, 200);
    assert.equal(res.body.changedCount, 1);
    assert.deepEqual(res.body.reportIds, [ids[1]]);
    assert.deepEqual(await statusOf(ids), ["resolved", "new", "resolved"]);
    const rows = await audit("batch_id = $1", [res.body.batchId]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].report_id, ids[1]);
    assert.equal(rows[0].metadata.scope, "report");
    assert.equal(rows[0].detail, "Status resolved → new (report reopen): Caller says it is not fixed");
    // An open report cannot be "reopened"; unknown id is a 404.
    assert.equal((await api("POST", `/api/reports/${ids[1]}/reopen`, { reason: REASON })).status, 409);
    assert.equal((await api("POST", `/api/reports/${randomUUID()}/reopen`, { reason: REASON })).status, 404);
  });

  it("a new report after the cluster was resolved starts a new cluster; resolved reports are not members", async () => {
    const { ids, clusterId } = await makeCluster();
    const joining = await submit();
    assert.equal((await row(joining)).cluster_id, clusterId, "control: before resolving, a nearby report joins");
    await api("POST", `/api/clusters/${clusterId}/resolve`, { reason: REASON });

    const fresh = await submit();
    const f = await row(fresh);
    assert.notEqual(f.cluster_id, clusterId);
    assert.equal(f.cluster_size, 1);
    assert.equal(f.status, "new");
    assert.deepEqual(await statusOf([...ids, joining]), Array(4).fill("resolved"));
    assert.equal((await row(ids[0])).cluster_size, 4, "resolved members are not re-scored or resized");
    assert.equal(f.breakdown.cluster, 0);

    // A later report joins the NEW cluster, not the resolved one.
    const next = await submit();
    assert.equal((await row(next)).cluster_id, f.cluster_id);
    assert.equal((await row(next)).cluster_size, 2);
  });

  it("a single resolved report is not a cluster candidate either", async () => {
    const first = await submit();
    await api("PATCH", `/api/reports/${first}/status`, { status: "resolved" });
    const second = await submit();
    assert.notEqual((await row(second)).cluster_id, (await row(first)).cluster_id);
  });

  it("rejects unauthenticated and invalid callers without touching any data", async () => {
    const { ids, clusterId } = await makeCluster();
    const calls: Array<[string, unknown]> = [
      [`/api/clusters/${clusterId}/resolve`, { reason: REASON }],
      [`/api/clusters/${clusterId}/reopen`, { reason: REASON }],
      [`/api/reports/${ids[0]}/reopen`, { reason: REASON }],
    ];
    for (const [path, body] of calls) {
      assert.equal((await api("POST", path, body, false)).status, 401, `${path} without a token`);
      assert.equal((await api("POST", path, body, "not-a-real-token")).status, 401, `${path} with a bad token`);
    }
    assert.deepEqual(await statusOf(ids), ["new", "new", "new"]);
    assert.equal((await audit("batch_id IS NOT NULL")).length, 0);
  });

  it("validates the reason, the id and the confirmed count", async () => {
    const { ids, clusterId } = await makeCluster();
    const path = `/api/clusters/${clusterId}/resolve`;
    for (const body of [{}, { reason: "" }, { reason: "   " }, { reason: "ab" }, { reason: "x".repeat(501) }, { reason: 42 }, { reason: "bad\u0000char" }, { reason: REASON, expectedCount: 0 }, { reason: REASON, expectedCount: "3" }]) {
      assert.equal((await api("POST", path, body)).status, 400, JSON.stringify(body).slice(0, 60));
    }
    assert.equal((await api("POST", path, { reason: "x".repeat(500) })).status, 200, "500 characters is the limit");
    assert.equal((await api("POST", `/api/clusters/${encodeURIComponent("x' OR '1'='1")}/resolve`, { reason: REASON })).status, 400);
    assert.equal((await api("POST", `/api/clusters/${"a".repeat(65)}/resolve`, { reason: REASON })).status, 400);
    assert.equal((await api("POST", `/api/clusters/${randomUUID()}/resolve`, { reason: REASON })).status, 404);
    assert.equal((await api("POST", `/api/clusters/${encodeURIComponent("x' OR '1'='1")}/reopen`, { reason: REASON })).status, 400);

    // Count mismatch: the responder confirmed 3 but a report was resolved meanwhile.
    await pool.query("TRUNCATE sahm_reports, sahm_audit_events");
    const again = await makeCluster();
    await api("PATCH", `/api/reports/${again.ids[0]}/status`, { status: "resolved" });
    const stale = await api("POST", `/api/clusters/${again.clusterId}/resolve`, { reason: REASON, expectedCount: 3 });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.currentCount, 2);
    assert.deepEqual(await statusOf(again.ids), ["resolved", "new", "new"]);
    assert.ok(ids.length === 3);
  });

  it("stores a markup-looking reason as plain text and never as part of a query", async () => {
    const { clusterId } = await makeCluster();
    const nasty = `<img src=x onerror=alert(1)> '); DROP TABLE sahm_reports;--`;
    const res = await api("POST", `/api/clusters/${clusterId}/resolve`, { reason: nasty });
    assert.equal(res.status, 200);
    const rows = await audit("batch_id = $1", [res.body.batchId]);
    assert.ok(rows.every((r) => r.metadata.reason === nasty));
    assert.equal(Number((await pool.query("SELECT count(*) FROM sahm_reports")).rows[0].count), 3);
  });

  it("the audit log endpoint exposes the batch id; cluster members expose their status", async () => {
    const { ids, clusterId } = await makeCluster();
    const res = await api("POST", `/api/clusters/${clusterId}/resolve`, { reason: REASON });
    await pool.query("UPDATE sahm_responders SET role = 'admin'");
    const log = await api("GET", "/api/audit-log");
    assert.equal(log.status, 200);
    assert.equal(log.body.filter((e: Row) => e.batchId === res.body.batchId).length, 3);
    assert.ok(log.body.filter((e: Row) => e.action === "report_created").every((e: Row) => e.batchId === null));
    await pool.query("UPDATE sahm_responders SET role = 'responder'");
    const detail = await api("GET", `/api/reports/${ids[0]}`);
    assert.ok(detail.body.clusterMembers.every((m: Row) => m.status === "resolved"));
  });
});
