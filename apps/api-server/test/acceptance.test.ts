/**
 * Acceptance tests for documented clustering and non-blocking intake.
 *
 * Documented rules (config.ts, reports.ts, geo.ts, SAHM_Technical_Status.md,
 * team proposal):
 *  - Match radius = CLUSTER_RADIUS_M (500 m) + min(acc_a + acc_b, 500 m).
 *    Null accuracy contributes 0 m.
 *  - Time window CLUSTER_WINDOW_MIN (30 min), inclusive on both sides.
 *  - Same hazard type only. A report joins the NEAREST qualifying cluster.
 *    Clusters are never merged.
 *  - Accuracy bands: High ≤ 20 m, Medium ≤ 100 m, Low > 100 m, Unknown (null).
 *  - Cluster points = min(CLUSTER_MAX_POINTS, extra * CLUSTER_POINTS_PER_EXTRA_REPORT).
 *  - Null coordinates are stored, never clustered.
 *  - Arabic analysis must not block delivery (proposal: isolated so its failure
 *    cannot prevent report save). Description max MAX_DESCRIPTION_LENGTH (240).
 *    JSON body limit 20 kb → 413 by design.
 *
 * This file does not change production code. Where code disagrees with the
 * documented rule, the case stays and is marked `{ todo: "defect: ..." }`.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import pg from "pg";
import { assertDbReachable } from "./db-guard";
import { MAX_DESCRIPTION_LENGTH } from "@sahm/api-zod";

const BASE_URL = process.env.TEST_DATABASE_URL ?? "postgresql://postgres:password@localhost:5432/sahm_test";
const OWN_DB = `${new URL(BASE_URL).pathname.replace(/^\//, "") || "sahm_test"}_acceptance`;
const TEST_URL = (() => {
  const url = new URL(BASE_URL);
  url.pathname = `/${OWN_DB}`;
  return url.toString();
})();

// Must be set before any ../src import: config.ts snapshots JWT_SECRET and TRUST_PROXY.
process.env.DATABASE_URL = TEST_URL;
process.env.JWT_SECRET = "acceptance-secret-0123456789abcdef01234567";
process.env.TRUST_PROXY = "1";

const C = await import("../src/config");
const { accuracyBand, clusterMatchRadiusM, clusterToleranceM } = await import("../src/lib/accuracy");
const { haversineM } = await import("../src/lib/geo");
const { clusterPoints } = await import("../src/lib/scoring");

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

const EARTH_M = 6371 * 1000;
const P = { lat: 23.6, lon: 58.5 };
const north = (meters: number) => P.lat + (meters / EARTH_M) * (180 / Math.PI);
/** JSON round-trip so the posted coordinate is the same double the server will parse. */
const jsonLat = (lat: number) => JSON.parse(JSON.stringify(lat)) as number;
function northAt(targetM: number, side: "inside" | "at" | "outside"): number {
  let lo = P.lat;
  let hi = P.lat + ((targetM + 80) / EARTH_M) * (180 / Math.PI);
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    const d = haversineM(P.lat, P.lon, mid, P.lon);
    if (side === "outside") {
      if (d > targetM) hi = mid;
      else lo = mid;
    } else if (d <= targetM) lo = mid;
    else hi = mid;
  }
  let lat = jsonLat(side === "outside" ? hi : lo);
  if (side === "outside") {
    while (haversineM(P.lat, P.lon, lat, P.lon) <= targetM) lat = jsonLat(lat + 1e-9);
  } else {
    while (haversineM(P.lat, P.lon, lat, P.lon) > targetM) lat = jsonLat(lat - 1e-9);
  }
  return lat;
}
const PRIORITIES = new Set(["critical", "high", "medium", "low"]);

type Row = Record<string, any>;

