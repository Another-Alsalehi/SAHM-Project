import type { WeatherOutlook, WeatherOutlookDay, WeatherOutlookHour, WeatherOutlookQuery } from "@sahm/api-zod";

const OPEN_METEO = "https://api.open-meteo.com/v1/forecast";
const CACHE_MS = 10 * 60 * 1000;
const FETCH_MS = 8_000;
const MAX_HOURS = 12;
const MAX_DAYS = 6;

/** Hard cap on distinct rounded locations held in memory. */
export const OUTLOOK_CACHE_MAX = 60;

const CLIENT_UNAVAILABLE = "Weather outlook is unavailable.";

export class WeatherOutlookError extends Error {
  constructor(readonly status: number = 502) {
    super(CLIENT_UNAVAILABLE);
  }
}

/** Round to 2 decimals before cache key, URL, or response. */
export function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

export function outlookCacheKey(lat: number, lng: number): string {
  return `${roundCoord(lat).toFixed(2)},${roundCoord(lng).toFixed(2)}`;
}

/** Finite number or null — never substitute 0 for a missing field. */
export function numOrNull(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}

function stringOrNull(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  return value;
}

/** Build the Open-Meteo URL only from already-validated, rounded coordinates. */
export function outlookUrl(lat: number, lng: number): string {
  const latitude = roundCoord(lat);
  const longitude = roundCoord(lng);
  const params = new URLSearchParams({
    latitude: latitude.toFixed(2),
    longitude: longitude.toFixed(2),
    current: "temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m",
    hourly: "temperature_2m,weather_code,precipitation_probability",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
    timezone: "auto",
    wind_speed_unit: "kmh",
    forecast_days: String(MAX_DAYS),
  });
  return `${OPEN_METEO}?${params.toString()}`;
}

/**
 * Keep the next 12 hourly steps at or after `now`, and at most 6 daily rows.
 * Missing or invalid entries become null fields; invalid rows are skipped.
 */
export function parseOutlook(
  payload: unknown,
  lat: number,
  lng: number,
  now: Date = new Date(),
): WeatherOutlook {
  if (!payload || typeof payload !== "object") throw new WeatherOutlookError(502);
  const body = payload as {
    current?: Record<string, unknown>;
    hourly?: { time?: unknown; temperature_2m?: unknown; weather_code?: unknown; precipitation_probability?: unknown };
    daily?: {
      time?: unknown;
      weather_code?: unknown;
      temperature_2m_max?: unknown;
      temperature_2m_min?: unknown;
      precipitation_probability_max?: unknown;
    };
  };

  const current = body.current ?? {};
  const hours: WeatherOutlookHour[] = [];
  const hourlyTimes = Array.isArray(body.hourly?.time) ? body.hourly!.time! : [];
  const hourlyTemp = Array.isArray(body.hourly?.temperature_2m) ? body.hourly!.temperature_2m! : [];
  const hourlyCode = Array.isArray(body.hourly?.weather_code) ? body.hourly!.weather_code! : [];
  const hourlyPrecip = Array.isArray(body.hourly?.precipitation_probability) ? body.hourly!.precipitation_probability! : [];
  const nowMs = now.getTime();

  for (let i = 0; i < hourlyTimes.length && hours.length < MAX_HOURS; i += 1) {
    const time = stringOrNull(hourlyTimes[i]);
    if (!time) continue;
    const at = Date.parse(time);
    if (!Number.isFinite(at) || at < nowMs - 60_000) continue;
    hours.push({
      time,
      temperatureC: numOrNull(hourlyTemp[i]),
      weatherCode: numOrNull(hourlyCode[i]),
      precipProbabilityPct: numOrNull(hourlyPrecip[i]),
    });
  }

  const days: WeatherOutlookDay[] = [];
  const dailyTimes = Array.isArray(body.daily?.time) ? body.daily!.time! : [];
  const dailyCode = Array.isArray(body.daily?.weather_code) ? body.daily!.weather_code! : [];
  const dailyMax = Array.isArray(body.daily?.temperature_2m_max) ? body.daily!.temperature_2m_max! : [];
  const dailyMin = Array.isArray(body.daily?.temperature_2m_min) ? body.daily!.temperature_2m_min! : [];
  const dailyPrecip = Array.isArray(body.daily?.precipitation_probability_max) ? body.daily!.precipitation_probability_max! : [];

  for (let i = 0; i < dailyTimes.length && days.length < MAX_DAYS; i += 1) {
    const date = stringOrNull(dailyTimes[i]);
    if (!date) continue;
    days.push({
      date,
      weatherCode: numOrNull(dailyCode[i]),
      tempMaxC: numOrNull(dailyMax[i]),
      tempMinC: numOrNull(dailyMin[i]),
      precipProbabilityPct: numOrNull(dailyPrecip[i]),
    });
  }

  return {
    lat: roundCoord(lat),
    lng: roundCoord(lng),
    current: {
      temperatureC: numOrNull(current.temperature_2m),
      feelsLikeC: numOrNull(current.apparent_temperature),
      weatherCode: numOrNull(current.weather_code),
      windKmh: numOrNull(current.wind_speed_10m),
      humidityPct: numOrNull(current.relative_humidity_2m),
    },
    hours,
    days,
  };
}

/**
 * LRU by access/write: Map insertion order; on hit we re-insert so the key moves to the end.
 * When full, the oldest key (first in iteration order) is evicted before a new key is stored.
 * The cache never grows past OUTLOOK_CACHE_MAX.
 */
const cache = new Map<string, { at: number; value: WeatherOutlook }>();

/** Clearable for tests. */
export function clearOutlookCache() {
  cache.clear();
}

export function outlookCacheSize(): number {
  return cache.size;
}

export function outlookCacheHas(key: string): boolean {
  return cache.has(key);
}

function touchCache(key: string, entry: { at: number; value: WeatherOutlook }) {
  cache.delete(key);
  cache.set(key, entry);
}

function evictOldestUntilRoom() {
  while (cache.size >= OUTLOOK_CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export async function fetchWeatherOutlook(query: WeatherOutlookQuery): Promise<WeatherOutlook> {
  const lat = roundCoord(query.lat);
  const lng = roundCoord(query.lng);
  const key = outlookCacheKey(lat, lng);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) {
    touchCache(key, hit);
    return hit.value;
  }

  const url = outlookUrl(lat, lng);
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { "User-Agent": "sahm-responder/1.0 (weather outlook)" },
      signal: AbortSignal.timeout(FETCH_MS),
    });
  } catch (error) {
    console.error("weather outlook upstream fetch failed", error);
    throw new WeatherOutlookError(502);
  }
  if (!response.ok) {
    console.error("weather outlook upstream status", response.status);
    throw new WeatherOutlookError(502);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    console.error("weather outlook upstream body unreadable", error);
    throw new WeatherOutlookError(502);
  }
  const value = parseOutlook(payload, lat, lng);
  if (!cache.has(key)) evictOldestUntilRoom();
  touchCache(key, { at: Date.now(), value });
  return value;
}
