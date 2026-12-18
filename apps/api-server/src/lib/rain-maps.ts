import type { RainFrame, RainMaps } from "@sahm/api-zod";

const SOURCE = process.env.RAINVIEWER_URL ?? "https://api.rainviewer.com/public/weather-maps.json";
const PATH = /^\/v2\/(?:radar|satellite)\/[A-Za-z0-9_-]{4,80}$/;
const MAX_FRAMES = 48;
const FRESH_MS = 2 * 60 * 1000;
const STALE_MS = 30 * 60 * 1000;

export class RainError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function readFrames(value: unknown, product: "radar" | "satellite"): Array<{ time: number; path: string }> {
  if (!Array.isArray(value)) return [];
  const prefix = product === "radar" ? "/v2/radar/" : "/v2/satellite/";
  const frames: Array<{ time: number; path: string }> = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const time = (item as { time?: unknown }).time;
    const path = (item as { path?: unknown }).path;
    if (typeof time !== "number" || !Number.isFinite(time)) continue;
    if (typeof path !== "string" || !path.startsWith(prefix) || !PATH.test(path)) continue;
    frames.push({ time: Math.round(time), path });
  }
  frames.sort((a, b) => a.time - b.time);
  return frames.slice(0, MAX_FRAMES);
}

/** Keeps only RainViewer tile paths. A bad path never becomes a browser URL. */
export function parseRainMaps(payload: unknown): RainMaps {
  if (!payload || typeof payload !== "object") throw new RainError("Rain radar is unavailable.", 502);
  const doc = payload as { generated?: unknown; radar?: unknown; satellite?: unknown };
  const generated = typeof doc.generated === "number" && Number.isFinite(doc.generated) ? Math.round(doc.generated) : 0;
  const radar = doc.radar && typeof doc.radar === "object" ? (doc.radar as { past?: unknown; nowcast?: unknown }) : {};
  const past: RainFrame[] = readFrames(radar.past, "radar").map((frame) => ({ ...frame, kind: "past" }));
  const forecast: RainFrame[] = readFrames(radar.nowcast, "radar").map((frame) => ({ ...frame, kind: "forecast" }));
  const satellite = doc.satellite && typeof doc.satellite === "object" ? (doc.satellite as { infrared?: unknown }).infrared : undefined;
  const frames = [...past, ...forecast].sort((a, b) => a.time - b.time).slice(0, MAX_FRAMES);
  return { generated, frames, clouds: readFrames(satellite, "satellite") };
}

let cache: { at: number; value: RainMaps } | null = null;

/** Test helper — drops the in-memory RainViewer catalog cache. */
export function clearRainMapsCache() {
  cache = null;
}

/** Radar and infrared frames from RainViewer. The free index is the last two hours, plus forecast and cloud frames when the feed includes them. */
export async function rainMaps(): Promise<RainMaps> {
  if (cache && Date.now() - cache.at < FRESH_MS) return cache.value;
  try {
    const response = await fetch(SOURCE, {
      headers: { Accept: "application/json", "User-Agent": "sahm-responder/1.0 (rain radar)" },
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) throw new RainError("Rain radar is unavailable.", 502);
    const value = parseRainMaps(await response.json());
    cache = { at: Date.now(), value };
    return value;
  } catch (error) {
    if (cache && Date.now() - cache.at < STALE_MS) return cache.value;
    if (error instanceof RainError) throw error;
    throw new RainError("Rain radar is unavailable.", 502);
  }
}
