import type { WadiLine, WadiLines, WadiQuery } from "@sahm/api-zod";

const ENDPOINTS = [
  process.env.OVERPASS_URL,
  "https://overpass.openstreetmap.fr/api/interpreter",
  "https://overpass-api.de/api/interpreter",
].filter((url): url is string => Boolean(url));

const MAX_LINES = 300;
const MAX_POINTS = 80;
const CACHE_MS = 10 * 60 * 1000;

export class WadiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** Keeps both ends and spreads the remaining points along the channel. */
export function sampleLine(points: [number, number][], max: number): [number, number][] {
  if (points.length <= max) return points;
  const sampled: [number, number][] = [];
  const step = (points.length - 1) / (max - 1);
  for (let index = 0; index < max; index += 1) sampled.push(points[Math.round(index * step)]!);
  return sampled;
}

/** Reads an Overpass `out geom` document into channel lines. Names stay short and are never trusted as markup. */
export function parseOverpass(payload: unknown): WadiLines {
  if (!payload || typeof payload !== "object") throw new WadiError("Channel data is unavailable.", 502);
  const elements = (payload as { elements?: unknown }).elements;
  if (!Array.isArray(elements)) throw new WadiError("Channel data is unavailable.", 502);
  const lines: Array<{ span: number; line: WadiLine }> = [];
  for (const element of elements) {
    if (!element || typeof element !== "object") continue;
    const way = element as { type?: string; id?: number; tags?: { waterway?: string; name?: string }; geometry?: Array<{ lat?: number; lon?: number }> };
    if (way.type !== "way" || typeof way.id !== "number" || !Array.isArray(way.geometry)) continue;
    const points: [number, number][] = [];
    for (const node of way.geometry) {
      if (typeof node?.lat !== "number" || typeof node?.lon !== "number" || !Number.isFinite(node.lat) || !Number.isFinite(node.lon)) continue;
      points.push([node.lat, node.lon]);
    }
    if (points.length < 2) continue;
    const name = typeof way.tags?.name === "string" ? way.tags.name.trim().slice(0, 80) : "";
    lines.push({
      span: points.length,
      line: {
        id: way.id,
        name: name || null,
        kind: typeof way.tags?.waterway === "string" ? way.tags.waterway.slice(0, 24) : "waterway",
        points: sampleLine(points, MAX_POINTS),
      },
    });
  }
  lines.sort((a, b) => b.span - a.span);
  return { lines: lines.slice(0, MAX_LINES).map((entry) => entry.line) };
}

function queryFor(box: WadiQuery): string {
  const south = box.south.toFixed(5);
  const west = box.west.toFixed(5);
  const north = box.north.toFixed(5);
  const east = box.east.toFixed(5);
  return `[out:json][timeout:20];way["waterway"~"^(river|stream|wadi|drain|ditch|canal|floodway)$"](${south},${west},${north},${east});out geom;`;
}

const cache = new Map<string, { at: number; value: WadiLines }>();

function cacheKey(box: WadiQuery): string {
  return [box.south, box.west, box.north, box.east].map((n) => n.toFixed(3)).join(",");
}

async function ask(endpoint: string, query: string): Promise<unknown> {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
      "User-Agent": "sahm-responder/1.0 (wadi channels)",
    },
    body: new URLSearchParams({ data: query }),
    signal: AbortSignal.timeout(22_000),
  });
  if (response.status === 429 || response.status === 504) throw new WadiError("Channel data is busy. Try again.", 503);
  if (!response.ok) throw new WadiError("Channel data is unavailable.", 502);
  return response.json();
}

/** Wadis, streams and drains already drawn in OpenStreetMap, for the rectangle the map is showing. */
export async function wadiLines(box: WadiQuery): Promise<WadiLines> {
  const key = cacheKey(box);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const query = queryFor(box);
  let last: unknown;
  for (const endpoint of ENDPOINTS) {
    try {
      const payload = await ask(endpoint, query);
      const value = parseOverpass(payload);
      cache.set(key, { at: Date.now(), value });
      if (cache.size > 40) {
        const oldest = cache.keys().next().value;
        if (oldest) cache.delete(oldest);
      }
      return value;
    } catch (error) {
      last = error;
    }
  }
  if (last instanceof WadiError) throw last;
  throw new WadiError("Channel data is unavailable.", 502);
}
