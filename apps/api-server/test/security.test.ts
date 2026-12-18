/**
 * Executable form of the manual audit in docs/threat-model.md.
 *
 * Every mitigation claimed there has a test here, so a regression shows up as a failing
 * test rather than as a stale paragraph. Test names carry the threat id (T-xx) they cover.
 *
 * TRUST_PROXY=1 is set before the app is imported so each test can choose its own
 * rate-limit bucket via X-Forwarded-For. Without that, the ten-attempt sign-in lockout
 * would exhaust itself partway through the file and later tests would see 429s.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import pg from "pg";
import { assertDbReachable } from "./db-guard";

/**
 * node:test runs test files in parallel, and this suite truncates between tests, so it
 * gets its own database rather than sharing sahm_test with the integration suite.
 */
const BASE_URL = process.env.TEST_DATABASE_URL ?? "postgresql://postgres:password@localhost:5432/sahm_test";
const OWN_DB = `${new URL(BASE_URL).pathname.replace(/^\//, "") || "sahm_test"}_security`;
const TEST_URL = (() => {
  const url = new URL(BASE_URL);
  url.pathname = `/${OWN_DB}`;
  return url.toString();
})();

process.env.DATABASE_URL = TEST_URL;
process.env.JWT_SECRET = "f3a81c07d9e2b45a6708cfd1e2934ab5";
process.env.TRUST_PROXY = "1";
process.env.CORS_ORIGINS = "http://localhost:5173,https://sahm.squ.edu.om";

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

const SRC = join(import.meta.dirname, "..", "src");
const RESPONDER_SRC = join(import.meta.dirname, "..", "..", "responder", "src");

