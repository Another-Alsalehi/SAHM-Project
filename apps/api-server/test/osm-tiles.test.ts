/**
 * Citizen map tiles: public GET, fixed OSM host, mocked fetch (no real network).
 */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  OSM_TILE_CACHE_MAX,
  OSM_TILE_HOST,
  OSM_TILE_USER_AGENT,
  OsmTileError,
  TILE_UNAVAILABLE,
  clearOsmTileCache,
  fetchOsmTile,
  osmTileCacheHas,
  osmTileCacheSize,
  osmTileUrl,
  parseTileCoord,
  parseTileParams,
} from "../src/lib/osm-tiles";

process.env.DATABASE_URL ??= "postgresql://postgres:password@localhost:5432/sahm_test";
process.env.JWT_SECRET = "tile-limit-secret-0123456789abcdef0123";
process.env.TRUST_PROXY = "1";

const { default: app } = await import("../src/app");
const { OSM_TILE_LIMIT, resetOsmTileLimiter } = await import("../src/lib/limits");

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);

function pngResponse(): Response {
  return new Response(PNG, { status: 200, headers: { "content-type": "image/png" } });
}

describe("tile path validation", () => {
  it("accepts z=0 (the single world tile)", () => {
    assert.deepEqual(parseTileParams("0", "0", "0"), { z: 0, x: 0, y: 0 });
  });

  it("accepts z=19 at the max x/y for that zoom", () => {
    const max = 2 ** 19 - 1;
    assert.deepEqual(parseTileParams("19", String(max), "0"), { z: 19, x: max, y: 0 });
  });

  it("rejects z=20", () => {
    assert.equal(parseTileParams("20", "0", "0"), null);
  });

  it("rejects a negative coordinate", () => {
    assert.equal(parseTileCoord("-1"), null);
    assert.equal(parseTileParams("-1", "0", "0"), null);
    assert.equal(parseTileParams("1", "-1", "0"), null);
  });

  it("rejects a non-integer coordinate", () => {
    assert.equal(parseTileCoord("1.5"), null);
    assert.equal(parseTileCoord("abc"), null);
    assert.equal(parseTileCoord(""), null);
    assert.equal(parseTileCoord("01"), null);
    assert.equal(parseTileParams("1", "0.2", "0"), null);
  });

  it("rejects x (and y) outside 0..2^z-1", () => {
    assert.equal(parseTileParams("1", "2", "0"), null);
    assert.equal(parseTileParams("0", "1", "0"), null);
    assert.equal(parseTileParams("2", "0", "4"), null);
  });
});

describe("upstream host is not user-controllable", () => {
  it("builds only https://tile.openstreetmap.org/{z}/{x}/{y}.png from validated integers", () => {
    assert.equal(osmTileUrl(1, 0, 0), "https://tile.openstreetmap.org/1/0/0.png");
    assert.equal(osmTileUrl(0, 0, 0), `${OSM_TILE_HOST}/0/0/0.png`);
    assert.equal(osmTileUrl(3, 4, 5).startsWith(`${OSM_TILE_HOST}/`), true);
    assert.equal(osmTileUrl(3, 4, 5).includes("evil"), false);
    assert.equal(OSM_TILE_HOST, "https://tile.openstreetmap.org");
  });
});

describe("fetchOsmTile cache and generic 502", () => {
  const realFetch = globalThis.fetch;
  let fetches: string[] = [];

  beforeEach(() => {
    clearOsmTileCache();
    fetches = [];
  });

  after(() => {
    globalThis.fetch = realFetch;
    clearOsmTileCache();
  });

  it("a cache hit does not call upstream twice", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      fetches.push(String(input instanceof Request ? input.url : input));
      return pngResponse();
    }) as typeof fetch;

    const first = await fetchOsmTile(1, 0, 0);
    const second = await fetchOsmTile(1, 0, 0);
    assert.equal(fetches.length, 1);
    assert.equal(fetches[0], "https://tile.openstreetmap.org/1/0/0.png");
    assert.deepEqual(first, second);
    assert.equal(osmTileCacheHas(1, 0, 0), true);
    assert.equal(osmTileCacheSize(), 1);
  });

  it("upstream failure is a generic 502 with no leaked body", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ reason: "SECRET_UPSTREAM_DETAIL_xyz" }), {
        status: 503,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;

    await assert.rejects(
      () => fetchOsmTile(2, 1, 1),
      (error: unknown) => {
        assert.ok(error instanceof OsmTileError);
        assert.equal(error.status, 502);
        assert.equal(error.message, TILE_UNAVAILABLE);
        assert.ok(!error.message.includes("SECRET"));
        assert.ok(!JSON.stringify(error).includes("SECRET_UPSTREAM_DETAIL"));
        return true;
      },
    );
  });

  it("evicts the oldest tile when the cache is full", async () => {
    let n = 0;
    globalThis.fetch = (async () => {
      n += 1;
      return pngResponse();
    }) as typeof fetch;

    assert.equal(OSM_TILE_CACHE_MAX, 256);
    for (let i = 0; i < OSM_TILE_CACHE_MAX; i += 1) {
      await fetchOsmTile(8, i, 0);
    }
    assert.equal(osmTileCacheSize(), OSM_TILE_CACHE_MAX);
    assert.equal(osmTileCacheHas(8, 0, 0), true);

    await fetchOsmTile(8, OSM_TILE_CACHE_MAX, 0);
    assert.equal(osmTileCacheSize(), OSM_TILE_CACHE_MAX);
    assert.equal(osmTileCacheHas(8, 0, 0), false, "oldest insertion must be evicted");
    assert.equal(osmTileCacheHas(8, OSM_TILE_CACHE_MAX, 0), true);
    assert.equal(n, OSM_TILE_CACHE_MAX + 1);
  });
});

