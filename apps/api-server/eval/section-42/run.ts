/**
 * Section 4.2 acceptance evidence runner.
 *
 * Pins DATABASE_URL to sahm_test (never sahm), starts the real Express app,
 * posts through POST /api/reports, and reads cluster_id / priority from the
 * real sahm_reports rows. Weather fetch is stubbed; clustering, scoring,
 * intake, and analyzeArabic are not mocked.
 *
 *   pnpm --filter @sahm/api eval:section-42
 */
import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { CLUSTERING_40, accLabel, fmtGap, type ClusteringCase, type ExpectedLabel } from "./clustering-40-cases";

const DEFAULT_URL = "postgresql://postgres:password@localhost:5432/sahm_test";
const sourceUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? DEFAULT_URL;
const pinned = (() => {
  const u = new URL(sourceUrl);
  u.pathname = "/sahm_test";
  return u.toString();
})();
const dbName = new URL(pinned).pathname.replace(/^\//, "");
if (dbName !== "sahm_test") {
  throw new Error(`refusing to run: database is ${JSON.stringify(dbName)}, expected sahm_test`);
}
if (dbName === "sahm") {
  throw new Error("refusing to run against the sahm database");
}

process.env.DATABASE_URL = pinned;
process.env.TRUST_PROXY = "1";
if (!process.env.JWT_SECRET) process.env.JWT_SECRET = "section-42-eval-secret-0123456789abcdef";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const DOCS_EVAL = join(ROOT, "docs", "eval");
const MIGRATIONS = join(ROOT, "packages", "db", "migrations");
const P = { lat: 23.6, lon: 58.5 };
const EARTH_M = 6371 * 1000;
const PRIORITIES = new Set(["critical", "high", "medium", "low"]);
const FAIL_TEXTS = Array.from({ length: 10 }, (_, i) => `ماء يغمر البيت ${String(i + 1).padStart(2, "0")}`);

type LogBuf = { lines: string[] };
function makeLog(): LogBuf & { log: (...args: unknown[]) => void } {
  const lines: string[] = [];
  return {
    lines,
    log: (...args: unknown[]) => {
      const s = args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ");
      lines.push(s);
      console.log(s);
    },
  };
}

function gulfStamp(d = new Date()): string {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Muscat",
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZoneName: "short",
  });
  return `${fmt.format(d)} (Asia/Muscat, Gulf)`;
}

function commitHash(): string {
  return execSync("git rev-parse HEAD", { cwd: ROOT, encoding: "utf8" }).trim();
}

function jsonLat(lat: number): number {
  return JSON.parse(JSON.stringify(lat)) as number;
}