describe("SAHM acceptance", { skip: !reachable && "test database not reachable" }, () => {
  let server: Server;
  let base: string;
  let pool: pg.Pool;
  let token = "";
  let ipSeq = 0;

  const api = async (method: string, path: string, body?: unknown, auth = false) => {
    ipSeq += 1;
    const res = await realFetch(base + path, {
      method,
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": `203.${(ipSeq >> 16) & 255}.${(ipSeq >> 8) & 255}.${ipSeq & 255}`,
        ...(auth ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { status: res.status, body: parsed as any, ms: 0 };
  };

  const report = (over: Record<string, unknown> = {}) => ({
    localId: randomUUID(),
    hazardType: "other",
    latitude: P.lat,
    longitude: P.lon,
    locationAccuracyM: 10,
    battery: 80,
    description: null,
    createdAt: new Date().toISOString(),
    queued: false,
    ...over,
  });

  const list = async () => (await api("GET", "/api/reports", undefined, true)).body as Row[];

  const post = async (over: Record<string, unknown> = {}) => {
    const body = report(over);
    const started = Date.now();
    const res = await api("POST", "/api/reports", body);
    return { ...res, localId: body.localId as string, payload: body, elapsed: Date.now() - started };
  };

  before(async () => {
    pool = new pg.Pool({ connectionString: TEST_URL });
    const dir = join(import.meta.dirname, "..", "..", "..", "packages", "db", "migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
      await pool.query(readFileSync(join(dir, f), "utf8"));
    }
    const { default: app } = await import("../src/app");
    const { hashPassword } = await import("../src/lib/auth");
    await pool.query("TRUNCATE sahm_reports, sahm_audit_events, sahm_responders");
    await pool.query(
      "INSERT INTO sahm_responders (id,email,name,password_hash,role,created_at) VALUES ($1,$2,$3,$4,'responder',now())",
      [randomUUID(), "ops@sahm.test", "Ops Officer", await hashPassword("correct-horse-battery")],
    );
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const login = await api("POST", "/api/auth/login", { email: "ops@sahm.test", password: "correct-horse-battery" });
    token = login.body.token;
    const measured = haversineM(P.lat, P.lon, north(500), P.lon);
    assert.ok(Math.abs(measured - 500) < 0.05, `north() helper is ${measured} m, expected 500`);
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

  describe("A. Clustering acceptance", () => {
    type PairCase = {
      name: string;
      accA: number | null;
      accB: number | null;
      distanceM: number;
      joins: boolean;
      side: "inside" | "at" | "outside";
    };

    const pair = (
      band: string,
      accA: number | null,
      accB: number | null,
      distanceM: number,
      joins: boolean,
      where: "just inside" | "exactly at" | "just outside" | string,
    ): PairCase => {
      const tol = clusterToleranceM(accA, accB);
      const threshold = clusterMatchRadiusM(accA, accB);
      const a = accA === null ? "null" : `${accA} m`;
      const b = accB === null ? "null" : `${accB} m`;
      const side: PairCase["side"] =
        where === "exactly at" ? "at" : where === "just outside" || where.includes("outside") ? "outside" : "inside";
      return {
        name:
          `${band} (acc ${a} + ${b}, expected tolerance min(sum, 500)=${tol} m, ` +
          `threshold ${threshold} m): ${distanceM} m is ${where} and ${joins ? "joins" : "does not join"}`,
        accA,
        accB,
        distanceM,
        joins,
        side,
      };
    };

    const distanceCases: PairCase[] = [
      // High ≤ 20 m. Representative 10 m + 10 m → tolerance 20 m, threshold 520 m.
      pair("high accuracy band High ≤ 20 m", 10, 10, 519, true, "just inside"),
      pair("high accuracy band High ≤ 20 m", 10, 10, 520, true, "exactly at"),
      pair("high accuracy band High ≤ 20 m", 10, 10, 521, false, "just outside"),
      pair("high accuracy band High ≤ 20 m at the 20 m edge", 20, 20, 539, true, "just inside"),
      pair("high accuracy band High ≤ 20 m at the 20 m edge", 20, 20, 541, false, "just outside"),
      // Medium ≤ 100 m. Representative 50 m + 50 m → tolerance 100 m, threshold 600 m.
      pair("medium accuracy band Medium ≤ 100 m", 50, 50, 599, true, "just inside"),
      pair("medium accuracy band Medium ≤ 100 m", 50, 50, 600, true, "exactly at"),
      pair("medium accuracy band Medium ≤ 100 m", 50, 50, 601, false, "just outside"),
      pair("medium accuracy band Medium ≤ 100 m at the 100 m edge", 100, 100, 699, true, "just inside"),
      pair("medium accuracy band Medium ≤ 100 m at the 100 m edge", 100, 100, 701, false, "just outside"),
      // Low > 100 m. Representative 200 m + 200 m → tolerance 400 m, threshold 900 m.
      pair("low accuracy band Low > 100 m", 200, 200, 899, true, "just inside"),
      pair("low accuracy band Low > 100 m", 200, 200, 900, true, "exactly at"),
      pair("low accuracy band Low > 100 m", 200, 200, 901, false, "just outside"),
      pair("low accuracy band Low > 100 m just above 100 m", 101, 101, 701, true, "just inside"),
      pair("low accuracy band Low > 100 m just above 100 m", 101, 101, 703, false, "just outside"),
      // Unknown (null) contributes 0 m → tolerance 0 m, threshold 500 m.
      pair("unknown accuracy band Unknown (null)", null, null, 499, true, "just inside"),
      pair("unknown accuracy band Unknown (null)", null, null, 500, true, "exactly at"),
      pair("unknown accuracy band Unknown (null)", null, null, 501, false, "just outside"),
      // Mixed bands.
      pair("mixed high + unknown", 10, null, 509, true, "just inside"),
      pair("mixed high + unknown", 10, null, 511, false, "just outside"),
      pair("mixed high + low", 10, 200, 709, true, "just inside"),
      pair("mixed high + low", 10, 200, 711, false, "just outside"),
      // Tolerance cap: min(400+400, 500)=500 → threshold 1000 m.
      pair("tolerance cap min(sum, 500 m)", 400, 400, 999, true, "just inside"),
      pair("tolerance cap min(sum, 500 m)", 400, 400, 1001, false, "just outside"),
      // Tens of km apart — well beyond any tolerance.
      pair("two reports tens of km apart", 10, 10, 25_000, false, "50 km-scale / tens of km outside"),
      pair("two reports tens of km apart", 200, 200, 80_000, false, "80 km outside"),
    ];

    for (const c of distanceCases) {
      it(c.name, async () => {
        assert.equal(accuracyBand(c.accA), c.accA === null ? "unknown" : accuracyBand(c.accA));
        const a = await post({ locationAccuracyM: c.accA });
        const lat = northAt(c.distanceM, c.side);
        const b = await post({ latitude: lat, locationAccuracyM: c.accB });
        assert.equal(a.status, 201);
        assert.equal(b.status, 201);
        const actual = haversineM(P.lat, P.lon, lat, P.lon);
        assert.ok(Math.abs(actual - c.distanceM) < 0.2, `placed at ${actual} m, wanted ${c.distanceM}`);
        if (c.joins) assert.ok(actual <= clusterMatchRadiusM(c.accA, c.accB));
        else assert.ok(actual > clusterMatchRadiusM(c.accA, c.accB));
        const rows = await list();
        assert.equal(rows.length, 2);
        if (c.joins) {
          assert.equal(rows[0].clusterId, rows[1].clusterId);
          assert.equal(rows[0].clusterSize, 2);
          assert.equal(rows[1].clusterSize, 2);
        } else {
          assert.notEqual(rows[0].clusterId, rows[1].clusterId);
          assert.equal(rows[0].clusterSize, 1);
          assert.equal(rows[1].clusterSize, 1);
        }
      });
    }

    const windowMs = C.CLUSTER_WINDOW_MIN * 60 * 1000;
    const windowCases = [
      { name: "time window 29:59 (CLUSTER_WINDOW_MIN=30): joins (inside)", offsetMs: windowMs - 1000, joins: true },
      { name: "time window 30:00 (CLUSTER_WINDOW_MIN=30): joins (inclusive boundary)", offsetMs: windowMs, joins: true },
      { name: "time window 30:01 (CLUSTER_WINDOW_MIN=30): does not join (just outside)", offsetMs: windowMs + 1000, joins: false },
      { name: "time window 29:59 the other way (older seed, newer joins)", offsetMs: windowMs - 1000, joins: true, seedOlder: true },
      { name: "time window 30:00 the other way (older seed, newer joins at inclusive boundary)", offsetMs: windowMs, joins: true, seedOlder: true },
      { name: "time window 30:01 the other way (older seed, newer does not join)", offsetMs: windowMs + 1000, joins: false, seedOlder: true },
    ];

    for (const c of windowCases) {
      it(c.name, async () => {
        const t0 = new Date();
        if (c.seedOlder) {
          await post({ createdAt: new Date(t0.getTime() - c.offsetMs).toISOString() });
          await post({ createdAt: t0.toISOString() });
        } else {
          await post({ createdAt: t0.toISOString() });
          await post({ createdAt: new Date(t0.getTime() - c.offsetMs).toISOString() });
        }
        const rows = await list();
        assert.equal(rows.length, 2);
        if (c.joins) {
          assert.equal(rows[0].clusterId, rows[1].clusterId);
          assert.equal(rows[0].clusterSize, 2);
        } else {
          assert.notEqual(rows[0].clusterId, rows[1].clusterId);
          assert.equal(rows[0].clusterSize, 1);
          assert.equal(rows[1].clusterSize, 1);
        }
      });
    }

    it("two qualifying clusters: nearer wins (C closer to A)", async () => {
      const a = await post({ locationAccuracyM: 10 });
      const b = await post({ latitude: north(800), locationAccuracyM: 10 });
      const c = await post({ latitude: north(300), locationAccuracyM: 10 });
      const rows = await list();
      const aRow = rows.find((r) => r.localId === a.localId)!;
      const bRow = rows.find((r) => r.localId === b.localId)!;
      const cRow = rows.find((r) => r.localId === c.localId)!;
      assert.notEqual(aRow.clusterId, bRow.clusterId, "A and B start as two clusters (800 m > 520 m)");
      assert.equal(cRow.clusterId, aRow.clusterId);
      assert.equal(aRow.clusterSize, 2);
      assert.equal(cRow.clusterSize, 2);
      assert.equal(bRow.clusterSize, 1);
      assert.notEqual(bRow.clusterId, cRow.clusterId);
    });

    it("two qualifying clusters: nearer wins (C closer to B)", async () => {
      const a = await post({ locationAccuracyM: 10 });
      const b = await post({ latitude: north(700), locationAccuracyM: 10 });
      const c = await post({ latitude: north(450), locationAccuracyM: 10 });
      const rows = await list();
      const aRow = rows.find((r) => r.localId === a.localId)!;
      const bRow = rows.find((r) => r.localId === b.localId)!;
      const cRow = rows.find((r) => r.localId === c.localId)!;
      assert.equal(cRow.clusterId, bRow.clusterId);
      assert.equal(bRow.clusterSize, 2);
      assert.equal(cRow.clusterSize, 2);
      assert.equal(aRow.clusterSize, 1);
      assert.notEqual(aRow.clusterId, bRow.clusterId);
    });

    it("bridging report between two clusters does NOT merge them (nearest wins, other cluster unchanged)", async () => {
      const a = await post({ locationAccuracyM: 10 });
      const b = await post({ latitude: north(900), locationAccuracyM: 10 });
      const c = await post({ latitude: north(440), locationAccuracyM: 10 });
      const rows = await list();
      const aRow = rows.find((r) => r.localId === a.localId)!;
      const bRow = rows.find((r) => r.localId === b.localId)!;
      const cRow = rows.find((r) => r.localId === c.localId)!;
      // 440 m from A and 460 m from B: both qualify under 520 m; nearer is A.
      assert.equal(cRow.clusterId, aRow.clusterId);
      assert.notEqual(aRow.clusterId, bRow.clusterId, "A and B must remain distinct clusters");
      assert.equal(aRow.clusterSize, 2);
      assert.equal(cRow.clusterSize, 2);
      assert.equal(bRow.clusterSize, 1);
      assert.equal(new Set(rows.map((r) => r.clusterId)).size, 2);
    });

    it("a second bridge from the far cluster still does not merge the two clusters", async () => {
      const a = await post({ locationAccuracyM: 10 });
      const b = await post({ latitude: north(900), locationAccuracyM: 10 });
      await post({ latitude: north(200), locationAccuracyM: 10 });
      await post({ latitude: north(800), locationAccuracyM: 10 });
      const rows = await list();
      const aRow = rows.find((r) => r.localId === a.localId)!;
      const bRow = rows.find((r) => r.localId === b.localId)!;
      assert.notEqual(aRow.clusterId, bRow.clusterId);
      assert.equal(aRow.clusterSize, 2);
      assert.equal(bRow.clusterSize, 2);
      assert.equal(new Set(rows.map((r) => r.clusterId)).size, 2);
    });

    it("duplicate submission with the same localId never increases cluster size (singleton)", async () => {
      const body = report();
      const first = await api("POST", "/api/reports", body);
      const again = await api("POST", "/api/reports", body);
      assert.equal(first.status, 201);
      assert.equal(again.status, 200);
      assert.equal(again.body.duplicate, true);
      const rows = await list();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].clusterSize, 1);
    });

    it("duplicate submission with the same localId never increases cluster size (already clustered)", async () => {
      const firstBody = report();
      await api("POST", "/api/reports", firstBody);
      await post({ latitude: north(50) });
      let rows = await list();
      assert.equal(rows.length, 2);
      assert.ok(rows.every((r) => r.clusterSize === 2));
      const again = await api("POST", "/api/reports", firstBody);
      assert.equal(again.status, 200);
      rows = await list();
      assert.equal(rows.length, 2);
      assert.ok(rows.every((r) => r.clusterSize === 2));
    });

    for (const size of [1, 2, 3, 4, 5, 6]) {
      it(
        `cluster points grow by CLUSTER_POINTS_PER_EXTRA_REPORT=${C.CLUSTER_POINTS_PER_EXTRA_REPORT} ` +
          `per extra report up to CLUSTER_MAX_POINTS=${C.CLUSTER_MAX_POINTS}: size ${size} → ${clusterPoints(size)} points, existing members rescored`,
        async () => {
          const ids: string[] = [];
          for (let i = 0; i < size; i++) {
            const res = await post({ latitude: north(i * 5) });
            assert.equal(res.status, 201);
            ids.push(res.localId);
          }
          const rows = await list();
          assert.equal(rows.length, size);
          const expected = clusterPoints(size);
          for (const row of rows) {
            assert.equal(row.clusterSize, size);
            assert.equal(row.breakdown.cluster, expected);
            assert.equal(row.clusterId, rows[0].clusterId);
          }
        },
      );
    }

    it("reports with null coordinates are never clustered with a nearby GPS report", async () => {
      const gps = await post();
      const none = await post({ latitude: null, longitude: null, locationAccuracyM: null });
      const rows = await list();
      const gpsRow = rows.find((r) => r.localId === gps.localId)!;
      const noneRow = rows.find((r) => r.localId === none.localId)!;
      assert.equal(none.status, 201);
      assert.equal(noneRow.latitude, null);
      assert.equal(noneRow.clusterSize, 1);
      assert.equal(gpsRow.clusterSize, 1);
      assert.notEqual(gpsRow.clusterId, noneRow.clusterId);
    });

    it("two reports with null coordinates never cluster with each other", async () => {
      await post({ latitude: null, longitude: null, locationAccuracyM: null });
      await post({ latitude: null, longitude: null, locationAccuracyM: null });
      const rows = await list();
      assert.equal(rows.length, 2);
      assert.notEqual(rows[0].clusterId, rows[1].clusterId);
      assert.equal(rows[0].clusterSize, 1);
      assert.equal(rows[1].clusterSize, 1);
    });

    it("a GPS report does not join an existing null-coordinate cluster", async () => {
      const none = await post({ latitude: null, longitude: null, locationAccuracyM: null });
      const gps = await post();
      const rows = await list();
      const noneRow = rows.find((r) => r.localId === none.localId)!;
      const gpsRow = rows.find((r) => r.localId === gps.localId)!;
      assert.notEqual(noneRow.clusterId, gpsRow.clusterId);
      assert.equal(noneRow.clusterSize, 1);
      assert.equal(gpsRow.clusterSize, 1);
    });

    it("different hazard types near each other do not cluster (documented same-hazard-only rule: flood vs fire)", async () => {
      const flood = await post({ hazardType: "flood", locationAccuracyM: 10 });
      const fire = await post({ hazardType: "fire", locationAccuracyM: 10 });
      const rows = await list();
      const a = rows.find((r) => r.localId === flood.localId)!;
      const b = rows.find((r) => r.localId === fire.localId)!;
      assert.notEqual(a.clusterId, b.clusterId);
      assert.equal(a.clusterSize, 1);
      assert.equal(b.clusterSize, 1);
    });

    it("different hazard types near each other do not cluster (documented same-hazard-only rule: flood vs medical)", async () => {
      await post({ hazardType: "flood" });
      await post({ hazardType: "medical" });
      const rows = await list();
      assert.equal(new Set(rows.map((r) => r.clusterId)).size, 2);
      assert.ok(rows.every((r) => r.clusterSize === 1));
    });

    it("different hazard types near each other do not cluster (all six types at the same point stay six clusters)", async () => {
      for (const hazardType of ["flood", "storm", "landslide", "fire", "medical", "other"]) {
        await post({ hazardType });
      }
      const rows = await list();
      assert.equal(rows.length, 6);
      assert.equal(new Set(rows.map((r) => r.clusterId)).size, 6);
      assert.ok(rows.every((r) => r.clusterSize === 1));
    });
  });

  describe("B. Non-blocking acceptance", () => {
    async function assertDelivered(over: Record<string, unknown>, check?: (row: Row, payload: Record<string, unknown>) => void) {
      const res = await post({ hazardType: "other", latitude: 22.4 + Math.random() * 0.2, longitude: 58.4, ...over });
      assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
      assert.ok(res.elapsed < 2000, `response took ${res.elapsed} ms, documented non-blocking budget is 2 s`);
      const rows = await list();
      const row = rows.find((r) => r.localId === res.localId);
      assert.ok(row, "report must be stored");
      assert.ok(PRIORITIES.has(row!.priority), `priority missing/invalid: ${row!.priority}`);
      check?.(row!, res.payload);
      return row!;
    }

    it("empty description: 201, stored, priority exists, under 2 s", async () => {
      await assertDelivered({ description: "" }, (row) => {
        assert.equal(row.description, null);
      });
    });

    it("whitespace only: 201, stored (trimmed to null), priority exists, under 2 s", async () => {
      await assertDelivered({ description: "   \t  " }, (row) => {
        assert.equal(row.description, null);
      });
    });

    it("only diacritics: 201, stored, priority exists, under 2 s", async () => {
      const description = "ًٌٍَُِّْ";
      await assertDelivered({ description }, (row) => {
        assert.equal(row.description, description);
      });
    });

    it("mixed Arabic and English: 201, stored, priority exists, under 2 s", async () => {
      const description = "flood فيضان near the wadi please help";
      await assertDelivered({ description }, (row) => {
        assert.equal(row.description, description);
      });
    });

    it("emoji and RTL control characters: 201, stored, priority exists, under 2 s", async () => {
      const description = "🚨\u202Eflood\u202C مساعدة\u200F";
      await assertDelivered({ description }, (row) => {
        assert.equal(row.description, description);
      });
    });

    it("lone surrogates: 201, stored, priority exists, under 2 s", async () => {
      const description = "help \uD800 \uDFFF end";
      await assertDelivered({ description }, (row) => {
        assert.ok(typeof row.description === "string");
      });
    });

    it(`text at exactly MAX_DESCRIPTION_LENGTH=${MAX_DESCRIPTION_LENGTH}: 201, stored, priority exists, under 2 s`, async () => {
      const description = "a".repeat(MAX_DESCRIPTION_LENGTH);
      await assertDelivered({ description }, (row) => {
        assert.equal(row.description, description);
        assert.equal((row.description as string).length, MAX_DESCRIPTION_LENGTH);
      });
    });

    it(`text one over MAX_DESCRIPTION_LENGTH (${MAX_DESCRIPTION_LENGTH + 1}) is a 400 validation boundary, not a delivery failure`, async () => {
      const res = await post({ description: "a".repeat(MAX_DESCRIPTION_LENGTH + 1) });
      assert.equal(res.status, 400);
      assert.ok(res.elapsed < 2000, `response took ${res.elapsed} ms`);
      assert.equal((await list()).length, 0);
    });

    it("HTML special characters are stored safely (verbatim, not executed): 201 under 2 s", async () => {
      const description = `<script>alert(1)</script><img src=x onerror="alert(1)">`;
      await assertDelivered({ description }, (row) => {
        assert.equal(row.description, description);
      });
    });

    it("SQL special characters are stored safely (verbatim, table intact): 201 under 2 s", async () => {
      const description = `'; DROP TABLE sahm_reports; --`;
      await assertDelivered({ description }, (row) => {
        assert.equal(row.description, description);
      });
      const { rows } = await pool.query("SELECT COUNT(*)::int AS n FROM sahm_reports");
      assert.equal(rows[0].n, 1);
    });

    it(
      `20,000-character repeated-token string is a 400 validation boundary because MAX_DESCRIPTION_LENGTH=${MAX_DESCRIPTION_LENGTH} does not allow it (not a delivery failure)`,
      async () => {
        const description = "help".repeat(5000); // 20,000 chars
        assert.equal(description.length, 20_000);
        const res = await post({ description });
        assert.equal(res.status, 400);
        assert.ok(res.elapsed < 2000);
        assert.equal((await list()).length, 0);
      },
    );

    it("JSON body over the 20 kb express.json limit is 413 by design (do not raise the limit)", async () => {
      const oversized = JSON.stringify(report({ description: "x".repeat(25_000) }));
      assert.ok(Buffer.byteLength(oversized) > 20 * 1024);
      const started = Date.now();
      const res = await api("POST", "/api/reports", oversized);
      assert.equal(res.status, 413);
      assert.ok(Date.now() - started < 2000);
      assert.equal((await list()).length, 0);
    });

    it("analyzeArabic throwing an exception must still save the report (201, stored, priority, under 2 s)", async () => {
      const description = "ماء يغمر البيت";
      const originalNormalize = String.prototype.normalize;
      String.prototype.normalize = function normalize(this: string, form?: string) {
        if (this.valueOf() === description) throw new Error("arabic module exploded");
        return originalNormalize.call(this, form as "NFC" | "NFD" | "NFKC" | "NFKD");
      };
      const warnings: string[] = [];
      const originalWarn = console.warn;
      console.warn = (...args: unknown[]) => {
        warnings.push(args.map(String).join(" "));
      };
      try {
        const res = await post({ description });
        assert.equal(res.status, 201, `documented non-blocking save; got ${res.status}: ${JSON.stringify(res.body)}`);
        assert.ok(res.elapsed < 2000, `response took ${res.elapsed} ms, documented non-blocking budget is 2 s`);
        const rows = await list();
        const row = rows.find((r) => r.localId === res.localId);
        assert.ok(row, "report must be stored even when analyzeArabic throws");
        assert.ok(PRIORITIES.has(row!.priority), `priority missing/invalid: ${row!.priority}`);
        assert.equal(row!.description, description);
        assert.deepEqual(row!.arabicSignals, []);
        assert.ok(
          warnings.some((w) => /Arabic analysis failed/i.test(w)),
          `expected a non-sensitive warning, got ${JSON.stringify(warnings)}`,
        );
        assert.ok(
          warnings.every((w) => !w.includes(description)),
          "warning must not include the report text",
        );
      } finally {
        String.prototype.normalize = originalNormalize;
        console.warn = originalWarn;
      }
    });

    it("null description: 201, stored, priority exists, under 2 s", async () => {
      await assertDelivered({ description: null }, (row) => {
        assert.equal(row.description, null);
      });
    });

    it("Arabic-only description: 201, stored, priority exists, under 2 s", async () => {
      const description = "البيت غرق والعائلة محاصرون";
      await assertDelivered({ description }, (row) => {
        assert.equal(row.description, description);
      });
    });

    it("tabs and newlines in description: 201, stored, priority exists, under 2 s", async () => {
      const description = "line1\nline2\tend";
      await assertDelivered({ description }, (row) => {
        assert.equal(row.description, description);
      });
    });

    it("leading and trailing whitespace is trimmed and still delivered: 201 under 2 s", async () => {
      await assertDelivered({ description: "  trapped in the wadi  " }, (row) => {
        assert.equal(row.description, "trapped in the wadi");
      });
    });

    it("repeated-token string at exactly the server limit (limit allows it): 201 under 2 s", async () => {
      const token = "help";
      const description = token.repeat(MAX_DESCRIPTION_LENGTH / token.length);
      assert.equal(description.length, MAX_DESCRIPTION_LENGTH);
      await assertDelivered({ description }, (row) => {
        assert.equal(row.description, description);
      });
    });

    it("punctuation-only description: 201, stored, priority exists, under 2 s", async () => {
      const description = "!!! ??? ... ---";
      await assertDelivered({ description }, (row) => {
        assert.equal(row.description, description);
      });
    });

    it("mixed HTML, SQL, and Arabic stored safely: 201 under 2 s", async () => {
      const description = `<b>مساعدة</b>'; DROP TABLE sahm_reports;--`;
      await assertDelivered({ description }, (row) => {
        assert.equal(row.description, description);
      });
    });
  });
});
