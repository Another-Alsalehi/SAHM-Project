/**
 * End-to-end tests: real HTTP server + real PostgreSQL.
 * Uses TEST_DATABASE_URL (default: local sahm_test). Skipped if the database is unreachable.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import pg from "pg";
import { assertDbReachable } from "./db-guard";

const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgresql://postgres:password@localhost:5432/sahm_test";
process.env.DATABASE_URL = TEST_URL;
process.env.JWT_SECRET = "test-secret-0123456789abcdef0123456789abcdef";

let reachable = true;
const probe = new pg.Client({ connectionString: TEST_URL });
try {
  await probe.connect();
} catch {
  reachable = false;
}
assertDbReachable(reachable, TEST_URL);

const realFetch = globalThis.fetch;
let weatherMode: "ok" | "severe" | "down" = "ok";
let outlookMode: "ok" | "down" | "secret" = "ok";
let weatherFetches = 0;
let osrmDown = false;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes("/route/v1/driving/")) {
    if (osrmDown) throw new Error("osrm down");
    // Deterministic stub so rate-limit loops never hit the public OSRM demo.
    return new Response(
      JSON.stringify({
        code: "Ok",
        routes: [
          {
            distance: 1200,
            duration: 180,
            geometry: { coordinates: [[58.38, 23.58], [58.54, 23.61]] },
          },
        ],
      }),
      { status: 200 },
    );
  }
  if (url.includes("overpass") || url.includes("/api/interpreter")) {
    return new Response(JSON.stringify({ elements: [] }), { status: 200 });
  }
  if (url.includes("rainviewer.com") || url.includes("weather-maps.json")) {
    return new Response(
      JSON.stringify({
        generated: 1,
        radar: { past: [{ time: 1, path: "/v2/radar/abcd1234" }], nowcast: [] },
        satellite: { infrared: [{ time: 1, path: "/v2/satellite/efgh5678" }] },
      }),
      { status: 200 },
    );
  }
  if (url.includes("api.open-meteo.com")) {
    weatherFetches += 1;
    // Outlook requests ask for hourly/daily; scoring enrichment only asks for precipitation + wind.
    if (url.includes("hourly=") || url.includes("temperature_2m")) {
      if (outlookMode === "down") throw new Error("SECRET_OUTLOOK_STACK");
      if (outlookMode === "secret") {
        return new Response(JSON.stringify({ reason: "SECRET_UPSTREAM_DETAIL_xyz" }), { status: 503 });
      }
      return new Response(
        JSON.stringify({
          current: { temperature_2m: 31, apparent_temperature: 33, weather_code: 1, wind_speed_10m: 12, relative_humidity_2m: 40 },
          hourly: { time: ["2099-06-01T12:00"], temperature_2m: [31], weather_code: [1], precipitation_probability: [10] },
          daily: {
            time: ["2099-06-01"],
            weather_code: [1],
            temperature_2m_max: [34],
            temperature_2m_min: [26],
            precipitation_probability_max: [15],
          },
        }),
        { status: 200 },
      );
    }
    if (weatherMode === "down") throw new Error("offline");
    const severe = weatherMode === "severe";
    // 12.6 mm in 15 min is 50.4 mm/h, and 75 km/h is the severe wind edge. Both stay severe under the new bands.
    return new Response(JSON.stringify({ current: { precipitation: severe ? 12.6 : 0, wind_speed_10m: severe ? 75 : 5 } }), { status: 200 });
  }
  return realFetch(input, init);
}) as typeof fetch;

describe("SAHM API (integration)", { skip: !reachable && "test database not reachable" }, () => {
  let server: Server;
  let base: string;
  let pool: pg.Pool;
  let token = "";

  const api = async (method: string, path: string, body?: unknown, auth = false) => {
    const res = await realFetch(base + path, {
      method,
      headers: { "content-type": "application/json", ...(auth ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };

  const P = { lat: 23.6, lon: 58.5 };
  const metersNorth = (m: number) => P.lat + m / 110_574;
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
  const list = async () => (await api("GET", "/api/reports", undefined, true)).body as Array<Record<string, any>>;
  /** Distance points the server must add for a point + hazard (uses the real 315-entry list). */
  const distancePoints = async (lat: number, lon: number, hazard: "flood" | "medical" | "other") => {
    const { lookupRelevantFacility } = await import("../src/lib/facilities");
    const { facilityPoints } = await import("../src/lib/scoring");
    const hit = lookupRelevantFacility(lat, lon, hazard);
    assert.ok(hit.found);
    return facilityPoints(hit.distanceKm);
  };

  before(async () => {
    pool = new pg.Pool({ connectionString: TEST_URL });
    const dir = join(import.meta.dirname, "..", "..", "..", "packages", "db", "migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await pool.query(readFileSync(join(dir, f), "utf8"));
    const { default: app } = await import("../src/app");
    const { hashPassword } = await import("../src/lib/auth");
    await pool.query("TRUNCATE sahm_reports, sahm_audit_events, sahm_responders");
    await pool.query("INSERT INTO sahm_responders (id,email,name,password_hash,role,created_at) VALUES ($1,$2,$3,$4,'admin',now())", [
      randomUUID(), "ops@sahm.test", "Ops Officer", await hashPassword("correct-horse-battery"),
    ]);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const login = await api("POST", "/api/auth/login", { email: "ops@sahm.test", password: "correct-horse-battery" });
    token = login.body.token;
  });

  beforeEach(async () => {
    await pool.query("TRUNCATE sahm_reports, sahm_audit_events");
    weatherMode = "ok";
    outlookMode = "ok";
    osrmDown = false;
    (await import("../src/lib/weather")).clearWeatherCache();
    (await import("../src/lib/weather-outlook")).clearOutlookCache();
    (await import("../src/lib/rain-maps")).clearRainMapsCache();
    const limits = await import("../src/lib/limits");
    await limits.resetWeatherOutlookLimiter();
    await limits.resetProxyLimiters();
    await limits.resetReportIntakeLimiter();
  });

  after(async () => {
    server?.close();
    await pool?.end();
    await probe.end().catch(() => {});
    const { pool: appPool } = await import("@sahm/db");
    await appPool.end();
  });

  it("auth: responder endpoints need a valid token; wrong password is rejected", async () => {
    assert.equal((await api("GET", "/api/reports")).status, 401);
    assert.equal((await api("GET", "/api/dashboard/summary")).status, 401); // includes response-time fields
    assert.equal((await api("GET", "/api/audit-log")).status, 401);
    assert.equal((await api("PATCH", `/api/reports/${randomUUID()}/priority`, { priority: "low", reason: "test" })).status, 401);
    assert.equal((await api("POST", "/api/auth/login", { email: "ops@sahm.test", password: "wrong-password-1" })).status, 401);
    assert.equal((await api("GET", "/api/reports", undefined, true)).status, 200);
    const stored = (await pool.query("SELECT password_hash FROM sahm_responders")).rows[0].password_hash as string;
    assert.match(stored, /^scrypt\$/);
    assert.ok(!stored.includes("correct-horse"));
  });

  it("intake is public, idempotent, and the ack does not leak location data", async () => {
    const r = report();
    const first = await api("POST", "/api/reports", r);
    assert.equal(first.status, 201);
    assert.deepEqual(Object.keys(first.body).sort(), ["duplicate", "id", "localId", "receivedAt", "status"]);
    const again = await api("POST", "/api/reports", r);
    assert.equal(again.status, 200);
    assert.equal(again.body.duplicate, true);
    assert.equal((await list()).length, 1);
  });

  it("concurrent retries of the same id create exactly one report", async () => {
    const r = report();
    const results = await Promise.all(Array.from({ length: 8 }, () => api("POST", "/api/reports", r)));
    assert.ok(results.every((x) => x.status === 200 || x.status === 201));
    assert.equal(results.filter((x) => x.status === 201).length, 1);
    assert.equal((await list()).length, 1);
  });

  it("no GPS + unknown battery is accepted and stored as null (never 0 / a default city)", async () => {
    const res = await api("POST", "/api/reports", report({ latitude: null, longitude: null, battery: null, locationAccuracyM: null }));
    assert.equal(res.status, 201);
    const [row] = await list();
    assert.equal(row.latitude, null);
    assert.equal(row.battery, null);
    assert.equal(row.breakdown.battery, 0);
    assert.equal(row.nearestFacility, null);
    assert.equal(row.clusterSize, 1);
  });

  it("rejects invalid input with 400 and never 500 on malformed JSON", async () => {
    assert.equal((await api("POST", "/api/reports", report({ description: "x".repeat(241) }))).status, 400);
    assert.equal((await api("POST", "/api/reports", report({ hazardType: "alien" }))).status, 400);
    assert.equal((await api("POST", "/api/reports", "{not json")).status, 400);
    assert.equal((await api("POST", "/api/reports", report({ description: "<script>alert(1)</script>" }))).status, 201);
    const [row] = await list();
    assert.equal(row.description, "<script>alert(1)</script>"); // stored verbatim; the dashboard escapes on render
  });

  it("delay is measured; a phone clock in the future is clamped", async () => {
    await api("POST", "/api/reports", report({ createdAt: new Date(Date.now() - 20 * 60_000).toISOString(), queued: true }));
    await api("POST", "/api/reports", report({ hazardType: "fire", createdAt: new Date(Date.now() + 3 * 3600_000).toISOString() }));
    const rows = await list();
    const delayed = rows.find((x) => x.hazardType === "flood")!;
    const future = rows.find((x) => x.hazardType === "fire")!;
    assert.ok(delayed.delaySeconds >= 19 * 60 && delayed.queued === true);
    assert.equal(future.delaySeconds, 0);
  });

  it("clusters: 500 m / 30 min / same hazard; earlier members are re-scored when the cluster grows", async () => {
    const a = await api("POST", "/api/reports", report());
    const soloScore = (await list())[0].score;

    await api("POST", "/api/reports", report({ latitude: metersNorth(200) })); // 200 m → joins
    let rows = await list();
    assert.deepEqual(rows.map((x) => x.clusterSize), [2, 2]);
    const aNow = rows.find((x) => x.id === a.body.id)!;
    assert.equal(aNow.score, soloScore + 5, "first report must gain the cluster component");

    await api("POST", "/api/reports", report({ latitude: metersNorth(2000) })); // 2 km → separate
    await api("POST", "/api/reports", report({ hazardType: "fire" })); // other hazard → separate
    await api("POST", "/api/reports", report({ createdAt: new Date(Date.now() - 45 * 60_000).toISOString() })); // 45 min earlier → separate
    rows = await list();
    assert.equal(rows.filter((x) => x.hazardType === "flood" && x.clusterSize === 2).length, 2);
    assert.equal(rows.filter((x) => x.clusterSize === 1).length, 3);

    // A (0 m) – B (200 m) – D (550 m from A but 350 m from B): joins through B (single linkage)
    await api("POST", "/api/reports", report({ latitude: metersNorth(550) }));
    rows = await list();
    assert.equal(rows.filter((x) => x.clusterSize === 3).length, 3);
    const summary = (await api("GET", "/api/dashboard/summary", undefined, true)).body;
    assert.equal(summary.clusters, 1);
    assert.equal(summary.total, 6);
  });

  it("parallel reports at one spot all end up in one cluster (no lost updates)", async () => {
    await Promise.all(Array.from({ length: 10 }, (_, i) => api("POST", "/api/reports", report({ latitude: metersNorth(i * 10) }))));
    const rows = await list();
    assert.equal(rows.length, 10);
    assert.ok(rows.every((x) => x.clusterSize === 10), `sizes: ${rows.map((x) => x.clusterSize)}`);
    assert.equal(new Set(rows.map((x) => x.clusterId)).size, 1);
  });

  it("summary response-time medians: empty → null; three first-actions → median seconds", async () => {
    let summary = (await api("GET", "/api/dashboard/summary", undefined, true)).body;
    assert.equal(summary.timeToFirstAction.sampleSize, 0);
    assert.equal(summary.timeToFirstAction.medianSeconds, null);
    assert.equal(summary.timeToResolve.sampleSize, 0);
    assert.equal(summary.timeToResolve.medianSeconds, null);

    for (const delaySec of [60, 120, 180]) {
      const id = randomUUID();
      const received = new Date(Date.now() - (delaySec + 30) * 1000);
      const actioned = new Date(received.getTime() + delaySec * 1000);
      await pool.query(
        `INSERT INTO sahm_reports (
           id, local_id, hazard_type, latitude, longitude, created_at, received_at,
           status, priority, system_priority, score, breakdown, explanation,
           cluster_id, weather, weather_escalation
         ) VALUES ($1,$2,'flood',23.6,58.5,$3,$3,'acknowledged','low','low',30,'{}'::jsonb,'',$4,'',0)`,
        [id, randomUUID(), received, randomUUID()],
      );
      await pool.query(
        `INSERT INTO sahm_audit_events (id, action, report_id, actor, detail, metadata, batch_id, created_at)
         VALUES ($1,'status_change',$2,'ops@sahm.test','Status new → acknowledged',$3::jsonb,NULL,$4)`,
        [randomUUID(), id, JSON.stringify({ from: "new", to: "acknowledged" }), actioned],
      );
    }
    summary = (await api("GET", "/api/dashboard/summary", undefined, true)).body;
    assert.equal(summary.timeToFirstAction.sampleSize, 3);
    assert.equal(summary.timeToFirstAction.medianSeconds, 120);
  });

  it("overview counts strong and severe weather, and leaves an unavailable reading out", async () => {
    const { WEATHER_NORMAL_POINTS, WEATHER_STRONG_POINTS, WEATHER_SEVERE_POINTS, WEATHER_UNAVAILABLE_ESCALATION } = await import("../src/config");
    assert.equal(WEATHER_STRONG_POINTS, 8);
    assert.equal(WEATHER_SEVERE_POINTS, 15);
    assert.equal(WEATHER_UNAVAILABLE_ESCALATION, 3);
    assert.ok(WEATHER_UNAVAILABLE_ESCALATION < WEATHER_STRONG_POINTS);
    const rows: Array<[number, string]> = [
      [WEATHER_NORMAL_POINTS, "new"],
      [WEATHER_UNAVAILABLE_ESCALATION, "new"],
      [WEATHER_STRONG_POINTS, "new"],
      [WEATHER_SEVERE_POINTS, "new"],
      [WEATHER_SEVERE_POINTS, "resolved"],
    ];
    for (const [points, status] of rows) {
      await pool.query(
        `INSERT INTO sahm_reports (
           id, local_id, hazard_type, latitude, longitude, created_at, received_at,
           status, priority, system_priority, score, breakdown, explanation,
           cluster_id, weather, weather_escalation
         ) VALUES ($1,$2,'flood',23.6,58.5,now(),now(),$3,'low','low',30,'{}'::jsonb,'', $4, '', $5)`,
        [randomUUID(), randomUUID(), status, randomUUID(), points],
      );
    }
    const summary = (await api("GET", "/api/dashboard/summary", undefined, true)).body;
    assert.equal(summary.weatherEscalated, 2);
    assert.equal(summary.open, 4);
  });

  it("weather: severe → +15 for flood and medical; feed down → +3; report still accepted", async () => {
    weatherMode = "severe";
    await api("POST", "/api/reports", report({ latitude: 23.1 }));
    weatherMode = "down";
    await api("POST", "/api/reports", report({ latitude: 22.5, hazardType: "storm" }));
    weatherMode = "severe";
    (await import("../src/lib/weather")).clearWeatherCache();
    await api("POST", "/api/reports", report({ latitude: 21.5, hazardType: "medical" }));
    const rows = await list();
    const flood = rows.find((x) => x.hazardType === "flood")!;
    const storm = rows.find((x) => x.hazardType === "storm")!;
    const medical = rows.find((x) => x.hazardType === "medical")!;
    assert.equal(flood.weatherEscalation, 15);
    assert.equal(storm.weatherEscalation, 3);
    assert.equal(medical.weatherEscalation, 15);
    assert.match(flood.explanation, /Weather: severe: 12\.6 mm rain \(last 15 min, about 50\.4 mm\/h\), wind 75 km\/h: \+15/);
    assert.match(flood.explanation, /Weather may delay responders/);
    assert.match(storm.explanation, /Weather: data unavailable \(precaution\): \+3/);
    assert.match(storm.explanation, /Weather may delay responders/);
    assert.match(medical.explanation, /Weather: severe: 12\.6 mm rain \(last 15 min, about 50\.4 mm\/h\), wind 75 km\/h: \+15/);
    assert.match(medical.explanation, /Weather may delay responders/);
    assert.ok(rows.every((x) => !String(x.explanation).includes("Weather not a factor")));
    assert.ok(rows.every((x) => !String(x.weather).includes("Weather not a factor")));
  });

  it("a fire cluster member keeps severe-weather points, and a legacy 'not a factor' member is brought onto the rule", async () => {
    weatherMode = "severe";
    const { createReport } = await import("../src/lib/reports");
    const { CreateReportBody } = await import("@sahm/api-zod");
    const make = (over: Record<string, unknown> = {}) => CreateReportBody.parse(report({ hazardType: "fire", battery: 80, ...over }));
    const first = await createReport(make());
    const before = (await list()).find((x) => x.id === first.report.id)!;
    assert.equal(before.weatherEscalation, 15);
    const second = await createReport(make({ latitude: metersNorth(80) }));
    const kept = (await list()).find((x) => x.id === first.report.id)!;
    assert.equal(kept.clusterId, second.report.clusterId);
    assert.equal(kept.clusterSize, 2);
    assert.equal(kept.weatherEscalation, 15);
    assert.equal(kept.score, before.score + 5);
    assert.match(kept.explanation, /Weather: severe: 12\.6 mm rain \(last 15 min, about 50\.4 mm\/h\), wind 75 km\/h: \+15/);
    assert.match(kept.explanation, /Weather may delay responders/);
    assert.match(kept.explanation, /cluster of 2 \+5/);
    const b = kept.breakdown;
    assert.equal(kept.score, Math.min(100, b.hazard + b.weather + b.battery + b.cluster + b.text + (b.injury ?? 0) + b.facility));

    await pool.query("TRUNCATE sahm_reports, sahm_audit_events");
    (await import("../src/lib/weather")).clearWeatherCache();
    const legacy = await createReport(make({ latitude: 22.2 }));
    await pool.query(
      `UPDATE sahm_reports
         SET weather = $1,
             weather_escalation = 0,
             score = score - 15,
             breakdown = jsonb_set(jsonb_set(breakdown, '{weather}', '0'), '{meta,weatherLabel}', to_jsonb($1::text))
       WHERE id = $2`,
      ["Weather not a factor for this hazard", legacy.report.id],
    );
    await createReport(make({ latitude: 22.2 + 40 / 110_574 }));
    const upgraded = (await list()).find((x) => x.id === legacy.report.id)!;
    const joined = (await list()).find((x) => x.id !== legacy.report.id)!;
    assert.equal(upgraded.clusterSize, 2);
    assert.equal(upgraded.weatherEscalation, 15);
    assert.equal(upgraded.weather, joined.weather);
    assert.match(upgraded.explanation, /Weather: severe: 12\.6 mm rain \(last 15 min, about 50\.4 mm\/h\), wind 75 km\/h: \+15/);
    assert.match(upgraded.explanation, /Weather may delay responders/);
    assert.match(upgraded.explanation, /cluster of 2 \+5/);
    assert.doesNotMatch(upgraded.explanation, /Weather not a factor/);
    assert.equal(joined.weatherEscalation, 15);
  });

  it("every hazard type stores the same weather reading and explanation", async () => {
    const { weatherExplanation } = await import("../src/lib/weatherWording");
    const hazards = ["flood", "storm", "landslide", "fire", "medical", "other"] as const;
    const scenarios = [
      {
        mode: "ok" as const,
        label: "Weather: normal: 0.0 mm rain (last 15 min, about 0 mm/h), wind 5 km/h",
        line: "Weather: normal: 0.0 mm rain (last 15 min, about 0 mm/h), wind 5 km/h: +0",
        ar: "الطقس: عادي: 0.0 ملم مطر (آخر 15 دقيقة، نحو 0 ملم/س)، رياح 5 كم/س: +0",
        points: 0,
        note: null as string | null,
      },
      {
        mode: "severe" as const,
        label: "Weather: severe: 12.6 mm rain (last 15 min, about 50.4 mm/h), wind 75 km/h",
        line: "Weather: severe: 12.6 mm rain (last 15 min, about 50.4 mm/h), wind 75 km/h: +15",
        ar: "الطقس: شديد: 12.6 ملم مطر (آخر 15 دقيقة، نحو 50.4 ملم/س)، رياح 75 كم/س: +15",
        points: 15,
        note: "Weather may delay responders",
      },
      {
        mode: "down" as const,
        label: "Weather: data unavailable (precaution)",
        line: "Weather: data unavailable (precaution): +3",
        ar: "الطقس: البيانات غير متاحة (احتياط): +3",
        points: 3,
        note: "Weather may delay responders",
      },
    ];
    const { createReport } = await import("../src/lib/reports");
    const { CreateReportBody } = await import("@sahm/api-zod");
    for (const scenario of scenarios) {
      await pool.query("TRUNCATE sahm_reports, sahm_audit_events");
      weatherMode = scenario.mode;
      (await import("../src/lib/weather")).clearWeatherCache();
      for (const hazardType of hazards) {
        const created = await createReport(CreateReportBody.parse(report({
          hazardType,
          latitude: 18.4,
          longitude: 55.2,
          battery: 80,
          description: null,
        })));
        assert.equal(created.duplicate, false, `${hazardType} ${scenario.mode}`);
      }
      const rows = await list();
      assert.equal(rows.length, hazards.length, scenario.mode);
      assert.equal(new Set(rows.map((row) => row.weather)).size, 1, scenario.mode);
      for (const hazardType of hazards) {
        const row = rows.find((x) => x.hazardType === hazardType)!;
        assert.equal(row.weather, scenario.label, `${hazardType} ${scenario.mode}`);
        assert.equal(row.weatherEscalation, scenario.points, `${hazardType} ${scenario.mode}`);
        assert.equal(row.breakdown.weather, scenario.points, `${hazardType} ${scenario.mode}`);
        assert.equal(row.breakdown.meta.weatherLabel, scenario.label, `${hazardType} ${scenario.mode}`);
        assert.ok(String(row.explanation).includes(scenario.line), row.explanation);
        assert.equal(String(row.explanation).includes("Weather not a factor"), false, row.explanation);
        assert.equal(String(row.explanation).includes("no weather escalation"), false, row.explanation);
        if (scenario.note) assert.ok(String(row.explanation).includes(scenario.note), row.explanation);
        else assert.equal(String(row.explanation).includes("may delay"), false, row.explanation);
        const shown = weatherExplanation(row.weather, row.weatherEscalation, "en");
        const shownAr = weatherExplanation(row.weather, row.weatherEscalation, "ar");
        assert.equal(shown.line, scenario.line, hazardType);
        assert.equal(shown.note, scenario.note, hazardType);
        assert.equal(shownAr.line, scenario.ar, hazardType);
        assert.equal(shownAr.note, scenario.note ? "الطقس قد يؤخر المستجيبين" : null, hazardType);
      }
    }
  });

  it("re-scoring an older fire cluster member keeps a real reading and fills a skipped one", async () => {
    const { createReport } = await import("../src/lib/reports");
    const { CreateReportBody } = await import("@sahm/api-zod");
    const make = (over: Record<string, unknown> = {}) => CreateReportBody.parse(report({ hazardType: "fire", battery: 80, ...over }));

    weatherMode = "ok";
    const first = await createReport(make({ latitude: 17.1 }));
    const before = (await list()).find((x) => x.id === first.report.id)!;
    assert.equal(before.weatherEscalation, 0);
    assert.equal(before.weather, "Weather: normal: 0.0 mm rain (last 15 min, about 0 mm/h), wind 5 km/h");
    const scoreBefore = before.score;
    weatherMode = "severe";
    (await import("../src/lib/weather")).clearWeatherCache();
    await createReport(make({ latitude: 17.1 + 40 / 110_574 }));
    const kept = (await list()).find((x) => x.id === first.report.id)!;
    assert.equal(kept.clusterSize, 2);
    assert.equal(kept.weather, before.weather);
    assert.equal(kept.weatherEscalation, 0);
    assert.equal(kept.breakdown.weather, 0);
    assert.equal(kept.score, scoreBefore + 5);
    assert.match(kept.explanation, /Weather: normal: 0\.0 mm rain \(last 15 min, about 0 mm\/h\), wind 5 km\/h: \+0/);
    assert.doesNotMatch(kept.explanation, /may delay/);

    await pool.query("TRUNCATE sahm_reports, sahm_audit_events");
    weatherMode = "ok";
    (await import("../src/lib/weather")).clearWeatherCache();
    const legacy = await createReport(make({ latitude: 17.4 }));
    const legacyBefore = (await list()).find((x) => x.id === legacy.report.id)!;
    await pool.query(
      `UPDATE sahm_reports
         SET weather = $1,
             weather_escalation = 0,
             breakdown = jsonb_set(jsonb_set(breakdown, '{weather}', '0'), '{meta,weatherLabel}', to_jsonb($1::text))
       WHERE id = $2`,
      ["Weather not a factor for this hazard", legacy.report.id],
    );
    weatherMode = "down";
    (await import("../src/lib/weather")).clearWeatherCache();
    await createReport(make({ latitude: 17.4 + 40 / 110_574 }));
    const upgraded = (await list()).find((x) => x.id === legacy.report.id)!;
    assert.equal(upgraded.clusterSize, 2);
    assert.equal(upgraded.weather, "Weather: data unavailable (precaution)");
    assert.equal(upgraded.weatherEscalation, 3);
    assert.equal(upgraded.breakdown.weather, 3);
    assert.equal(upgraded.score, legacyBefore.score + 3 + 5);
    assert.match(upgraded.explanation, /Weather: data unavailable \(precaution\): \+3/);
    assert.match(upgraded.explanation, /Weather may delay responders/);
    assert.match(upgraded.explanation, /cluster of 2 \+5/);
    assert.doesNotMatch(upgraded.explanation, /Weather not a factor/);
  });

  it("reading an old report with no weather reading does not fetch or write, and shows not recorded", async () => {
    const { weatherExplanation } = await import("../src/lib/weatherWording");
    const { createReport } = await import("../src/lib/reports");
    const { CreateReportBody } = await import("@sahm/api-zod");
    weatherMode = "severe";
    const created = await createReport(CreateReportBody.parse(report({ hazardType: "fire", latitude: 17.8, longitude: 55.4, battery: 80 })));
    const id = created.report.id;
    const scoreBefore = (await list()).find((x) => x.id === id)!.score;
    await pool.query(
      `UPDATE sahm_reports
         SET weather = $1,
             weather_escalation = 0,
             score = $2,
             breakdown = jsonb_set(jsonb_set(breakdown, '{weather}', '0'), '{meta,weatherLabel}', to_jsonb($1::text))
       WHERE id = $3`,
      ["Weather not a factor for this hazard", scoreBefore, id],
    );
    const stored = (await pool.query("SELECT weather, weather_escalation, score, priority, explanation, breakdown FROM sahm_reports WHERE id = $1", [id])).rows[0];
    const fetchesBefore = weatherFetches;
    const listed = (await list()).find((x) => x.id === id)!;
    const detail = await api("GET", `/api/reports/${id}`, undefined, true);
    assert.equal(detail.status, 200);
    assert.equal(weatherFetches, fetchesBefore);
    const after = (await pool.query("SELECT weather, weather_escalation, score, priority, explanation, breakdown FROM sahm_reports WHERE id = $1", [id])).rows[0];
    assert.deepEqual(after, stored);
    assert.equal(listed.weather, "Weather not a factor for this hazard");
    assert.equal(listed.weatherEscalation, 0);
    assert.equal(listed.score, scoreBefore);
    assert.equal(detail.body.weather, listed.weather);
    assert.equal(detail.body.score, scoreBefore);
    assert.equal(detail.body.explanation, stored.explanation);
    for (const lang of ["en", "ar"] as const) {
      const shown = weatherExplanation(listed.weather, listed.weatherEscalation, lang);
      assert.equal(shown.note, null);
      assert.equal(shown.line.includes("normal"), false);
      assert.equal(shown.line.includes("عادي"), false);
    }
    assert.equal(weatherExplanation(listed.weather, listed.weatherEscalation, "en").line, "Weather: not recorded for this report: +0");
    assert.equal(weatherExplanation(listed.weather, listed.weatherEscalation, "ar").line, "الطقس: غير مسجّل لهذا البلاغ: +0");
    assert.equal(weatherExplanation("", 0, "en").line, "Weather: not recorded for this report: +0");
  });

  it("Arabic text raises the score; SOS-only never depends on text", async () => {
    await api("POST", "/api/reports", report({ description: "ماء يغمر الطريق والعائلة محاصرون", latitude: 23.1 }));
    await api("POST", "/api/reports", report({ description: null, latitude: 22.1 }));
    const rows = await list();
    const withText = rows.find((x) => x.latitude === 23.1)!;
    const sos = rows.find((x) => x.latitude === 22.1)!;
    assert.deepEqual(withText.arabicSignals.sort(), ["flooding", "trapped"]);
    assert.equal(withText.score - sos.score, 10);
  });

  it("medical + injury text is critical (85); negation ON drops a denied injury", async () => {
    await api("POST", "/api/reports", report({ hazardType: "medical", description: "إصابة نزيف", latitude: 23.2 }));
    await api("POST", "/api/reports", report({ hazardType: "medical", description: "الحمدلله ما فيه إصابات", latitude: 22.2 }));
    await api("POST", "/api/reports", report({ hazardType: "medical", description: null, latitude: 21.2 }));
    const rows = await list();
    const injured = rows.find((x) => x.latitude === 23.2)!;
    const denied = rows.find((x) => x.latitude === 22.2)!;
    const silent = rows.find((x) => x.latitude === 21.2)!;
    // Distance to the nearest hospital now adds 0 / 5 / 10 / 15 points on top of medical 55 (+30 injury).
    const dInjured = await distancePoints(23.2, P.lon, "medical");
    const dDenied = await distancePoints(22.2, P.lon, "medical");
    const dSilent = await distancePoints(21.2, P.lon, "medical");
    assert.equal(injured.score, Math.min(100, 85 + dInjured));
    assert.equal(injured.priority, "critical");
    assert.ok(injured.arabicSignals.includes("injury"));
    assert.match(injured.explanation, /injury text signal \+30/);
    assert.equal(injured.breakdown.facility, dInjured);
    assert.equal(silent.score, 55 + dSilent);
    assert.equal(silent.breakdown.facility, dSilent);
    assert.deepEqual(denied.arabicSignals, []);
    assert.equal(denied.score, 55 + dDenied);
    assert.equal(denied.breakdown.injury ?? 0, 0);
  });

  it("override: needs a reason, keeps the system suggestion, is audited with actor, and survives cluster growth", async () => {
    const created = await api("POST", "/api/reports", report({ hazardType: "other" })); // low-ish
    const id = created.body.id as string;
    assert.equal((await api("PATCH", `/api/reports/${id}/priority`, { priority: "critical", reason: "" }, true)).status, 400);

    const ok = await api("PATCH", `/api/reports/${id}/priority`, { priority: "critical", reason: "Field team confirms people on roof" }, true);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.priority, "critical");
    assert.equal(ok.body.overridden, true);
    assert.equal(ok.body.overriddenBy, "ops@sahm.test");
    const system = ok.body.systemPriority;
    assert.notEqual(system, "critical");

    // more reports arrive → the manual decision must stay, the score keeps moving
    await api("POST", "/api/reports", report({ hazardType: "other", latitude: metersNorth(50) }));
    const after = (await list()).find((x) => x.id === id)!;
    assert.equal(after.priority, "critical");
    assert.equal(after.score > ok.body.score, true);

    // the API ordering follows the effective priority, so the override floats to the top
    assert.equal((await list())[0].id, id);

    const audit = (await api("GET", "/api/audit-log", undefined, true)).body as Array<Record<string, any>>;
    const ev = audit.find((e) => e.action === "priority_override")!;
    assert.equal(ev.actor, "ops@sahm.test");
    assert.equal(ev.metadata.from, system);
    assert.equal(ev.metadata.to, "critical");
    assert.ok(audit.some((e) => e.action === "report_created"));
  });

  it("status workflow is audited and visible to the phone through the public status lookup", async () => {
    const r = report();
    const created = await api("POST", "/api/reports", r);
    assert.equal((await api("PATCH", `/api/reports/${created.body.id}/status`, { status: "acknowledged" }, true)).status, 200);
    assert.equal((await api("PATCH", `/api/reports/${created.body.id}/status`, { status: "nonsense" }, true)).status, 400);
    const lookup = await api("GET", `/api/reports/status?ids=${r.localId},${randomUUID()}`);
    assert.equal(lookup.status, 200);
    assert.deepEqual(lookup.body.map((x: any) => [x.localId, x.status]), [[r.localId, "acknowledged"]]);
    const audit = (await api("GET", "/api/audit-log", undefined, true)).body as Array<Record<string, any>>;
    assert.ok(audit.some((e) => e.action === "status_change" && e.actor === "ops@sahm.test"));
    // resolved reports stop counting as open
    await api("PATCH", `/api/reports/${created.body.id}/status`, { status: "resolved" }, true);
    assert.equal((await api("GET", "/api/dashboard/summary", undefined, true)).body.open, 0);
  });

  it("status change with an optional reason stores it on the audit row; without reason still works", async () => {
    const withReason = await api("POST", "/api/reports", report());
    const noted = await api(
      "PATCH",
      `/api/reports/${withReason.body.id}/status`,
      { status: "acknowledged", reason: "  confirmed on radio  " },
      true,
    );
    assert.equal(noted.status, 200);
    const audit = (await api("GET", "/api/audit-log", undefined, true)).body as Array<Record<string, any>>;
    const row = audit.find((e) => e.action === "status_change" && e.reportId === withReason.body.id)!;
    assert.equal(row.metadata.reason, "confirmed on radio");
    assert.match(row.detail, /confirmed on radio/);

    const plain = await api("POST", "/api/reports", report());
    assert.equal((await api("PATCH", `/api/reports/${plain.body.id}/status`, { status: "dispatched" }, true)).status, 200);
    const plainAudit = ((await api("GET", "/api/audit-log", undefined, true)).body as Array<Record<string, any>>)
      .find((e) => e.action === "status_change" && e.reportId === plain.body.id)!;
    assert.equal(plainAudit.metadata.reason, undefined);
    assert.equal(plainAudit.detail, "Status new → dispatched");
  });

  it("report detail lists cluster members with distances", async () => {
    const a = await api("POST", "/api/reports", report());
    await api("POST", "/api/reports", report({ latitude: metersNorth(300) }));
    const d = (await api("GET", `/api/reports/${a.body.id}`, undefined, true)).body;
    assert.equal(d.clusterMembers.length, 1);
    assert.ok(Math.abs(d.clusterMembers[0].distanceM - 300) < 5);
  });

  it("clusters 540 m apart when both accuracies are 100 m (tolerance made the match)", async () => {
    const first = await api("POST", "/api/reports", report({ locationAccuracyM: 100 }));
    const second = await api("POST", "/api/reports", report({ latitude: metersNorth(540), locationAccuracyM: 100 }));
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    const rows = await list();
    assert.equal(rows.length, 2);
    assert.equal(rows[0].clusterId, rows[1].clusterId);
    assert.deepEqual(rows.map((x) => x.clusterSize), [2, 2]);
    const joined = rows.find((x) => x.id === second.body.id)!;
    assert.match(joined.explanation, /Grouped using location tolerance \(±200 m\) because accuracy was low/);
    assert.equal(joined.breakdown.meta.clusterReason, "Grouped using location tolerance (±200 m) because accuracy was low");
    assert.equal(joined.breakdown.meta.locationReason, undefined);
  });

  it("does not cluster 540 m apart when both accuracies are 10 m", async () => {
    await api("POST", "/api/reports", report({ locationAccuracyM: 10 }));
    await api("POST", "/api/reports", report({ latitude: metersNorth(540), locationAccuracyM: 10 }));
    const rows = await list();
    assert.equal(rows.length, 2);
    assert.notEqual(rows[0].clusterId, rows[1].clusterId);
    assert.deepEqual(rows.map((x) => x.clusterSize), [1, 1]);
    assert.ok(rows.every((x) => !String(x.explanation).includes("Grouped using location tolerance")));
  });

  // These two call createReport directly: the suite already sits at the 60/min public-intake limit.
  it("nearest-facility distance is a scored, explained factor and stays in sync after re-scoring", async () => {
    const { createReport } = await import("../src/lib/reports");
    const { lookupRelevantFacility } = await import("../src/lib/facilities");
    const { facilityPoints } = await import("../src/lib/scoring");
    const { CreateReportBody } = await import("@sahm/api-zod");
    const remote = { latitude: 19.0, longitude: 56.0 };
    const expectedFor = (hazard: "flood" | "medical") => {
      const hit = lookupRelevantFacility(remote.latitude, remote.longitude, hazard);
      assert.ok(hit.found);
      return { km: hit.distanceKm, points: facilityPoints(hit.distanceKm), kind: hit.facility.kind, name: hit.facility.name };
    };
    const flood = expectedFor("flood");
    const medical = expectedFor("medical");
    assert.equal(medical.kind, "hospital");
    assert.notEqual(flood.kind, "hospital");
    assert.ok(flood.points > 0 && medical.points > 0, "remote point must be far enough to show the factor");

    const make = (hazardType: "flood" | "medical") => CreateReportBody.parse(report({ ...remote, hazardType, battery: 80 }));
    const f = await createReport(make("flood"));
    const m = await createReport(make("medical"));
    const rows = await list();
    const fr = rows.find((x) => x.id === f.report.id)!;
    const mr = rows.find((x) => x.id === m.report.id)!;
    assert.equal(fr.breakdown.facility, flood.points);
    assert.equal(mr.breakdown.facility, medical.points);
    assert.equal(fr.nearestFacility, flood.name);
    assert.equal(mr.nearestFacility, medical.name);
    assert.ok(Math.abs(mr.facilityDistanceKm - medical.km) < 0.01);
    assert.match(fr.explanation, new RegExp(`Nearest ${flood.kind.replace("-", " ")} is [\\d.]+ km away: \\+${flood.points}`));
    assert.match(mr.explanation, new RegExp(`Nearest hospital is [\\d.]+ km away: \\+${medical.points}`));

    // A second flood in the same cluster re-scores the first one: its facility line must survive intact.
    await createReport(make("flood"));
    const after = (await list()).find((x) => x.id === f.report.id)!;
    assert.equal(after.clusterSize, 2);
    assert.equal(after.breakdown.facility, flood.points);
    assert.match(after.explanation, new RegExp(`Nearest ${flood.kind.replace("-", " ")} is [\\d.]+ km away: \\+${flood.points}`));
    assert.match(after.explanation, /cluster of 2 \+5/);
    const b = after.breakdown;
    assert.equal(after.score, Math.min(100, b.hazard + b.weather + b.battery + b.cluster + b.text + (b.injury ?? 0) + b.facility));
  });

  it("safety net: a report without a location scores 0 distance points and says why", async () => {
    const { createReport } = await import("../src/lib/reports");
    const { CreateReportBody } = await import("@sahm/api-zod");
    await createReport(CreateReportBody.parse(report({ latitude: null, longitude: null, locationAccuracyM: null })));
    const [row] = await list();
    assert.equal(row.breakdown.facility, 0);
    assert.equal(row.nearestFacility, null);
    assert.equal(row.facilityDistanceKm, null);
    assert.match(row.explanation, /Nearest facility distance unavailable \(no location\): \+0/);
  });

  it("null accuracy never widens the match radius", async () => {
    await api("POST", "/api/reports", report({ locationAccuracyM: null }));
    await api("POST", "/api/reports", report({ latitude: metersNorth(540), locationAccuracyM: null }));
    let rows = await list();
    assert.notEqual(rows[0].clusterId, rows[1].clusterId);
    assert.ok(rows.every((x) => x.clusterSize === 1));

    await pool.query("TRUNCATE sahm_reports, sahm_audit_events");
    await api("POST", "/api/reports", report({ locationAccuracyM: 10 }));
    await api("POST", "/api/reports", report({ latitude: metersNorth(540), locationAccuracyM: null }));
    rows = await list();
    assert.notEqual(rows[0].clusterId, rows[1].clusterId);
    assert.ok(rows.every((x) => x.clusterSize === 1));
  });

  it("attaches to the nearest cluster when two qualify, and does not merge the other", async () => {
    const a = await api("POST", "/api/reports", report({ locationAccuracyM: 10 }));
    const b = await api("POST", "/api/reports", report({ latitude: metersNorth(800), locationAccuracyM: 10 }));
    const c = await api("POST", "/api/reports", report({ latitude: metersNorth(300), locationAccuracyM: 10 }));
    const rows = await list();
    const aRow = rows.find((x) => x.id === a.body.id)!;
    const bRow = rows.find((x) => x.id === b.body.id)!;
    const cRow = rows.find((x) => x.id === c.body.id)!;
    assert.equal(cRow.clusterId, aRow.clusterId);
    assert.equal(aRow.clusterSize, 2);
    assert.equal(cRow.clusterSize, 2);
    assert.notEqual(bRow.clusterId, aRow.clusterId);
    assert.equal(bRow.clusterSize, 1);
  });

  it("a report with no GPS is still stored", async () => {
    const res = await api("POST", "/api/reports", report({ latitude: null, longitude: null, locationAccuracyM: null }));
    assert.equal(res.status, 201);
    const [row] = await list();
    assert.equal(row.latitude, null);
    assert.equal(row.longitude, null);
    assert.equal(row.locationAccuracyM, null);
    assert.equal(row.clusterSize, 1);
    assert.match(row.explanation, /Approximate location/);
    assert.equal(row.breakdown.meta.locationReason, "Approximate location");
  });

  it("old clients that omit locationSource still work and are stored as gps", async () => {
    const payload = report();
    assert.equal("locationSource" in payload, false);
    const res = await api("POST", "/api/reports", payload);
    assert.equal(res.status, 201);
    const [row] = await list();
    assert.equal(row.locationSource, "gps");
  });

  it("manual locationSource is stored and returned with accuracy 100 m unchanged", async () => {
    const res = await api("POST", "/api/reports", report({ locationSource: "manual", locationAccuracyM: 100 }));
    assert.equal(res.status, 201);
    const [row] = await list();
    assert.equal(row.locationSource, "manual");
    assert.equal(row.locationAccuracyM, 100);
  });

  it("a map note is stored in the audit log with its coordinates and listed for the map", async () => {
    assert.equal((await api("POST", "/api/map-notes", { note: "حاجز على الطريق", latitude: 23.5881, longitude: 58.3822 })).status, 401);
    const created = await api("POST", "/api/map-notes", { note: "حاجز على الطريق", latitude: 23.5881, longitude: 58.3822 }, true);
    assert.equal(created.status, 201);
    assert.equal(created.body.note, "حاجز على الطريق");
    assert.equal(created.body.actor, "ops@sahm.test");
    assert.equal(created.body.latitude, 23.5881);
    assert.equal(created.body.longitude, 58.3822);
    const listed = await api("GET", "/api/map-notes", undefined, true);
    assert.equal(listed.status, 200);
    assert.ok(listed.body.some((row: { id: string }) => row.id === created.body.id));
    const audit = (await api("GET", "/api/audit-log", undefined, true)).body as Array<Record<string, any>>;
    const event = audit.find((row) => row.id === created.body.id);
    assert.ok(event);
    assert.equal(event.action, "map_note");
    assert.equal(event.detail, "حاجز على الطريق");
    assert.deepEqual(event.metadata, { latitude: 23.5881, longitude: 58.3822 });
    assert.equal((await api("POST", "/api/map-notes", { note: "   ", latitude: 1, longitude: 2 }, true)).status, 400);
    assert.equal((await api("POST", "/api/map-notes", { note: "هنا", latitude: 91, longitude: 0 }, true)).status, 400);
  });

  it("a map note stores XSS payloads verbatim and returns them as text through list and audit", async () => {
    const nasty = `<img src=x onerror=alert(1)><script>alert(1)</script>`;
    const created = await api("POST", "/api/map-notes", { note: nasty, latitude: 23.5881, longitude: 58.3822 }, true);
    assert.equal(created.status, 201);
    assert.equal(created.body.note, nasty);
    const listed = await api("GET", "/api/map-notes", undefined, true);
    assert.equal(listed.status, 200);
    const fromList = (listed.body as Array<{ id: string; note: string }>).find((row) => row.id === created.body.id);
    assert.ok(fromList);
    assert.equal(fromList.note, nasty);
    const audit = (await api("GET", "/api/audit-log", undefined, true)).body as Array<{ id: string; detail: string; action: string }>;
    const event = audit.find((row) => row.id === created.body.id);
    assert.ok(event);
    assert.equal(event.action, "map_note");
    assert.equal(event.detail, nasty);
  });

  it("a map note rejects 501 characters and a NUL", async () => {
    assert.equal((await api("POST", "/api/map-notes", { note: "a".repeat(501), latitude: 23.5, longitude: 58.4 }, true)).status, 400);
    assert.equal((await api("POST", "/api/map-notes", { note: "road\u0000block", latitude: 23.5, longitude: 58.4 }, true)).status, 400);
    const listed = await api("GET", "/api/map-notes", undefined, true);
    assert.equal(listed.body.length, 0);
  });

  it("an area-measure note stores the polygon and area in the audit log", async () => {
    const polygon: [number, number][] = [
      [23.58, 58.38],
      [23.59, 58.38],
      [23.59, 58.39],
      [23.58, 58.39],
    ];
    const created = await api(
      "POST",
      "/api/map-notes",
      { note: "منطقة غمر مقدّرة", latitude: 23.585, longitude: 58.385, polygon, areaSqM: 12_500 },
      true,
    );
    assert.equal(created.status, 201);
    assert.equal(created.body.note, "منطقة غمر مقدّرة");
    assert.deepEqual(created.body.polygon, polygon);
    assert.equal(created.body.areaSqM, 12_500);
    const listed = await api("GET", "/api/map-notes", undefined, true);
    const listedNote = listed.body.find((row: { id: string }) => row.id === created.body.id);
    assert.ok(listedNote);
    assert.deepEqual(listedNote.polygon, polygon);
    assert.equal(listedNote.areaSqM, 12_500);
    const audit = (await api("GET", "/api/audit-log", undefined, true)).body as Array<Record<string, any>>;
    const event = audit.find((row) => row.id === created.body.id);
    assert.ok(event);
    assert.equal(event.action, "map_note");
    assert.equal(event.metadata.areaSqM, 12_500);
    assert.deepEqual(event.metadata.polygon, polygon);
    assert.equal(
      (await api("POST", "/api/map-notes", { note: "ناقص", latitude: 23.5, longitude: 58.4, polygon }, true)).status,
      400,
    );
    assert.equal(
      (await api("POST", "/api/map-notes", { note: "ناقص", latitude: 23.5, longitude: 58.4, areaSqM: 10 }, true)).status,
      400,
    );
  });

  it("a road route rejects a missing session and points off the map", async () => {
    assert.equal((await api("GET", "/api/road-route?fromLat=23.58&fromLng=58.38&toLat=23.61&toLng=58.54")).status, 401);
    assert.equal((await api("GET", "/api/road-route?fromLat=91&fromLng=0&toLat=0&toLng=0", undefined, true)).status, 400);
  });

  it("audit log date filter rejects a bad range and keeps events inside the days", async () => {
    assert.equal((await api("GET", "/api/audit-log?from=2026-11-14&to=2026-11-13", undefined, true)).status, 400);
    assert.equal((await api("GET", "/api/audit-log?from=13-11-2026", undefined, true)).status, 400);
    const day = new Date().toISOString().slice(0, 10);
    const ranged = await api("GET", `/api/audit-log?from=${day}&to=${day}`, undefined, true);
    assert.equal(ranged.status, 200);
    assert.ok(Array.isArray(ranged.body));
    for (const event of ranged.body as Array<{ createdAt: string }>) {
      assert.ok(event.createdAt.startsWith(day), `event outside filter day: ${event.createdAt}`);
    }
  });

  it("weather outlook rejects a missing session and invalid coordinates", async () => {
    assert.equal((await api("GET", "/api/weather/outlook?lat=23.51&lng=58.73")).status, 401);
    assert.equal((await api("GET", "/api/weather/outlook?lat=91&lng=58", undefined, true)).status, 400);
    assert.equal((await api("GET", "/api/weather/outlook?lat=23.5&lng=200", undefined, true)).status, 400);
  });

  it("weather outlook answers 429 after 30 requests from one responder", async () => {
    const { resetWeatherOutlookLimiter } = await import("../src/lib/limits");
    await resetWeatherOutlookLimiter();
    let last = { status: 0, body: null as unknown };
    for (let i = 0; i < 30; i += 1) {
      last = await api("GET", `/api/weather/outlook?lat=23.51&lng=58.73`, undefined, true);
      assert.equal(last.status, 200, `request ${i + 1} should succeed`);
    }
    const blocked = await api("GET", `/api/weather/outlook?lat=23.52&lng=58.74`, undefined, true);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error, "Too many weather outlook requests. Try again in a minute.");
    assert.ok(!JSON.stringify(blocked.body).includes("SECRET"));
  });

  it("road route answers 429 after 30 requests from one responder", async () => {
    osrmDown = false;
    const { resetProxyLimiters } = await import("../src/lib/limits");
    await resetProxyLimiters();
    const path = "/api/road-route?fromLat=23.58&fromLng=58.38&toLat=23.61&toLng=58.54";
    const first = await api("GET", path, undefined, true);
    assert.equal(first.status, 200, "a normal road-route request still passes");
    for (let i = 1; i < 30; i += 1) {
      const res = await api("GET", path, undefined, true);
      assert.equal(res.status, 200, `request ${i + 1} should succeed`);
    }
    const blocked = await api("GET", path, undefined, true);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error, "Too many road route requests. Try again in a minute.");
  });

  it("wadis answers 429 after 60 requests from one responder", async () => {
    const { resetProxyLimiters } = await import("../src/lib/limits");
    await resetProxyLimiters();
    const path = "/api/wadis?south=23.5&west=58.3&north=23.6&east=58.4";
    const first = await api("GET", path, undefined, true);
    assert.equal(first.status, 200, "a normal wadis request still passes");
    for (let i = 1; i < 60; i += 1) {
      const res = await api("GET", path, undefined, true);
      assert.equal(res.status, 200, `request ${i + 1} should succeed`);
    }
    const blocked = await api("GET", path, undefined, true);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error, "Too many channel map requests. Try again in a minute.");
  });

  it("fuel stations answers 429 after 60 requests from one responder", async () => {
    const { resetProxyLimiters } = await import("../src/lib/limits");
    await resetProxyLimiters();
    const path = "/api/fuel-stations?south=23.5&west=58.3&north=23.6&east=58.4";
    const first = await api("GET", path, undefined, true);
    assert.equal(first.status, 200, "a normal fuel-stations request still passes");
    for (let i = 1; i < 60; i += 1) {
      const res = await api("GET", path, undefined, true);
      assert.equal(res.status, 200, `request ${i + 1} should succeed`);
    }
    const blocked = await api("GET", path, undefined, true);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error, "Too many fuel station map requests. Try again in a minute.");
  });

  it("rain maps answers 429 after 20 requests from one responder", async () => {
    const { resetProxyLimiters } = await import("../src/lib/limits");
    await resetProxyLimiters();
    (await import("../src/lib/rain-maps")).clearRainMapsCache();
    const path = "/api/rain-maps";
    const first = await api("GET", path, undefined, true);
    assert.equal(first.status, 200, "a normal rain-maps request still passes");
    for (let i = 1; i < 20; i += 1) {
      const res = await api("GET", path, undefined, true);
      assert.equal(res.status, 200, `request ${i + 1} should succeed`);
    }
    const blocked = await api("GET", path, undefined, true);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error, "Too many rain radar requests. Try again in a minute.");
  });

  it("weather outlook answers 502 without upstream details when Open-Meteo fails", async () => {
    outlookMode = "secret";
    const res = await api("GET", "/api/weather/outlook?lat=23.51&lng=58.73", undefined, true);
    assert.equal(res.status, 502);
    assert.equal(res.body.error, "Weather outlook is unavailable.");
    assert.ok(!JSON.stringify(res.body).includes("SECRET"));
    assert.ok(!JSON.stringify(res.body).includes("xyz"));

    outlookMode = "down";
    const thrown = await api("GET", "/api/weather/outlook?lat=23.61&lng=58.83", undefined, true);
    assert.equal(thrown.status, 502);
    assert.equal(thrown.body.error, "Weather outlook is unavailable.");
    assert.ok(!JSON.stringify(thrown.body).includes("SECRET_OUTLOOK_STACK"));
  });

  it("fuel stations reject a missing session and a bad or too-large rectangle", async () => {
    assert.equal((await api("GET", "/api/fuel-stations?south=23.5&west=58.3&north=23.6&east=58.4")).status, 401);
    assert.equal((await api("GET", "/api/fuel-stations?south=23.5&west=58.3&north=23.4&east=58.4", undefined, true)).status, 400);
    assert.equal((await api("GET", "/api/fuel-stations?south=23&west=58&north=26&east=61", undefined, true)).status, 400);
  });

  it("a road route answers 502 when the routing service fails", async () => {
    osrmDown = true;
    const res = await api("GET", "/api/road-route?fromLat=23.58&fromLng=58.38&toLat=23.61&toLng=58.54", undefined, true);
    assert.equal(res.status, 502);
    assert.equal(res.body.error, "Road data is unavailable.");
  });
});