async function main() {
  const matchN = CLUSTERING_40.filter((c) => c.expected === "match").length;
  const noMatchN = CLUSTERING_40.filter((c) => c.expected === "no match").length;
  const ids = CLUSTERING_40.map((c) => c.id);
  if (CLUSTERING_40.length !== 40) throw new Error(`expected 40 cases, got ${CLUSTERING_40.length}`);
  if (matchN !== 20 || noMatchN !== 20) throw new Error(`expected 20/20, got ${matchN} match / ${noMatchN} no match`);
  if (new Set(ids).size !== 40) throw new Error("duplicate case ids");

  const admin = new pg.Client({ connectionString: sourceUrl });
  await admin.connect();
  const { rows: exists } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", ["sahm_test"]);
  if (exists.length === 0) await admin.query(`CREATE DATABASE sahm_test`);
  await admin.end();

  const pool = new pg.Pool({ connectionString: pinned });
  const who = await pool.query("SELECT current_database() AS db");
  if (who.rows[0].db !== "sahm_test") {
    throw new Error(`connected to ${who.rows[0].db}, refusing (must be sahm_test)`);
  }

  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith(".sql")).sort()) {
    await pool.query(readFileSync(join(MIGRATIONS, f), "utf8"));
  }

  const { haversineM } = await import("../../src/lib/geo");
  const { default: app } = await import("../../src/app");
  const { resetReportIntakeLimiter } = await import("../../src/lib/limits");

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

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("api.open-meteo.com")) {
      return new Response(JSON.stringify({ current: { precipitation: 0, wind_speed_10m: 5 } }), { status: 200 });
    }
    return realFetch(input, init);
  }) as typeof fetch;

  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}`;

  let ipSeq = 0;
  const postReport = async (body: Record<string, unknown>) => {
    ipSeq += 1;
    const started = Date.now();
    const res = await realFetch(`${base}/api/reports`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": `203.${(ipSeq >> 16) & 255}.${(ipSeq >> 8) & 255}.${ipSeq & 255}`,
      },
      body: JSON.stringify(body),
    });
    const elapsedMs = Date.now() - started;
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { status: res.status, body: parsed, elapsedMs, raw: text };
  };

  const baseBody = (over: Record<string, unknown> = {}) => ({
    localId: randomUUID(),
    hazardType: "flood",
    latitude: P.lat,
    longitude: P.lon,
    locationAccuracyM: 10,
    battery: 80,
    description: null,
    createdAt: new Date(Date.now() - 5_000).toISOString(),
    queued: false,
    ...over,
  });

  const date = gulfStamp();
  const commit = commitHash();
  const command = "pnpm --filter @sahm/api eval:section-42";
  mkdirSync(DOCS_EVAL, { recursive: true });

  await pool.query("TRUNCATE sahm_reports, sahm_audit_events");
  await resetReportIntakeLimiter();

  const clustering = await runClustering({
    pool,
    postReport,
    northAt,
    haversineM,
    date,
    commit,
    command,
    base,
  });

  await resetReportIntakeLimiter();
  const nonblocking = await runNonblocking({ pool, postReport, date, commit, command, base });

  await resetReportIntakeLimiter();
  const retries = await runRetries({ pool, postReport, date, commit, command, base });

  writeFileSync(join(DOCS_EVAL, "clustering_40_results.md"), clustering.md);
  writeFileSync(join(DOCS_EVAL, "nonblocking_20_results.md"), nonblocking.md);
  writeFileSync(join(DOCS_EVAL, "retry_idempotency_results.md"), retries.md);

  await pool.query("TRUNCATE sahm_reports, sahm_audit_events");
  server.close();
  await pool.end();
  const { pool: appPool } = await import("@sahm/db");
  await appPool.end();

  console.log("\n===== SECTION 4.2 SUMMARY =====");
  console.log(`clustering: ${clustering.passed}/${clustering.total}`);
  console.log(`nonblocking: ${nonblocking.passed}/${nonblocking.total}`);
  console.log(`retries extra rows: ${retries.extraSummary}`);
  if (clustering.failures.length) {
    console.log("CLUSTERING FAILURES:");
    for (const f of clustering.failures) console.log(f);
  }
  if (nonblocking.failures.length) {
    console.log("NONBLOCKING FAILURES:");
    for (const f of nonblocking.failures) console.log(f);
  }
  if (retries.failures.length) {
    console.log("RETRY FAILURES:");
    for (const f of retries.failures) console.log(f);
  }
}

type PostFn = (body: Record<string, unknown>) => Promise<{
  status: number;
  body: unknown;
  elapsedMs: number;
  raw: string;
}>;

async function runClustering(ctx: {
  pool: pg.Pool;
  postReport: PostFn;
  northAt: (m: number, side: "inside" | "at" | "outside") => number;
  haversineM: (a: number, b: number, c: number, d: number) => number;
  date: string;
  commit: string;
  command: string;
  base: string;
}) {
  const L = makeLog();
  L.log("===== A. CLUSTERING 40 (labelled before run) =====");
  L.log(`date: ${ctx.date}`);
  L.log(`commit: ${ctx.commit}`);
  L.log(`database: sahm_test`);
  L.log(`endpoint: POST ${ctx.base}/api/reports`);
  L.log("");
  L.log("LABELLED TABLE (expected assigned before any POST):");
  L.log(
    ["id", "hazardA", "hazardB", "distance_m", "accA", "accB", "gap", "expected", "rule"].join(" | "),
  );
  for (const c of CLUSTERING_40) {
    L.log(
      [c.id, c.hazardA, c.hazardB, String(c.distanceM), accLabel(c.accA), accLabel(c.accB), fmtGap(c), c.expected, c.rule].join(
        " | ",
      ),
    );
  }
  L.log("");
  L.log("RUNNING each pair through createReport / findNeighbors via HTTP, then reading sahm_reports.cluster_id:");

  type Row = {
    local_id: string;
    cluster_id: string;
    cluster_size: number;
    hazard_type: string;
    priority: string;
    latitude: number | null;
    longitude: number | null;
    location_accuracy_m: number | null;
    created_at: Date;
  };

  const results: Array<{
    c: ClusteringCase;
    actual: ExpectedLabel | "error";
    pass: boolean;
    measuredM: number;
    raw: string;
  }> = [];
  const failures: string[] = [];

  for (const c of CLUSTERING_40) {
    await ctx.pool.query("TRUNCATE sahm_reports, sahm_audit_events");
    const t0 = new Date(Date.now() - 8_000);
    const gapMs = (c.gapMin * 60 + c.gapSec) * 1000;
    const latB = c.distanceM === 0 ? P.lat : ctx.northAt(c.distanceM, c.side);
    const measuredM = ctx.haversineM(P.lat, P.lon, latB, P.lon);
    const firstTime = c.seedOlder ? new Date(t0.getTime() - gapMs) : t0;
    const secondTime = c.seedOlder ? t0 : new Date(t0.getTime() - gapMs);
    const bodyA = {
      localId: randomUUID(),
      hazardType: c.hazardA,
      latitude: P.lat,
      longitude: P.lon,
      locationAccuracyM: c.accA,
      battery: 80,
      description: null,
      createdAt: firstTime.toISOString(),
      queued: false,
    };
    const bodyB = {
      localId: randomUUID(),
      hazardType: c.hazardB,
      latitude: latB,
      longitude: P.lon,
      locationAccuracyM: c.accB,
      battery: 80,
      description: null,
      createdAt: secondTime.toISOString(),
      queued: false,
    };
    const a = await ctx.postReport(bodyA);
    const b = await ctx.postReport(bodyB);
    const { rows } = await ctx.pool.query<Row>(
      `SELECT local_id, cluster_id, cluster_size, hazard_type, priority, latitude, longitude, location_accuracy_m, created_at
       FROM sahm_reports WHERE local_id = ANY($1) ORDER BY created_at ASC`,
      [[bodyA.localId, bodyB.localId]],
    );
    const raw = JSON.stringify({
      id: c.id,
      expected: c.expected,
      labelledDistanceM: c.distanceM,
      measuredM,
      gap: fmtGap(c),
      seedOlder: Boolean(c.seedOlder),
      postA: { status: a.status, elapsedMs: a.elapsedMs, body: a.body },
      postB: { status: b.status, elapsedMs: b.elapsedMs, body: b.body },
      rows,
    });
    let actual: ExpectedLabel | "error" = "error";
    if (rows.length === 2) {
      const same = rows[0].cluster_id === rows[1].cluster_id;
      actual = same ? "match" : "no match";
    }
    const pass = actual === c.expected && a.status === 201 && b.status === 201;
    L.log(
      `${c.id} expected=${c.expected} actual=${actual} pass=${pass} labelled_m=${c.distanceM} measured_m=${measuredM.toFixed(4)} gap=${fmtGap(c)} status=${a.status}/${b.status} clusters=${rows.map((r) => `${r.cluster_id}:${r.cluster_size}`).join(",") || "NONE"}`,
    );
    L.log(`  RAW ${raw}`);
    if (!pass) {
      const fail = `${c.id} FAIL expected=${c.expected} actual=${actual}\n${raw}`;
      failures.push(fail);
      L.log(`  FAIL ${c.id}`);
    }
    results.push({ c, actual, pass, measuredM, raw });
  }

  const passed = results.filter((r) => r.pass).length;
  L.log("");
  L.log(`PASS COUNT: ${passed}/40`);

  const md = [
    "# Clustering 40 — section 4.2",
    "",
    `- **Date:** ${ctx.date}`,
    `- **Commit:** \`${ctx.commit}\``,
    `- **Database:** \`sahm_test\` (refused any other name, including \`sahm\`)`,
    `- **What was run:** ${ctx.command}`,
    `- **Code path:** real \`POST /api/reports\` → \`createReport\` → \`findNeighbors\` (not mocked). Weather HTTP is stubbed. Expected labels were taken from \`apps/api-server/eval/section-42/clustering-40-cases.ts\` and were written before this run.`,
    "",
    `## Pass count`,
    "",
    `**${passed}/40**`,
    "",
    "## Labelled cases (expected written before execution)",
    "",
    "| id | hazard A | hazard B | distance (m) | acc A (m) | acc B (m) | time gap (mm:ss) | expected | rule |",
    "|---|---|---|---:|---|---|---|---|---|",
    ...CLUSTERING_40.map(
      (c) =>
        `| ${c.id} | ${c.hazardA} | ${c.hazardB} | ${c.distanceM} | ${accLabel(c.accA)} | ${accLabel(c.accB)} | ${fmtGap(c)} | ${c.expected} | ${c.rule} |`,
    ),
    "",
    "## Actual vs expected",
    "",
    "| id | expected | actual | pass | labelled m | measured m |",
    "|---|---|---|---|---:|---:|",
    ...results.map(
      (r) =>
        `| ${r.c.id} | ${r.c.expected} | ${r.actual} | ${r.pass ? "PASS" : "FAIL"} | ${r.c.distanceM} | ${r.measuredM.toFixed(4)} |`,
    ),
    "",
    failures.length ? "## Failures" : "## Failures",
    "",
    failures.length ? failures.map((f) => "```\n" + f + "\n```").join("\n\n") : "None.",
    "",
    "## Raw run output",
    "",
    "```",
    ...L.lines,
    "```",
    "",
  ].join("\n");

  return { md, passed, total: 40, failures, log: L.lines };
}

