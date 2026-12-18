import type { HazardType } from "@sahm/api-zod";
import * as C from "../config";
import { formatThousandths, formatWind, rainRateThousandthsPerHour, rainWindowMinutes } from "./weatherBands";

export interface WeatherContext {
  label: string;
  escalation: number;
  /** false when the feed could not be reached (then a small precautionary bump applies). */
  available: boolean;
}

type Fetcher = typeof fetch;
const CACHE_TTL_MS = 10 * 60 * 1000;
/** Cached readings only. The sentence is formatted on the way out, the same way for every hazard. */
const cache = new Map<string, { at: number; rain: number; wind: number }>();

export const WEATHER_UNAVAILABLE_LABEL = "Weather: data unavailable (precaution)";

export type WeatherLevel = "normal" | "strong" | "severe";

const LEVEL_RANK: Record<WeatherLevel, number> = { normal: 0, strong: 1, severe: 2 };
/** Thousandths keep 1.9 mm and 12.5 mm on the declared side of 7.6 and 50. */
const THOUSANDTHS = 1000;

export function clearWeatherCache() {
  cache.clear();
}

function thousandths(value: number): number {
  return Math.round(value * THOUSANDTHS);
}

export { rainRateThousandthsPerHour, formatThousandths };

export function classifyRain(rainMm: number): WeatherLevel {
  const rate = rainRateThousandthsPerHour(rainMm);
  if (rate > thousandths(C.WEATHER_RAIN_SEVERE_MM_PER_H)) return "severe";
  if (rate >= thousandths(C.WEATHER_RAIN_STRONG_MM_PER_H)) return "strong";
  return "normal";
}

export function classifyWind(windKmh: number): WeatherLevel {
  const wind = thousandths(windKmh);
  if (wind >= thousandths(C.WEATHER_WIND_SEVERE_KMH)) return "severe";
  if (wind >= thousandths(C.WEATHER_WIND_STRONG_KMH)) return "strong";
  return "normal";
}

export function combineLevel(rain: WeatherLevel, wind: WeatherLevel): WeatherLevel {
  return LEVEL_RANK[rain] >= LEVEL_RANK[wind] ? rain : wind;
}

export function pointsForLevel(level: WeatherLevel): number {
  if (level === "severe") return C.WEATHER_SEVERE_POINTS;
  if (level === "strong") return C.WEATHER_STRONG_POINTS;
  return C.WEATHER_NORMAL_POINTS;
}

/** Stored label. Points are not included; the explanation adds them. */
export function weatherReadingLabel(level: WeatherLevel, rainMm: number, windKmh: number): string {
  const rain = rainMm.toFixed(1);
  const rate = formatThousandths(rainRateThousandthsPerHour(rainMm));
  return `Weather: ${level}: ${rain} mm rain (last ${rainWindowMinutes()} min, about ${rate} mm/h), wind ${formatWind(windKmh)} km/h`;
}

/** Same points and the same sentence for every hazard. The reading is formatted on the way out. */
export function formatWeather(hazardType: HazardType, rain: number, wind: number): WeatherContext {
  void hazardType;
  const level = combineLevel(classifyRain(rain), classifyWind(wind));
  return { label: weatherReadingLabel(level, rain, wind), escalation: pointsForLevel(level), available: true };
}

export async function getWeatherContext(
  latitude: number | null,
  longitude: number | null,
  hazardType: HazardType,
  fetcher: Fetcher = fetch,
): Promise<WeatherContext> {
  if (latitude === null || longitude === null) {
    return { label: "No location — weather not checked", escalation: 0, available: true };
  }
  // ~11 km grid: nearby reports share one upstream call and the API isn't hammered during a storm.
  const key = `${latitude.toFixed(1)},${longitude.toFixed(1)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return formatWeather(hazardType, hit.rain, hit.wind);

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=precipitation,wind_speed_10m&timezone=auto`;
    const response = await fetcher(url, { signal: AbortSignal.timeout(1500) });
    if (!response.ok) throw new Error(`Open-Meteo ${response.status}`);
    const payload = (await response.json()) as { current?: { precipitation?: unknown; wind_speed_10m?: unknown } };
    const rain: unknown = payload.current?.precipitation;
    const wind: unknown = payload.current?.wind_speed_10m;
    // A missing or malformed reading is not "calm weather": treat the whole context as unavailable.
    if (typeof rain !== "number" || !Number.isFinite(rain) || typeof wind !== "number" || !Number.isFinite(wind)) {
      throw new Error("Open-Meteo payload missing precipitation or wind_speed_10m");
    }
    cache.set(key, { at: Date.now(), rain, wind });
    return formatWeather(hazardType, rain, wind);
  } catch {
    // Not cached: retry on the next report. Never mark a failed read as available, and never store it as 0.
    return { label: WEATHER_UNAVAILABLE_LABEL, escalation: C.WEATHER_UNAVAILABLE_ESCALATION, available: false };
  }
}
