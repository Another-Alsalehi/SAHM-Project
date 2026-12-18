/**
 * Citizen map-picker tiles. The phone asks this process; this process asks OSM.
 * The upstream host is a constant. z/x/y are integers already range-checked.
 */

export const OSM_TILE_HOST = "https://tile.openstreetmap.org";
export const OSM_TILE_USER_AGENT = "SAHM-prototype/1.0 (educational disaster-reporting prototype)";
export const OSM_TILE_TIMEOUT_MS = 5_000;
export const OSM_TILE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
/** Hard cap on distinct tiles held in memory. Oldest insertion is evicted. */
export const OSM_TILE_CACHE_MAX = 256;
export const OSM_TILE_MAX_Z = 19;
export const TILE_UNAVAILABLE = "Map tiles are unavailable.";

export class OsmTileError extends Error {
  constructor(readonly status: number = 502) {
    super(TILE_UNAVAILABLE);
  }
}

type CacheEntry = { at: number; bytes: Buffer };

const cache = new Map<string, CacheEntry>();

export function clearOsmTileCache() {
  cache.clear();
}

export function osmTileCacheSize(): number {
  return cache.size;
}

export function osmTileCacheHas(z: number, x: number, y: number): boolean {
  return cache.has(tileKey(z, x, y));
}

function tileKey(z: number, x: number, y: number): string {
  return `${z}/${x}/${y}`;
}

/** Whole non-negative integer from a path segment. Rejects signs, decimals, empties, and leading zeros other than 0. */
export function parseTileCoord(raw: string): number | null {
  if (typeof raw !== "string" || !/^(0|[1-9][0-9]*)$/.test(raw)) return null;
  if (raw.length > 10) return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || !Number.isSafeInteger(n)) return null;
  return n;
}

export function parseTileParams(zRaw: string, xRaw: string, yRaw: string): { z: number; x: number; y: number } | null {
  const z = parseTileCoord(zRaw);
  const x = parseTileCoord(xRaw);
  const y = parseTileCoord(yRaw);
  if (z === null || x === null || y === null) return null;
  if (z > OSM_TILE_MAX_Z) return null;
  const max = 2 ** z - 1;
  if (x > max || y > max) return null;
  return { z, x, y };
}

/** Host is a constant. Path uses only already-validated integers. */
export function osmTileUrl(z: number, x: number, y: number): string {
  return `${OSM_TILE_HOST}/${z}/${x}/${y}.png`;
}

function evictOldestUntilRoom() {
  while (cache.size >= OSM_TILE_CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export async function fetchOsmTile(z: number, x: number, y: number): Promise<Buffer> {
  const key = tileKey(z, x, y);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < OSM_TILE_CACHE_TTL_MS) return hit.bytes;

  const url = osmTileUrl(z, x, y);
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Accept: "image/png", "User-Agent": OSM_TILE_USER_AGENT },
      signal: AbortSignal.timeout(OSM_TILE_TIMEOUT_MS),
    });
  } catch {
    throw new OsmTileError(502);
  }
  if (!response.ok) throw new OsmTileError(502);
  const type = response.headers.get("content-type") ?? "";
  if (!type.toLowerCase().includes("image/png")) throw new OsmTileError(502);

  let bytes: Buffer;
  try {
    bytes = Buffer.from(await response.arrayBuffer());
  } catch {
    throw new OsmTileError(502);
  }
  if (bytes.length === 0) throw new OsmTileError(502);

  if (!cache.has(key)) evictOldestUntilRoom();
  cache.set(key, { at: Date.now(), bytes });
  return bytes;
}