describe("GET /api/tiles", () => {
  const realFetch = globalThis.fetch;
  let server: Server;
  let base: string;
  let fetchUrls: string[] = [];
  let fetchHeaders: HeadersInit | undefined;
  let upstream: "png" | "secret" | "throw" = "png";

  const get = (path: string, ip = "198.51.100.80") =>
    fetch(`${base}${path}`, { headers: { "x-forwarded-for": ip } });

  before(async () => {
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  beforeEach(async () => {
    clearOsmTileCache();
    await resetOsmTileLimiter();
    fetchUrls = [];
    fetchHeaders = undefined;
    upstream = "png";
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith(base)) return realFetch(input as RequestInfo, init);
      fetchUrls.push(url);
      fetchHeaders = init?.headers;
      if (upstream === "throw") throw new Error("SECRET_UPSTREAM_STACK");
      if (upstream === "secret") {
        return new Response("SECRET_UPSTREAM_DETAIL_xyz", { status: 500, headers: { "content-type": "text/plain" } });
      }
      return pngResponse();
    }) as typeof fetch;
  });

  after(async () => {
    globalThis.fetch = realFetch;
    clearOsmTileCache();
    server.close();
  });

  it("returns image/png with nosniff and Cache-Control, and fetch uses the fixed host and SAHM User-Agent", async () => {
    const res = await get("/api/tiles/1/0/0.png");
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /image\/png/);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.match(res.headers.get("cache-control") ?? "", /max-age=86400/);
    assert.deepEqual(fetchUrls, ["https://tile.openstreetmap.org/1/0/0.png"]);
    const headers = new Headers(fetchHeaders);
    assert.equal(headers.get("user-agent"), OSM_TILE_USER_AGENT);
    assert.match(OSM_TILE_USER_AGENT, /SAHM-prototype/);
  });

  it("rejects an invalid path with 400 and a generic body", async () => {
    const res = await get("/api/tiles/20/0/0.png");
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: "Invalid request" });
    assert.equal(fetchUrls.length, 0);
  });

  it("a query string cannot change the upstream host", async () => {
    const res = await get("/api/tiles/1/0/1.png?host=evil.example&url=https://evil.example/t.png");
    assert.equal(res.status, 200);
    assert.deepEqual(fetchUrls, ["https://tile.openstreetmap.org/1/0/1.png"]);
  });

  it("upstream failure answers generic 502 with no leaked detail", async () => {
    upstream = "secret";
    const res = await get("/api/tiles/3/1/2.png");
    assert.equal(res.status, 502);
    const body = await res.text();
    assert.equal(body, JSON.stringify({ error: TILE_UNAVAILABLE }));
    assert.equal(body.includes("SECRET"), false);
    assert.equal(body.includes("500"), false);
  });

  it("a thrown upstream error is still a generic 502", async () => {
    upstream = "throw";
    const res = await get("/api/tiles/3/2/1.png");
    assert.equal(res.status, 502);
    const body = await res.text();
    assert.equal(body.includes("SECRET_UPSTREAM_STACK"), false);
    assert.deepEqual(JSON.parse(body), { error: TILE_UNAVAILABLE });
  });

  it("the rate limit answers 429 after 300 requests from one IP", async () => {
    const ip = "198.51.100.81";
    const statuses: number[] = [];
    for (let i = 0; i < OSM_TILE_LIMIT; i += 1) {
      statuses.push((await get("/api/tiles/4/0/0.png", ip)).status);
    }
    assert.ok(statuses.every((s) => s === 200), "every request up to the limit is served");
    const blocked = await get("/api/tiles/4/0/0.png", ip);
    assert.equal(blocked.status, 429);
    assert.deepEqual(await blocked.json(), { error: "Too many map tile requests. Try again in a minute." });
    assert.equal((await get("/api/tiles/4/0/0.png", "198.51.100.82")).status, 200, "another IP is not blocked");
  });
});