/** Every .ts/.tsx file under a directory, recursively. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const PASSWORD = "correct-horse-battery-staple";

describe("SAHM security audit", { skip: !reachable && "test database not reachable" }, () => {
  let server: Server;
  let base: string;
  let pool: pg.Pool;
  let token = "";

  /** Each call lands in its own rate-limit bucket unless `ip` is pinned deliberately. */
  const api = async (
    method: string,
    path: string,
    body?: unknown,
    opts: { auth?: boolean | string; ip?: string; origin?: string; headers?: Record<string, string>; omitForwardedFor?: boolean } = {},
  ) => {
    const auth = opts.auth === true ? token : typeof opts.auth === "string" ? opts.auth : null;
    const res = await fetch(base + path, {
      method,
      headers: {
        "content-type": "application/json",
        ...(opts.omitForwardedFor
          ? {}
          : { "x-forwarded-for": opts.ip ?? `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.1` }),
        ...(auth ? { authorization: `Bearer ${auth}` } : {}),
        ...(opts.origin ? { origin: opts.origin } : {}),
        ...opts.headers,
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
    return { status: res.status, body: parsed as any, headers: res.headers, text };
  };

  const report = (over: Record<string, unknown> = {}) => ({
    localId: randomUUID(),
    hazardType: "flood",
    latitude: 23.6,
    longitude: 58.5,
    locationAccuracyM: 10,
    battery: 80,
    description: null,
    createdAt: new Date().toISOString(),
    queued: false,
    ...over,
  });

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
      "INSERT INTO sahm_responders (id,email,name,password_hash,role,created_at) VALUES ($1,$2,$3,$4,'admin',now())",
      [randomUUID(), "ops@sahm.test", "Ops Officer", await hashPassword(PASSWORD)],
    );
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const login = await api("POST", "/api/auth/login", { email: "ops@sahm.test", password: PASSWORD });
    token = login.body.token;
    assert.ok(token, "could not obtain a responder token");
  });

  beforeEach(async () => {
    await pool.query("TRUNCATE sahm_reports, sahm_audit_events");
    const { resetLoginEmailLimiter } = await import("../src/lib/limits");
    await resetLoginEmailLimiter();
  });

  after(async () => {
    server?.close();
    await pool?.end();
    await probe.end().catch(() => {});
    const { pool: appPool } = await import("@sahm/db");
    await appPool.end();
  });

  /* ------------------------------------------------------------------ *
   * T-01  SQL injection
   * ------------------------------------------------------------------ */

  const INJECTIONS = [
    "x' OR '1'='1",
    "x'; DROP TABLE sahm_reports; --",
    "x' UNION SELECT id, email, password_hash FROM sahm_responders --",
    "'",
    "x'); DROP TABLE sahm_audit_events; --",
    "1; SELECT pg_sleep(10)",
  ];

  const tableNames = async () =>
    (await pool.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1")).rows.map((r) => r.tablename);

  it("T-01: injection through the unvalidated :id path parameter is a bind value, not SQL", async () => {
    const before = await tableNames();
    for (const payload of INJECTIONS) {
      const res = await api("GET", `/api/reports/${encodeURIComponent(payload)}`, undefined, { auth: true });
      assert.equal(res.status, 404, `payload leaked a row or errored: ${payload}`);
      assert.deepEqual(res.body, { error: "Report not found" });
    }
    assert.deepEqual(await tableNames(), before, "an injection payload changed the schema");
  });

  it("T-01: injection text in a citizen description is stored and returned byte-identical", async () => {
    const before = await tableNames();
    for (const payload of INJECTIONS.filter((p) => p.length <= 240)) {
      const created = await api("POST", "/api/reports", report({ description: payload }));
      assert.equal(created.status, 201);
      const detail = await api("GET", `/api/reports/${created.body.id}`, undefined, { auth: true });
      assert.equal(detail.body.description, payload, "payload was mangled, so it was not a bind value");
    }
    assert.deepEqual(await tableNames(), before);
    // The rows are real reports, not a side effect of executed SQL.
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM sahm_reports WHERE description = ANY($1)", [
      INJECTIONS.filter((p) => p.length <= 240),
    ]);
    assert.equal(rows[0].n, INJECTIONS.filter((p) => p.length <= 240).length);
  });

  it("T-01: the validated boundaries reject injection before it reaches the database", async () => {
    for (const payload of INJECTIONS) {
      assert.equal((await api("POST", "/api/auth/login", { email: payload, password: "x" })).status, 400);
      assert.equal((await api("GET", `/api/reports/status?ids=${encodeURIComponent(payload)}`)).status, 400);
      assert.equal((await api("POST", "/api/reports", report({ hazardType: payload }))).status, 400);
    }
  });

  it("T-01: no SQL in the server is assembled by string concatenation", () => {
    for (const file of sourceFiles(SRC)) {
      const text = readFileSync(file, "utf8");
      assert.ok(!/sql\.raw\b/.test(text), `${file} uses sql.raw, which bypasses parameterisation`);
      // A sql`` template whose interpolation is itself a template literal or a + join
      // would smuggle attacker text into the statement rather than into a bind slot.
      assert.ok(!/sql`[^`]*\$\{[^}]*`/s.test(text), `${file} nests a template literal inside a sql\`\` tag`);
    }
  });

  /* ------------------------------------------------------------------ *
   * T-02  Cross-site scripting
   * ------------------------------------------------------------------ */

  const XSS = [
    "<script>alert(document.domain)</script>",
    '<img src=x onerror="alert(1)">',
    '"><svg/onload=alert(2)>',
    "</p><iframe src=javascript:alert(3)>",
    "javascript:alert(4)",
    "<body onload=alert(5)>",
  ];

  it("T-02: the API never answers with HTML, and forbids content sniffing", async () => {
    const created = await api("POST", "/api/reports", report({ description: XSS[0] }));
    const responses = [
      created,
      await api("GET", "/api/reports", undefined, { auth: true }),
      await api("GET", `/api/reports/${created.body.id}`, undefined, { auth: true }),
      await api("GET", "/api/audit-log", undefined, { auth: true }),
      await api("GET", "/api/nope"),
      await api("POST", "/api/reports", "{not json"),
      await api("GET", "/api/reports"),
    ];
    for (const res of responses) {
      assert.match(res.headers.get("content-type") ?? "", /^application\/json/, "a route answered with a non-JSON body");
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      assert.ok(!/<script|<img|<svg|<iframe/i.test(res.text) || res.text.startsWith("{") || res.text.startsWith("["),
        "markup appeared outside a JSON string");
    }
  });

  it("T-02: payloads survive round-trip unmodified, because escaping belongs to the renderer", async () => {
    for (const payload of XSS) {
      const created = await api("POST", "/api/reports", report({ description: payload }));
      assert.equal(created.status, 201);
      const detail = await api("GET", `/api/reports/${created.body.id}`, undefined, { auth: true });
      assert.equal(detail.body.description, payload);
      // Input-side HTML stripping would silently corrupt a citizen's words; the contract is
      // verbatim storage plus escaping at render. Confirm nothing is rewritten or entity-encoded.
      assert.ok(!detail.text.includes("&lt;"), "the API entity-encoded a stored value");
    }
  });

  it("T-02: the dashboard never injects raw HTML from report data", () => {
    for (const file of sourceFiles(RESPONDER_SRC)) {
      const text = readFileSync(file, "utf8");
      assert.ok(!/dangerouslySetInnerHTML/.test(text), `${file} uses dangerouslySetInnerHTML`);
      assert.ok(!/\.innerHTML\s*=/.test(text), `${file} assigns innerHTML`);
      assert.ok(!/\bnew Function\b|\beval\(/.test(text), `${file} evaluates a string as code`);
    }
    // Leaflet divIcons are the one place that builds an HTML string. Whatever is interpolated
    // there is never escaped, so the only admissible values are numbers and closed enums.
    const mapView = readFileSync(join(RESPONDER_SRC, "components", "MapView.tsx"), "utf8");
    const baseMap = readFileSync(join(RESPONDER_SRC, "lib", "baseMap.ts"), "utf8");
    assert.ok(!mapView.includes("tile.openstreetmap.org"), "MapView still requests OSM's public tiles (they 403 this origin)");
    assert.ok(!mapView.includes("basemaps.cartocdn.com"), "CARTO's public tiles now watermark 'API KEY REQUIRED'");
    assert.ok(!baseMap.includes("tile.openstreetmap.org"), "baseMap still requests OSM's public tiles (they 403 this origin)");
    assert.ok(!baseMap.includes("basemaps.cartocdn.com"), "CARTO's public tiles now watermark 'API KEY REQUIRED'");
    assert.ok(baseMap.includes("server.arcgisonline.com"), "base map tiles should use the keyless Esri tile host");
    assert.ok(mapView.includes("BASE_MAPS") || mapView.includes("baseMap"), "MapView should load tiles from the baseMap module");
    const interpolations = [...mapView.matchAll(/html:\s*`[^`]*`/g)]
      .flatMap((m) => [...m[0].matchAll(/\$\{([^}]*)\}/g)].map((i) => i[1].trim()));
    assert.ok(interpolations.length > 0, "expected to find the divIcon html templates");
    const allowed = [
      /^Math\.round\(r\.score\)$/,
      /^FACILITY_LETTER\[f\.kind\]$/,
      /^selected \? " pin-selected" : ""$/,
      /^markDelayed && isDelayed\(r\) \? " pin-delayed" : ""$/,
      /^r\.priority$/,
      // Closed PRIORITY_SHAPE map in priorityShape.ts — returns a fixed class string, no user data.
      /^priorityShapeClass\(r\.priority\)$/,
      // Ruler and zone dots. The call sites below are hex literals, not report fields.
      /^color$/,
      // Distance, route, and area-measure captions are escaped before they enter the icon HTML.
      /^escapeHtml\(props\.(ruler|route|areaMeasure)\.label\)$/,
      // Zone names are free text typed by the responder and are escaped with escapeHtml (escapes & < > " ') before entering the label HTML, same as the ruler/route/area labels.
      /^escapeHtml\(zone\.name\)$/,
    ];
    for (const expr of interpolations) {
      assert.ok(
        allowed.some((pattern) => pattern.test(expr)),
        `MapView interpolates "${expr}" into raw HTML; only numbers and closed enums are safe there`,
      );
    }
    const rulerCalls = [...mapView.matchAll(/rulerDot\(([^)]*)\)/g)].map((m) => m[1].trim());
    assert.ok(rulerCalls.length > 0, "expected the ruler dots to be built from hex colours");
    for (const call of rulerCalls) {
      assert.match(
        call,
        /^(?:"#[0-9a-fA-F]{6}"|index === 0 \? "#[0-9a-fA-F]{6}" : "#[0-9a-fA-F]{6}")$/,
        `rulerDot colour must be a hex literal, got ${call}`,
      );
    }
  });

  it("T-02: the two values the map interpolates into HTML are always a number and a closed enum", async () => {
    const { PRIORITIES } = await import("@sahm/api-zod");
    await api("POST", "/api/reports", report({ description: XSS[1] }));
    await api("POST", "/api/reports", report({ hazardType: "fire", battery: 5 }));
    const rows = (await api("GET", "/api/reports", undefined, { auth: true })).body as Array<Record<string, unknown>>;
    assert.ok(rows.length >= 2);
    for (const row of rows) {
      assert.ok(PRIORITIES.includes(row.priority as never), `priority "${row.priority}" is outside the enum`);
      assert.equal(typeof row.score, "number");
      assert.ok(Number.isInteger(row.score), "score is not an integer");
    }
  });

  /* ------------------------------------------------------------------ *
   * T-03  Credential handling
   * ------------------------------------------------------------------ */

  it("T-03: passwords are stored as salted scrypt hashes and the plaintext never appears", async () => {
    const second = "second@sahm.test";
    const { hashPassword } = await import("../src/lib/auth");
    await pool.query(
      "INSERT INTO sahm_responders (id,email,name,password_hash,role,created_at) VALUES ($1,$2,$3,$4,'responder',now()) ON CONFLICT (email) DO UPDATE SET password_hash = excluded.password_hash",
      [randomUUID(), second, "Second Officer", await hashPassword(PASSWORD)],
    );
    const { rows } = await pool.query("SELECT email, password_hash FROM sahm_responders ORDER BY email");
    assert.equal(rows.length, 2);
    for (const row of rows) {
      assert.match(row.password_hash, /^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
      assert.ok(!row.password_hash.includes(PASSWORD), "the hash contains the plaintext");
    }
    const salts = rows.map((r) => r.password_hash.split("$")[4]);
    assert.notEqual(salts[0], salts[1], "two accounts with the same password share a salt");
    await pool.query("DELETE FROM sahm_responders WHERE email = $1", [second]);
  });

  it("T-03: an unknown account and a wrong password are indistinguishable in the response", async () => {
    const unknown = await api("POST", "/api/auth/login", { email: "nobody@sahm.test", password: PASSWORD });
    const wrong = await api("POST", "/api/auth/login", { email: "ops@sahm.test", password: "not-the-password" });
    assert.equal(unknown.status, 401);
    assert.equal(wrong.status, 401);
    assert.deepEqual(unknown.body, wrong.body);
    assert.deepEqual(unknown.body, { error: "Incorrect e-mail or password" });
  });

  it("T-03: an unknown account still pays the full scrypt cost, so timing does not enumerate users", async () => {
    const sample = async (email: string) => {
      const runs: number[] = [];
      for (let i = 0; i < 4; i++) {
        const started = performance.now();
        await api("POST", "/api/auth/login", { email, password: "not-the-password" });
        runs.push(performance.now() - started);
      }
      return runs.sort((a, b) => a - b)[Math.floor(runs.length / 2)];
    };
    const unknown = await sample("nobody@sahm.test");
    const known = await sample("ops@sahm.test");
    // Deliberately loose: the property is "scrypt ran either way", not a constant-time guarantee.
    assert.ok(unknown > 5, `unknown-account login took only ${unknown.toFixed(1)}ms, so it short-circuited`);
    assert.ok(unknown > known * 0.4, `unknown ${unknown.toFixed(1)}ms vs known ${known.toFixed(1)}ms is a usable oracle`);
  });

  it("T-03: ten failed sign-ins from one address lock that address out, correct password included", async () => {
    const ip = "198.51.100.77";
    const seen: number[] = [];
    for (let i = 0; i < 12; i++) {
      seen.push((await api("POST", "/api/auth/login", { email: "ops@sahm.test", password: `guess-${i}` }, { ip })).status);
    }
    assert.equal(seen.filter((s) => s === 401).length, 10, `expected exactly 10 attempts to be answered: ${seen}`);
    assert.ok(seen.slice(-2).every((s) => s === 429), `lockout did not engage: ${seen}`);
    const correct = await api("POST", "/api/auth/login", { email: "ops@sahm.test", password: PASSWORD }, { ip });
    assert.equal(correct.status, 429, "a correct password bypassed the lockout");
    assert.equal(correct.body.error, "Too many sign-in attempts. Try again in 15 minutes.");
  });

  it("T-03: a spoofed X-Forwarded-For cannot shift buckets when a trusted proxy appends the real IP", async () => {
    // What a single reverse proxy actually produces: attacker-supplied value first, real peer last.
    const realClient = "198.51.100.88";
    const seen: number[] = [];
    for (let i = 0; i < 12; i++) {
      seen.push(
        (await api("POST", "/api/auth/login", { email: "ops@sahm.test", password: `guess-${i}` }, { ip: `10.0.0.${i}, ${realClient}` })).status,
      );
    }
    assert.equal(seen.filter((s) => s === 401).length, 10, `the limiter bucketed by the spoofed value: ${seen}`);
    assert.ok(seen.slice(-2).every((s) => s === 429));
  });

  it("T-03: rotating X-Forwarded-For cannot exceed the per-account sign-in budget (F-02)", async () => {
    const { LOGIN_MAX_ATTEMPTS } = await import("../src/config");
    const email = `lockout-${randomUUID()}@sahm.test`;
    const seen: number[] = [];
    for (let i = 0; i < LOGIN_MAX_ATTEMPTS + 1; i++) {
      seen.push((await api("POST", "/api/auth/login", { email, password: `guess-${i}` })).status);
    }
    assert.equal(seen.slice(0, LOGIN_MAX_ATTEMPTS).every((s) => s === 401), true, `expected ${LOGIN_MAX_ATTEMPTS} answered attempts: ${seen}`);
    assert.equal(seen[LOGIN_MAX_ATTEMPTS], 429, `the (N+1)th attempt was not locked out: ${seen}`);
    assert.equal(
      (await api("POST", "/api/auth/login", { email, password: `guess-last` })).body.error,
      "Too many sign-in attempts. Try again in 15 minutes.",
    );
  });

  it("T-03: exhausting one account's sign-in budget does not lock out a different account (F-02)", async () => {
    const { LOGIN_MAX_ATTEMPTS } = await import("../src/config");
    const burned = `burned-${randomUUID()}@sahm.test`;
    for (let i = 0; i < LOGIN_MAX_ATTEMPTS + 1; i++) {
      await api("POST", "/api/auth/login", { email: burned, password: `guess-${i}` });
    }
    const other = await api("POST", "/api/auth/login", { email: `other-${randomUUID()}@sahm.test`, password: "guess-other" });
    assert.equal(other.status, 401, "a different e-mail was blocked by another account's limiter");
    const ok = await api("POST", "/api/auth/login", { email: "ops@sahm.test", password: PASSWORD });
    assert.equal(ok.status, 200, "a successful login was blocked by another account's e-mail limiter");
    assert.ok(ok.body.token);
  });

  it("T-03: with TRUST_PROXY off, the per-IP lockout still engages (F-02)", async () => {
    const { default: app } = await import("../src/app");
    const { LOGIN_MAX_ATTEMPTS } = await import("../src/config");
    app.set("trust proxy", false);
    try {
      const seen: number[] = [];
      for (let i = 0; i < LOGIN_MAX_ATTEMPTS + 2; i++) {
        // Distinct e-mails so only the IP limiter can fire; no X-Forwarded-For, so the
        // socket address is the bucket — the TRUST_PROXY=0 behaviour.
        seen.push(
          (
            await api(
              "POST",
              "/api/auth/login",
              { email: `noproxy-${i}-${randomUUID()}@sahm.test`, password: `guess-${i}` },
              { omitForwardedFor: true },
            )
          ).status,
        );
      }
      assert.equal(seen.filter((s) => s === 401).length, LOGIN_MAX_ATTEMPTS, `IP lockout did not engage with TRUST_PROXY off: ${seen}`);
      assert.ok(seen.slice(-2).every((s) => s === 429), `expected 429s after the IP budget: ${seen}`);
    } finally {
      app.set("trust proxy", 1);
    }
  });

  it("T-03: startup refuses a short, template or low-entropy signing key", async () => {
    const { assertAuthConfig } = await import("../src/lib/auth");
    const config = await import("../src/config");
    const original = config.env.jwtSecret;
    const check = (secret: string) => {
      (config.env as { jwtSecret: string }).jwtSecret = secret;
      try {
        assertAuthConfig();
        return null;
      } catch (error) {
        return (error as Error).message;
      } finally {
        (config.env as { jwtSecret: string }).jwtSecret = original;
      }
    };
    assert.match(check("") ?? "", /at least 32 characters/);
    assert.match(check("short") ?? "", /at least 32 characters/);
    assert.match(check("a".repeat(31)) ?? "", /at least 32 characters/);
    // The value shipped in .env.example: long enough to pass a length check, and public.
    assert.match(check("replace-me-with-openssl-rand-hex-32-at-least-32-chars") ?? "", /template value/);
    assert.match(check("CHANGEME-CHANGEME-CHANGEME-CHANGEME-CHANGEME") ?? "", /template value/);
    assert.match(check("a".repeat(40)) ?? "", /distinct characters/);
    assert.equal(check("f3a81c07d9e2b45a6708cfd1e2934ab5"), null, "a real random key was rejected");
  });

  /* ------------------------------------------------------------------ *
   * T-04  Data exposure
   * ------------------------------------------------------------------ */

  it("T-04: every responder route refuses an anonymous caller", async () => {
    const routes: Array<[string, string]> = [
      ["GET", "/api/reports"],
      ["GET", `/api/reports/${randomUUID()}`],
      ["GET", "/api/dashboard/summary"],
      ["GET", "/api/audit-log"],
      ["GET", "/api/facilities"],
      ["GET", "/api/weather/outlook?lat=23.51&lng=58.73"],
      ["GET", "/api/auth/me"],
      ["PATCH", `/api/reports/${randomUUID()}/priority`],
      ["PATCH", `/api/reports/${randomUUID()}/status`],
    ];
    for (const [method, path] of routes) {
      const res = await api(method, path, method === "PATCH" ? {} : undefined);
      assert.equal(res.status, 401, `${method} ${path} was reachable without a token`);
      assert.ok(!res.text.includes("localId"), `${method} ${path} leaked report data in its 401`);
    }
  });

  it("T-04: forged and tampered tokens are refused", async () => {
    const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const claims = { sub: "forged", email: "attacker@evil.om", name: "X", role: "admin", exp: 9_999_999_999 };
    const jwt = (await import("jsonwebtoken")).default;
    const candidates: Array<[string, string]> = [
      ["alg=none", `${b64({ alg: "none", typ: "JWT" })}.${b64(claims)}.`],
      ["payload swapped into a real signature", `${token.split(".")[0]}.${b64(claims)}.${token.split(".")[2]}`],
      ["signed with an attacker-chosen secret", jwt.sign(claims, "an-attacker-chosen-secret-of-ample-length", { algorithm: "HS256" })],
      ["HS256 over the public key material", jwt.sign(claims, "f3a81c07d9e2b45a6708cfd1e2934ab6", { algorithm: "HS256" })],
      ["not a token at all", "not.a.token"],
      ["empty", ""],
    ];
    for (const [label, candidate] of candidates) {
      const res = await api("GET", "/api/audit-log", undefined, { auth: candidate || " " });
      assert.equal(res.status, 401, `${label} was accepted`);
    }
    assert.equal((await api("GET", "/api/audit-log", undefined, { auth: true })).status, 200, "the control token stopped working");
  });

  it("T-04: a responder is refused on the audit log; an admin is allowed (F-06)", async () => {
    const { hashPassword } = await import("../src/lib/auth");
    const id = randomUUID();
    const email = `field-${randomUUID()}@sahm.test`;
    await pool.query(
      "INSERT INTO sahm_responders (id,email,name,password_hash,role,created_at) VALUES ($1,$2,$3,$4,'responder',now())",
      [id, email, "Field Officer", await hashPassword(PASSWORD)],
    );
    const login = await api("POST", "/api/auth/login", { email, password: PASSWORD });
    assert.equal(login.status, 200);
    const field = login.body.token as string;
    const forbidden = await api("GET", "/api/audit-log", undefined, { auth: field });
    assert.equal(forbidden.status, 403, "a responder was allowed to read the audit log");
    assert.equal(forbidden.body.error, "Admin access required");
    assert.equal((await api("GET", "/api/reports", undefined, { auth: field })).status, 200, "a responder lost access to reports");
    assert.equal((await api("GET", "/api/audit-log", undefined, { auth: true })).status, 200, "an admin was refused the audit log");
    await pool.query("DELETE FROM sahm_responders WHERE id = $1", [id]);
  });

  it("T-04: a deleted responder's token is refused on the next request (F-04)", async () => {
    const { hashPassword } = await import("../src/lib/auth");
    const id = randomUUID();
    const email = `deleted-${randomUUID()}@sahm.test`;
    await pool.query(
      "INSERT INTO sahm_responders (id,email,name,password_hash,role,created_at) VALUES ($1,$2,$3,$4,'responder',now())",
      [id, email, "Deleted Officer", await hashPassword(PASSWORD)],
    );
    const login = await api("POST", "/api/auth/login", { email, password: PASSWORD });
    assert.equal(login.status, 200);
    const gone = login.body.token as string;
    assert.equal((await api("GET", "/api/auth/me", undefined, { auth: gone })).status, 200, "the fresh token did not work");
    await pool.query("DELETE FROM sahm_responders WHERE id = $1", [id]);
    const after = await api("GET", "/api/auth/me", undefined, { auth: gone });
    assert.equal(after.status, 401, "a deleted account's token kept working");
    assert.equal((await api("GET", "/api/auth/me", undefined, { auth: true })).status, 200, "a live token stopped working");
  });

  it("T-04: failures tell the caller nothing about the server's internals", async () => {
    const leaks = /sahm_reports|sahm_responders|sahm_audit_events|password_hash|postgres|drizzle|node_modules|at async|\/workspace|select "/i;
    const responses = [
      await api("GET", "/api/nope"),
      await api("POST", "/api/reports", "{not json"),
      await api("POST", "/api/reports", report({ createdAt: "not-a-date" })),
      await api("POST", "/api/reports", { ...report(), pad: "A".repeat(30_000) }),
      await api("GET", `/api/reports/${randomUUID()}`, undefined, { auth: true }),
      await api("POST", "/api/auth/login", { email: "ops@sahm.test", password: "wrong" }),
      await api("GET", "/api/reports"),
    ];
    for (const res of responses) {
      assert.ok(res.status >= 400, "expected a failure response");
      assert.ok(!leaks.test(res.text), `an error response leaked internals: ${res.text.slice(0, 200)}`);
      assert.ok(!/\n\s+at /.test(res.text), "an error response carried a stack trace");
    }
  });

  it("T-04: the CORS allow-list matches origins exactly", async () => {
    const allowed = ["http://localhost:5173", "https://sahm.squ.edu.om"];
    const refused = [
      "https://evil.example.com",
      "http://localhost:5173.evil.com",
      "https://sahm.squ.edu.om.evil.com",
      "http://localhost:5174",
      "null",
    ];
    for (const origin of allowed) {
      const res = await api("GET", "/api/reports", undefined, { auth: true, origin });
      assert.equal(res.headers.get("access-control-allow-origin"), origin);
    }
    for (const origin of refused) {
      const res = await api("GET", "/api/reports", undefined, { auth: true, origin });
      assert.equal(res.headers.get("access-control-allow-origin"), null, `${origin} was allowed`);
    }
  });

  it("T-04: localId accepts the mobile UUID format and rejects short, long, or unsafe ids (F-07)", async () => {
    // apps/mobile uses Crypto.randomUUID() via buildReport → sender localId (36 chars, [0-9a-f-]).
    const mobileId = randomUUID();
    assert.equal(mobileId.length, 36);
    const created = await api("POST", "/api/reports", report({ localId: mobileId }));
    assert.equal(created.status, 201, "the mobile UUID format was refused");
    assert.equal(created.body.localId, mobileId);

    const tooShort = await api("POST", "/api/reports", report({ localId: "abcdefghijklmno" })); // 15
    assert.equal(tooShort.status, 400, "a 15-character id was accepted");
    const tooLong = await api("POST", "/api/reports", report({ localId: "a".repeat(65) }));
    assert.equal(tooLong.status, 400, "a 65-character id was accepted");
    const badChars = await api("POST", "/api/reports", report({ localId: "report-01/not+ok!!" }));
    assert.equal(badChars.status, 400, "an id with illegal characters was accepted");

    const again = await api("POST", "/api/reports", report({ localId: mobileId }));
    assert.equal(again.status, 200);
    assert.equal(again.body.duplicate, true);
    assert.equal(again.body.id, created.body.id);
  });

  it("T-04: the public status lookup returns only status fields, and only for the ids asked for", async () => {
    const mine = report({ description: "flooded road near the wadi" });
    const other = report({ latitude: 17.02, longitude: 54.09 });
    await api("POST", "/api/reports", mine);
    await api("POST", "/api/reports", other);
    const res = await api("GET", `/api/reports/status?ids=${mine.localId}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 1);
    assert.deepEqual(Object.keys(res.body[0]).sort(), ["localId", "receivedAt", "status"]);
    assert.ok(!res.text.includes("latitude"), "the status lookup leaked location");
    assert.ok(!res.text.includes("wadi"), "the status lookup leaked the citizen's words");
    assert.ok(!res.text.includes(other.localId), "the status lookup returned an id that was not requested");
    // An id that does not exist is simply absent, so the shape of the reply is the only oracle.
    const miss = await api("GET", `/api/reports/status?ids=${randomUUID()}`);
    assert.deepEqual(miss.body, []);
    // The batch ceiling is what bounds enumeration together with the per-minute limiter.
    const tooMany = Array.from({ length: 51 }, () => randomUUID()).join(",");
    assert.equal((await api("GET", `/api/reports/status?ids=${tooMany}`)).status, 400);
  });

  it("T-04: the citizen ack carries no responder-only data", async () => {
    const res = await api("POST", "/api/reports", report({ description: "النار في المبنى" }));
    assert.equal(res.status, 201);
    assert.deepEqual(Object.keys(res.body).sort(), ["duplicate", "id", "localId", "receivedAt", "status"]);
    for (const field of ["score", "priority", "breakdown", "explanation", "clusterId", "arabicSignals", "nearestFacility"]) {
      assert.ok(!(field in res.body), `the ack exposed ${field}`);
    }
  });

  /* ------------------------------------------------------------------ *
   * T-05  Repudiation / audit integrity
   * ------------------------------------------------------------------ */

  it("T-05: every state change is attributed to a named actor and cannot be edited away", async () => {
    const created = await api("POST", "/api/reports", report());
    await api("PATCH", `/api/reports/${created.body.id}/priority`, { priority: "critical", reason: "verified by phone" }, { auth: true });
    await api("PATCH", `/api/reports/${created.body.id}/status`, { status: "dispatched" }, { auth: true });
    await api("POST", "/api/auth/login", { email: "ops@sahm.test", password: "wrong" });

    const events = (await api("GET", "/api/audit-log", undefined, { auth: true })).body as Array<Record<string, string>>;
    const byAction = new Map(events.map((e) => [e.action, e]));
    for (const action of ["report_created", "priority_override", "status_change", "login_failed"]) {
      assert.ok(byAction.has(action), `${action} was not recorded`);
      assert.ok(byAction.get(action)!.actor.length > 0, `${action} has no actor`);
    }
    assert.equal(byAction.get("priority_override")!.actor, "ops@sahm.test");
    assert.match(byAction.get("priority_override")!.detail, /verified by phone/);
    assert.equal(byAction.get("report_created")!.actor, "citizen-device");

    // No route may rewrite history: the audit table is insert-and-read only.
    for (const file of sourceFiles(SRC)) {
      const text = readFileSync(file, "utf8");
      if (!text.includes("auditEventsTable")) continue;
      assert.ok(!/\.update\(auditEventsTable\)/.test(text), `${file} can update audit rows`);
      assert.ok(!/\.delete\(auditEventsTable\)/.test(text), `${file} can delete audit rows`);
    }
  });

  /* ------------------------------------------------------------------ *
   * T-06  Availability: a database fault must not take the process with it
   * ------------------------------------------------------------------ */

  it("T-06: a database error returns 500 and leaves the API process running", async () => {
    // Express 4 does not route async rejections to error middleware, so an unguarded
    // await in a handler used to terminate the process. Prove it no longer can, in a
    // child process pointed at a database that does not exist.
    const port = 3200 + Math.floor(Math.random() * 300);
    const child = spawn(process.execPath, ["--import", "tsx", join(import.meta.dirname, "..", "src", "index.ts")], {
      cwd: join(import.meta.dirname, ".."),
      env: {
        ...process.env,
        DATABASE_URL: "postgresql://postgres:password@localhost:5432/sahm_does_not_exist",
        PORT: String(port),
        JWT_SECRET: "f3a81c07d9e2b45a6708cfd1e2934ab5",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (c) => (stderr += String(c)));
    try {
      const root = `http://127.0.0.1:${port}`;
      const deadline = Date.now() + 30_000;
      for (;;) {
        if (Date.now() > deadline) throw new Error(`child never came up. stderr: ${stderr.slice(0, 400)}`);
        try {
          if ((await fetch(`${root}/api/healthz`)).ok) break;
        } catch {
          /* not listening yet */
        }
        await new Promise((r) => setTimeout(r, 400));
      }

      const probes: Array<[string, string, unknown]> = [
        ["POST", "/api/auth/login", { email: "ops@sahm.test", password: PASSWORD }],
        ["GET", `/api/reports/status?ids=${randomUUID()}`, undefined],
        ["GET", `/api/reports/${randomUUID()}`, undefined],
        ["POST", "/api/reports", report()],
        ["GET", "/api/reports", undefined],
        ["GET", "/api/audit-log", undefined],
        ["GET", "/api/dashboard/summary", undefined],
      ];
      for (const [method, path, body] of probes) {
        const res = await fetch(root + path, {
          method,
          headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        const text = await res.text();
        assert.equal(res.status, 500, `${method} ${path} did not fail cleanly`);
        assert.ok(!/sahm_does_not_exist|at async|\/workspace/.test(text), `${method} ${path} leaked internals: ${text}`);
        assert.equal(child.exitCode, null, `the process died while serving ${method} ${path}`);
      }
      assert.ok((await fetch(`${root}/api/healthz`)).ok, "the process stopped answering after the failures");
      assert.equal(child.exitCode, null, "the process exited during the run");
    } finally {
      child.kill("SIGKILL");
    }
  });
});
