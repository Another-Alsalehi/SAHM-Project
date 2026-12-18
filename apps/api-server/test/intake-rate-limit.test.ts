/**
 * Public report intake is limited to 60 requests per minute per client IP.
 *
 * Requests carry an empty JSON object, so the route answers 400 before it would
 * touch the database or the weather feed. The limiter sits in front of the
 * validation and counts every request, which is exactly what is under test.
 * TRUST_PROXY=1 lets each test pick its own bucket through X-Forwarded-For.
 */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";

process.env.DATABASE_URL ??= "postgresql://postgres:password@localhost:5432/sahm_test";
process.env.JWT_SECRET = "intake-limit-secret-0123456789abcdef0123";
process.env.TRUST_PROXY = "1";

const { default: app } = await import("../src/app");
const { resetReportIntakeLimiter } = await import("../src/lib/limits");

const LIMIT = 60;

describe("report intake rate limit", () => {
  let server: Server;
  let base: string;

  const post = (ip: string) =>
    fetch(`${base}/api/reports`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip },
      body: "{}",
    });

  const fill = async (ip: string, count: number) => {
    const statuses: number[] = [];
    for (let i = 0; i < count; i++) statuses.push((await post(ip)).status);
    return statuses;
  };

  before(async () => {
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  beforeEach(async () => {
    await resetReportIntakeLimiter();
  });

  after(async () => {
    server.close();
    const { pool } = await import("@sahm/db");
    await pool.end();
  });

  it("the 60th request is let through and the 61st is 429 with Retry-After and the stable message", async () => {
    const statuses = await fill("198.51.100.1", LIMIT);
    assert.deepEqual(statuses, Array(LIMIT).fill(400), "every request up to the limit reaches the route");

    const blocked = await post("198.51.100.1");
    assert.equal(blocked.status, 429);
    const retryAfter = Number(blocked.headers.get("retry-after"));
    assert.ok(Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 60, `Retry-After was ${blocked.headers.get("retry-after")}`);
    assert.deepEqual(await blocked.json(), { error: "Too many reports from this network. Try again in a minute." });
  });

  it("the limit is per IP: one blocked network does not block another", async () => {
    await fill("198.51.100.2", LIMIT);
    assert.equal((await post("198.51.100.2")).status, 429);
    assert.equal((await post("198.51.100.3")).status, 400);
  });

  it("a blocked IP stays blocked until the window is reset, then is accepted again", async () => {
    await fill("198.51.100.4", LIMIT);
    assert.equal((await post("198.51.100.4")).status, 429);
    assert.equal((await post("198.51.100.4")).status, 429, "still blocked on the next try");

    await resetReportIntakeLimiter();

    assert.equal((await post("198.51.100.4")).status, 400, "first request of a new window reaches the route");
  });

  it("after a reset the full 60-request budget is available again, not just one request", async () => {
    await fill("198.51.100.5", LIMIT + 5);
    await resetReportIntakeLimiter();
    const statuses = await fill("198.51.100.5", LIMIT);
    assert.deepEqual(statuses, Array(LIMIT).fill(400), "a full 60 requests fit in the new window");
    assert.equal((await post("198.51.100.5")).status, 429);
  });
});
