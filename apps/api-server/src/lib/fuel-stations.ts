import type { FuelStation, FuelStationQuery, FuelStations } from "@sahm/api-zod";

const ENDPOINTS = [
  process.env.OVERPASS_URL,
  "https://overpass.openstreetmap.fr/api/interpreter",
  "https://overpass-api.de/api/interpreter",
].filter((url): url is string => Boolean(url));

const MAX_STATIONS = 300;
const CACHE_MS = 10 * 60 * 1000;

export class FuelStationError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function clipLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, 80);
  return trimmed || null;
}

/** Reads an Overpass `out center` document into fuel-station points. Names stay short and are never trusted as markup. */
export function parseFuelOverpass(payload: unknown): FuelStations {
  if (!payload || typeof payload !== "object") throw new FuelStationError("Fuel station data is unavailable.", 502);
  const elements = (payload as { elements?: unknown }).elements;
  if (!Array.isArray(elements)) throw new FuelStationError("Fuel station data is unavailable.", 502);
  const stations: FuelStation[] = [];
  for (const element of elements) {
    if (!element || typeof element !== "object") continue;
    const row = element as {
      type?: string;
      id?: number;
      lat?: number;
      lon?: number;
      center?: { lat?: number; lon?: number };
      tags?: { amenity?: string; name?: string; brand?: string; operator?: string };
    };
    if (typeof row.id !== "number" || !Number.isFinite(row.id)) continue;
    if (row.tags?.amenity !== "fuel") continue;
    let lat: number | undefined;
    let lng: number | undefined;
    if (row.type === "node") {
      lat = row.lat;
      lng = row.lon;
    } else if (row.type === "way") {
      lat = row.center?.lat;
      lng = row.center?.lon;
    } else continue;
    if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    stations.push({
      id: row.id,
      name: clipLabel(row.tags?.name),
      lat,
      lng,
      brand: clipLabel(row.tags?.brand) ?? clipLabel(row.tags?.operator),
    });
    if (stations.length >= MAX_STATIONS) break;
  }
  return { stations };
}

function queryFor(box: FuelStationQuery): string {
  const south = box.south.toFixed(5);
  const west = box.west.toFixed(5);
  const north = box.north.toFixed(5);
  const east = box.east.toFixed(5);
  return `[out:json][timeout:20];(node["amenity"="fuel"](${south},${west},${north},${east});way["amenity"="fuel"](${south},${west},${north},${east}););out center;`;
}

const cache = new Map<string, { at: number; value: FuelStations }>();

function cacheKey(box: FuelStationQuery): string {
  return [box.south, box.west, box.north, box.east].map((n) => n.toFixed(3)).join(",");
}

async function ask(endpoint: string, query: string): Promise<unknown> {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
      "User-Agent": "sahm-responder/1.0 (fuel stations)",
    },
    body: new URLSearchParams({ data: query }),
    signal: AbortSignal.timeout(22_000),
  });
  if (response.status === 429 || response.status === 504) throw new FuelStationError("Fuel station data is busy. Try again.", 503);
  if (!response.ok) throw new FuelStationError("Fuel station data is unavailable.", 502);
  return response.json();
}

/** Fuel stations already mapped in OpenStreetMap, for the rectangle the map is showing. Information only. */
export async function fuelStations(box: FuelStationQuery): Promise<FuelStations> {
  const key = cacheKey(box);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const query = queryFor(box);
  let last: unknown;
  for (const endpoint of ENDPOINTS) {
    try {
      const payload = await ask(endpoint, query);
      const value = parseFuelOverpass(payload);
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
  if (last instanceof FuelStationError) throw last;
  throw new FuelStationError("Fuel station data is unavailable.", 502);
}