async function runNonblocking(ctx: {
  pool: pg.Pool;
  postReport: PostFn;
  date: string;
  commit: string;
  command: string;
  base: string;
}) {
  const L = makeLog();
  L.log("===== B. NON-BLOCKING 20 =====");
  L.log(`date: ${ctx.date}`);
  L.log(`commit: ${ctx.commit}`);
  L.log(`database: sahm_test`);
  L.log(`endpoint: POST ${ctx.base}/api/reports`);
  L.log("This section exercises the SERVER intake path only.");
  L.log("The phone SQLite queue / send-on-reconnect worker is NOT started and is not exercised.");
  L.log("");

  await ctx.pool.query("TRUNCATE sahm_reports, sahm_audit_events");

  type One = {
    id: string;
    kind: "sos-only" | "arabic-throw";
    pass: boolean;
    status: number;
    elapsedMs: number;
    stored: boolean;
    priority: string | null;
    raw: string;
  };
  const results: One[] = [];
  const failures: string[] = [];

  for (let i = 0; i < 10; i++) {
    const id = `SOS-${String(i + 1).padStart(2, "0")}`;
    const body = {
      localId: randomUUID(),
      hazardType: (["flood", "storm", "landslide", "fire", "medical", "other"] as const)[i % 6],
      latitude: P.lat + i * 0.01,
      longitude: P.lon + i * 0.01,
      locationAccuracyM: 10,
      battery: 80,
      description: null,
      createdAt: new Date(Date.now() - 5_000).toISOString(),
      queued: false,
    };
    const res = await ctx.postReport(body);
    const { rows } = await ctx.pool.query(
      `SELECT local_id, priority, status, description, score FROM sahm_reports WHERE local_id = $1`,
      [body.localId],
    );
    const stored = rows.length === 1;
    const priority = stored ? (rows[0].priority as string) : null;
    const pass =
      (res.status === 201 || res.status === 200) &&
      res.elapsedMs < 2000 &&
      stored &&
      priority !== null &&
      PRIORITIES.has(priority);
    const raw = JSON.stringify({
      id,
      kind: "sos-only",
      description: body.description,
      status: res.status,
      elapsedMs: res.elapsedMs,
      body: res.body,
      row: rows[0] ?? null,
    });
    L.log(
      `${id} kind=sos-only status=${res.status} elapsed_ms=${res.elapsedMs} stored=${stored} priority=${priority} pass=${pass}`,
    );
    L.log(`  RAW ${raw}`);
    if (!pass) {
      failures.push(`${id} FAIL\n${raw}`);
      L.log(`  FAIL ${id}`);
    }
    results.push({ id, kind: "sos-only", pass, status: res.status, elapsedMs: res.elapsedMs, stored, priority, raw });
  }

  const originalNormalize = String.prototype.normalize;
  String.prototype.normalize = function normalize(this: string, form?: string) {
    if (FAIL_TEXTS.includes(this.valueOf())) throw new Error("arabic module exploded");
    return originalNormalize.call(this, form as "NFC" | "NFD" | "NFKC" | "NFKD");
  };
  const warnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    const s = args.map(String).join(" ");
    warnings.push(s);
    originalWarn.apply(console, args);
  };

  try {
    for (let i = 0; i < 10; i++) {
      const id = `ARB-${String(i + 1).padStart(2, "0")}`;
      const description = FAIL_TEXTS[i];
      const body = {
        localId: randomUUID(),
        hazardType: (["flood", "storm", "landslide", "fire", "medical", "other"] as const)[i % 6],
        latitude: 22.4 + i * 0.02,
        longitude: 58.4 + i * 0.02,
        locationAccuracyM: 10,
        battery: 80,
        description,
        createdAt: new Date(Date.now() - 5_000).toISOString(),
        queued: false,
      };
      const res = await ctx.postReport(body);
      const { rows } = await ctx.pool.query(
        `SELECT local_id, priority, status, description, arabic_signals, score FROM sahm_reports WHERE local_id = $1`,
        [body.localId],
      );
      const stored = rows.length === 1;
      const priority = stored ? (rows[0].priority as string) : null;
      const pass =
        (res.status === 201 || res.status === 200) &&
        res.elapsedMs < 2000 &&
        stored &&
        priority !== null &&
        PRIORITIES.has(priority);
      const raw = JSON.stringify({
        id,
        kind: "arabic-throw",
        description,
        status: res.status,
        elapsedMs: res.elapsedMs,
        body: res.body,
        row: rows[0] ?? null,
      });
      L.log(
        `${id} kind=arabic-throw status=${res.status} elapsed_ms=${res.elapsedMs} stored=${stored} priority=${priority} pass=${pass}`,
      );
      L.log(`  RAW ${raw}`);
      if (!pass) {
        failures.push(`${id} FAIL\n${raw}`);
        L.log(`  FAIL ${id}`);
      }
      results.push({ id, kind: "arabic-throw", pass, status: res.status, elapsedMs: res.elapsedMs, stored, priority, raw });
    }
  } finally {
    String.prototype.normalize = originalNormalize;
    console.warn = originalWarn;
  }

  L.log("");
  L.log(`arabic-failure warnings captured (${warnings.length}):`);
  for (const w of warnings) L.log(`  WARN ${w}`);
  const passed = results.filter((r) => r.pass).length;
  L.log(`PASS COUNT: ${passed}/20`);

  const md = [
    "# Non-blocking 20 — section 4.2",
    "",
    `- **Date:** ${ctx.date}`,
    `- **Commit:** \`${ctx.commit}\``,
    `- **Database:** \`sahm_test\``,
    `- **What was run:** ${ctx.command}`,
    `- **Code path:** real \`POST /api/reports\` → \`createReport\`. SOS-only posts \`description: null\`. Arabic-fail posts a description and forces \`analyzeArabic\` to throw by making \`String.prototype.normalize\` throw on that exact text (the same technique as \`acceptance.test.ts\`); production \`createReport\` catches that and still saves.`,
    "",
    "## What this test does and does not exercise",
    "",
    "- **Runs on the server:** Express intake, Zod parse, \`createReport\` (weather stub, \`analyzeArabic\` in try/catch, scoring, insert into \`sahm_reports\`). Success is HTTP 201/200, a stored row, a priority, and elapsed &lt; 2000 ms.",
    "- **Not exercised:** the phone SQLite offline queue, send-on-reconnect, and retry worker. Those live in the Expo app and are not started here. Delivery in this file is a direct HTTP POST to the API.",
    "",
    `## Pass count`,
    "",
    `**${passed}/20**`,
    "",
    "## Results",
    "",
    "| id | kind | HTTP status | elapsed ms | stored | priority | pass |",
    "|---|---|---:|---:|---|---|---|",
    ...results.map(
      (r) =>
        `| ${r.id} | ${r.kind} | ${r.status} | ${r.elapsedMs} | ${r.stored} | ${r.priority ?? "—"} | ${r.pass ? "PASS" : "FAIL"} |`,
    ),
    "",
    failures.length ? "## Failures" : "## Failures",
    "",
    failures.length ? failures.map((f) => "```\n" + f + "\n```").join("\n\n") : "None.",
    "",
    "## Raw run output",
    "",
    "```",
    ...L.lines,
    "```",
    "",
  ].join("\n");

  return { md, passed, total: 20, failures };
}

