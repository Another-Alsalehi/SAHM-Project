/**
 * Every tunable number of the prioritisation / clustering model lives here so the
 * report can document it and the team can revise it after testing (proposal §3).
 */
import { SEVERE_WEATHER_POINTS, type Facility, type HazardType, type Priority } from "@sahm/api-zod";

export const CLUSTER_RADIUS_M = 500;
export const CLUSTER_WINDOW_MIN = 30;

// GPS accuracy bands / clustering tolerance (Meeting 3). Provisional — needs supervisor sign-off.
export const ACCURACY_HIGH_MAX_M = 20;
export const ACCURACY_MEDIUM_MAX_M = 100;
export const ACCURACY_TOLERANCE_CAP_M = 500;

export const HAZARD_WEIGHTS: Record<HazardType, number> = {
  flood: 45,
  storm: 42,
  landslide: 50,
  fire: 48,
  /** Provisional prototype value — pending supervisor confirmation. */
  medical: 55,
  other: 30,
};

/**
 * Weather points apply to every hazard type. Rain and wind are classed on their
 * own, then the higher level is used. The points are provisional.
 *
 * Open-Meteo `current.precipitation` is the sum over the preceding current
 * interval, not an hourly total and not a daily total. That interval is 900
 * seconds. RAIN_WINDOW_SECONDS matches it (defined in weatherBands.ts and
 * re-exported here so the dashboard wording module can use it without reading
 * process.env). Do not read `interval` from the response, and do not request
 * gusts or hourly data. The stored number stays the raw sum. The rate used
 * for the bands is rainMm * (SECONDS_PER_HOUR / RAIN_WINDOW_SECONDS).
 *
 * Rain rate (mm/h): normal < 7.6; strong 7.6–50 (lower edge inclusive); severe > 50.
 * Wind is instantaneous 10 m speed in km/h, not gusts:
 * normal < 50; strong 50 up to but not including 75; severe >= 75.
 */
export { RAIN_WINDOW_SECONDS, SECONDS_PER_HOUR } from "./lib/weatherBands";
export const WEATHER_RAIN_STRONG_MM_PER_H = 7.6;
export const WEATHER_RAIN_SEVERE_MM_PER_H = 50;
export const WEATHER_WIND_STRONG_KMH = 50;
export const WEATHER_WIND_SEVERE_KMH = 75;
export const WEATHER_NORMAL_POINTS = 0;
export const WEATHER_STRONG_POINTS = 8;
/** Severe band. The overview counts this and strong (`>= WEATHER_STRONG_POINTS`), not the unavailable precaution. */
export const WEATHER_SEVERE_POINTS = SEVERE_WEATHER_POINTS;
/** Applied for every hazard when the feed cannot be reached or the reading is missing or invalid. */
export const WEATHER_UNAVAILABLE_ESCALATION = 3;
/**
 * Older notes used a different sentence for these three. Scoring and wording
 * no longer treat them differently from fire, medical and other.
 */
export const WEATHER_CONFIRMS: readonly HazardType[] = ["flood", "storm", "landslide"];

/** battery <= LOW → +LOW_POINTS ; battery <= MID → +MID_POINTS. Unknown battery adds nothing. */
export const BATTERY_LOW = 15;
export const BATTERY_LOW_POINTS = 15;
export const BATTERY_MID = 30;
export const BATTERY_MID_POINTS = 8;

export const CLUSTER_POINTS_PER_EXTRA_REPORT = 5;
export const CLUSTER_MAX_POINTS = 15;
export const TEXT_POINTS_PER_SIGNAL = 5;
export const TEXT_MAX_POINTS = 10;
/**
 * Provisional prototype value — pending supervisor confirmation.
 * Added when the Arabic analysis contains the `injury` signal. Outside TEXT_MAX_POINTS.
 */
export const INJURY_TEXT_POINTS = 30;

/**
 * Nearest-facility distance is a priority factor (supervisor request, 2026-11-08;
 * it reverses the 2026-11-06 "information only" decision). Provisional weights.
 *
 * Distance is measured to the nearest facility of a RELEVANT kind for the hazard.
 */
export const FACILITY_KINDS_BY_HAZARD: Record<HazardType, readonly Facility["kind"][]> = {
  medical: ["hospital"],
  fire: ["civil-defence", "police"],
  flood: ["civil-defence", "police"],
  landslide: ["civil-defence", "police"],
  storm: ["civil-defence", "police"],
  other: ["hospital", "police", "civil-defence"],
};

/**
 * [minimum km (inclusive), points], farthest tier first. Provisional — pending supervisor confirmation.
 * under 5 km = 0; 5 up to <15 = +5; 15 up to <30 = +10; 30 km or more = +15.
 */
export const FACILITY_DISTANCE_TIERS: ReadonlyArray<readonly [number, number]> = [
  [30, 15],
  [15, 10],
  [5, 5],
];

export const PRIORITY_THRESHOLDS: ReadonlyArray<[number, Priority]> = [
  [80, "critical"],
  [60, "high"],
  [35, "medium"],
  [0, "low"],
];

/**
 * Sign-in lockout (security-audit.md §3.3 / limits table): 10 attempts per
 * 15 minutes, successes excluded. Used by both the per-IP limiter and the
 * per-email limiter (F-02). Do not change these independently.
 */
export const LOGIN_MAX_ATTEMPTS = 10;
export const LOGIN_WINDOW_MS = 15 * 60_000;

export const env = {
  port: Number(process.env.PORT ?? 3001),
  jwtSecret: process.env.JWT_SECRET ?? "",
  corsOrigins: (process.env.CORS_ORIGINS ?? "http://localhost:5173").split(",").map((s) => s.trim()).filter(Boolean),
  trustProxy: process.env.TRUST_PROXY === "1",
  requireHttps: process.env.REQUIRE_HTTPS === "true",
  isProd: process.env.NODE_ENV === "production",
};