async function runRetries(ctx: {
  pool: pg.Pool;
  postReport: PostFn;
  date: string;
  commit: string;
  command: string;
  base: string;
}) {
  const L = makeLog();
  L.log("===== C. IDEMPOTENT RETRIES 3 x 10 + concurrent =====");
  L.log(`date: ${ctx.date}`);
  L.log(`commit: ${ctx.commit}`);
  L.log(`database: sahm_test`);
  L.log(`endpoint: POST ${ctx.base}/api/reports`);
  L.log("");

  await ctx.pool.query("TRUNCATE sahm_reports, sahm_audit_events");

  const hazards = ["flood", "fire", "medical"] as const;
  type ReportRun = {
    hazard: (typeof hazards)[number];
    localId: string;
    before: number;
    afterSequential: number;
    extraSequential: number;
    statuses: number[];
    afterConcurrent: number | null;
    extraConcurrent: number | null;
    concurrentStatuses: number[] | null;
    body: Record<string, unknown>;
  };
  const runs: ReportRun[] = [];
  const failures: string[] = [];

  for (const hazard of hazards) {
    const body = {
      localId: randomUUID(),
      hazardType: hazard,
      latitude: P.lat + hazards.indexOf(hazard) * 0.05,
      longitude: P.lon,
      locationAccuracyM: 10,
      battery: 80,
      description: null,
      createdAt: new Date(Date.now() - 5_000).toISOString(),
      queued: false,
    };
    const first = await ctx.postReport(body);
    const beforeQ = await ctx.pool.query(`SELECT COUNT(*)::int AS n FROM sahm_reports WHERE local_id = $1`, [
      body.localId,
    ]);
    const before = beforeQ.rows[0].n as number;
    L.log(`${hazard} seed status=${first.status} local_id=${body.localId} rows_before_retries=${before}`);
    L.log(`  RAW seed ${JSON.stringify({ status: first.status, elapsedMs: first.elapsedMs, body: first.body })}`);

    const statuses: number[] = [];
    for (let i = 0; i < 10; i++) {
      const r = await ctx.postReport(body);
      statuses.push(r.status);
      L.log(
        `  retry ${i + 1}/10 status=${r.status} elapsed_ms=${r.elapsedMs} RAW ${JSON.stringify({ status: r.status, body: r.body })}`,
      );
    }
    const afterQ = await ctx.pool.query(`SELECT COUNT(*)::int AS n FROM sahm_reports WHERE local_id = $1`, [
      body.localId,
    ]);
    const afterSequential = afterQ.rows[0].n as number;
    const extraSequential = afterSequential - before;
    L.log(`${hazard} after 10 sequential retries rows=${afterSequential} extra=${extraSequential}`);
    if (extraSequential !== 0) {
      failures.push(`${hazard} sequential extra rows ${extraSequential} (before ${before}, after ${afterSequential})`);
    }
    runs.push({
      hazard,
      localId: body.localId as string,
      before,
      afterSequential,
      extraSequential,
      statuses,
      afterConcurrent: null,
      extraConcurrent: null,
      concurrentStatuses: null,
      body,
    });
  }

  const concurrentTarget = runs[0];
  L.log("");
  L.log(`CONCURRENT 10 retries for ${concurrentTarget.hazard} local_id=${concurrentTarget.localId}`);
  const concurrent = await Promise.all(Array.from({ length: 10 }, () => ctx.postReport(concurrentTarget.body)));
  const concurrentStatuses = concurrent.map((r) => r.status);
  for (let i = 0; i < concurrent.length; i++) {
    L.log(
      `  concurrent ${i + 1}/10 status=${concurrent[i].status} elapsed_ms=${concurrent[i].elapsedMs} RAW ${JSON.stringify({ status: concurrent[i].status, body: concurrent[i].body })}`,
    );
  }
  const afterC = await ctx.pool.query(`SELECT COUNT(*)::int AS n FROM sahm_reports WHERE local_id = $1`, [
    concurrentTarget.localId,
  ]);
  concurrentTarget.afterConcurrent = afterC.rows[0].n as number;
  concurrentTarget.extraConcurrent = concurrentTarget.afterConcurrent - concurrentTarget.before;
  concurrentTarget.concurrentStatuses = concurrentStatuses;
  L.log(
    `${concurrentTarget.hazard} after concurrent retries rows=${concurrentTarget.afterConcurrent} extra=${concurrentTarget.extraConcurrent} (vs seed before=${concurrentTarget.before})`,
  );
  if (concurrentTarget.extraConcurrent !== 0) {
    failures.push(
      `${concurrentTarget.hazard} concurrent extra rows ${concurrentTarget.extraConcurrent} (before ${concurrentTarget.before}, after ${concurrentTarget.afterConcurrent})`,
    );
  }

  const extraSummary = runs
    .map((r) => {
      const conc =
        r.extraConcurrent === null ? "n/a" : String(r.extraConcurrent);
      return `${r.hazard}: sequential extra=${r.extraSequential}, concurrent extra=${conc}`;
    })
    .join("; ");
  L.log(`EXTRA ROWS: ${extraSummary}`);

  const md = [
    "# Idempotent retries 3 × 10 — section 4.2",
    "",
    `- **Date:** ${ctx.date}`,
    `- **Commit:** \`${ctx.commit}\``,
    `- **Database:** \`sahm_test\``,
    `- **What was run:** ${ctx.command}`,
    `- **Code path:** real \`POST /api/reports\` with the same JSON body (same \`localId\`) ten more times per report. Row counts are \`SELECT COUNT(*) FROM sahm_reports WHERE local_id = $1\` on \`sahm_test\`. One of the three then received 10 concurrent POSTs of that same body.`,
    "",
    "## Pass rule",
    "",
    "Pass means **zero extra rows** after the 10 sequential retries (per report) and after the 10 concurrent retries (one report).",
    "",
    "## Before / after counts",
    "",
    "| hazard | local_id | rows before retries | after 10 sequential | extra sequential | after 10 concurrent | extra concurrent | sequential HTTP statuses | concurrent HTTP statuses |",
    "|---|---|---:|---:|---:|---:|---:|---|---|",
    ...runs.map((r) => {
      const afterC = r.afterConcurrent === null ? "—" : String(r.afterConcurrent);
      const extraC = r.extraConcurrent === null ? "—" : String(r.extraConcurrent);
      const concStat = r.concurrentStatuses ? r.concurrentStatuses.join(",") : "—";
      return `| ${r.hazard} | \`${r.localId}\` | ${r.before} | ${r.afterSequential} | ${r.extraSequential} | ${afterC} | ${extraC} | ${r.statuses.join(",")} | ${concStat} |`;
    }),
    "",
    `## Extra rows`,
    "",
    extraSummary,
    "",
    failures.length ? "## Failures" : "## Failures",
    "",
    failures.length ? failures.map((f) => "```\n" + f + "\n```").join("\n\n") : "None.",
    "",
    "## Raw run output",
    "",
    "```",
    ...L.lines,
    "```",
    "",
  ].join("\n");

  return { md, extraSummary, failures, runs };
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
