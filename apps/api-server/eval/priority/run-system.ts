/**
 * Score the synthetic priority scenarios with the real scoring code.
 * Arabic signals come from analyzeArabic(noteText). Weather points and
 * facility-distance points come from the current config constants.
 * There is no live weather feed.
 *
 *   npx tsx eval/priority/run-system.ts
 *
 * Writes eval/priority/out/system-priorities.csv (git-ignored).
 *
 * Facility distances were chosen before this file scored them. p01–p30 go in
 * order through 2, 8, 20, 35 km. Six of those ids are replaced with the tier
 * edges, in this order: p05 = 4.9, p10 = 5, p15 = 14.9, p20 = 15, p25 = 29.9,
 * p30 = 30. That set sits on and just under each lower edge in
 * FACILITY_DISTANCE_TIERS (5, 15 and 30 km). p31 stays 15 km and p32 stays 5 km.
 * p33–p37 continue the same cycle at the next places after p30: 20, 35, 2, 8, 20.
 * The points themselves come from FACILITY_DISTANCE_TIERS at score time.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { HazardType, Priority } from "@sahm/api-zod";
import * as C from "../../src/config";
import { analyzeArabic } from "../../src/lib/arabic";
import { computeScore, type FacilityContext, type ScoreMeta } from "../../src/lib/scoring";
import { RAIN_WINDOW_SECONDS, SECONDS_PER_HOUR } from "../../src/lib/weatherBands";

export type WeatherLevel = "normal" | "strong" | "severe" | "unavailable";
export type WeatherDriver = "rain" | "wind";

const WEATHER_POINTS: Record<WeatherLevel, number> = {
  normal: C.WEATHER_NORMAL_POINTS,
  strong: C.WEATHER_STRONG_POINTS,
  severe: C.WEATHER_SEVERE_POINTS,
  unavailable: C.WEATHER_UNAVAILABLE_ESCALATION,
};

export type Scenario = {
  id: string;
  title: string;
  hazardType: HazardType;
  weather: WeatherLevel;
  /** Which reading puts a strong or severe case into that band. Unused for normal and unavailable. */
  weatherDriver: WeatherDriver | null;
  /** Points for `weather`, taken from the config constants. */
  weatherEscalation: number;
  battery: number | null;
  clusterSize: number;
  noteText: string;
  /** Null means no distance could be computed, so the current tiers add nothing. */
  distanceKm: number | null;
};

type ScenarioFile = {
  id: string;
  title: string;
  hazardType: HazardType;
  weather: WeatherLevel;
  weatherDriver?: WeatherDriver | null;
  battery: number | null;
  clusterSize: number;
  noteText: string;
  distanceKm?: number | null;
};

export const PRIORITY_DIR = dirname(fileURLToPath(import.meta.url));
export const SCENARIOS_PATH = join(PRIORITY_DIR, "scenarios.json");
export const BLIND_SHEET_PATH = join(PRIORITY_DIR, "blind-sheet.csv");
export const OUT_DIR = join(PRIORITY_DIR, "out");
export const SYSTEM_CSV_PATH = join(OUT_DIR, "system-priorities.csv");

function fmt(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return String(rounded);
}

/** A stored-style weather label. Points are applied separately from the config constants. */
export function weatherLabelFor(level: WeatherLevel, driver: WeatherDriver | null): string {
  if (level === "unavailable") return "Weather: data unavailable";
  const windowMin = RAIN_WINDOW_SECONDS / 60;
  const rainMm =
    level !== "normal" && driver === "rain"
      ? (level === "severe" ? C.WEATHER_RAIN_SEVERE_MM_PER_H : C.WEATHER_RAIN_STRONG_MM_PER_H) *
        (RAIN_WINDOW_SECONDS / SECONDS_PER_HOUR)
      : 0;
  const windKmh =
    level !== "normal" && driver !== "rain"
      ? level === "severe"
        ? C.WEATHER_WIND_SEVERE_KMH
        : C.WEATHER_WIND_STRONG_KMH
      : 0;
  // The severe rain edge is still the strong band (severe is strictly above it), so a rain-driven
  // severe label steps one thousandth of a millimetre past that edge.
  const rain = level === "severe" && driver === "rain" ? rainMm + 0.001 : rainMm;
  const rate = rain * (SECONDS_PER_HOUR / RAIN_WINDOW_SECONDS);
  return `Weather: ${level}: ${fmt(rain)} mm rain (last ${fmt(windowMin)} min, about ${fmt(rate)} mm/h), wind ${fmt(windKmh)} km/h`;
}

export function loadScenarios(path = SCENARIOS_PATH): Scenario[] {
  const rows = JSON.parse(readFileSync(path, "utf8")) as ScenarioFile[];
  return rows.map((row) => {
    const weatherDriver = row.weather === "strong" || row.weather === "severe" ? (row.weatherDriver ?? "wind") : null;
    return {
      id: row.id,
      title: row.title,
      hazardType: row.hazardType,
      weather: row.weather,
      weatherDriver,
      weatherEscalation: WEATHER_POINTS[row.weather],
      battery: row.battery,
      clusterSize: row.clusterSize,
      noteText: row.noteText,
      distanceKm: row.distanceKm ?? null,
    };
  });
}

function facilityFor(s: Scenario): FacilityContext {
  if (s.distanceKm == null) return null;
  const kind = C.FACILITY_KINDS_BY_HAZARD[s.hazardType][0];
  return { distanceKm: s.distanceKm, kind };
}

export function scoreScenario(s: Scenario) {
  const arabic = analyzeArabic(s.noteText, { negation: true });
  const facility = facilityFor(s);
  const meta: ScoreMeta = {
    weatherLabel: weatherLabelFor(s.weather, s.weatherDriver),
    signals: arabic.signals,
    injuryKeyword: arabic.matches.find((m) => m.signal === "injury")?.keyword,
    facilityReason: facility ? undefined : "scenario has no distance",
  };
  return computeScore(
    {
      hazardType: s.hazardType,
      weatherEscalation: s.weatherEscalation,
      battery: s.battery,
      arabicSignals: arabic.signals,
      clusterSize: s.clusterSize,
      facility,
    },
    meta,
  );
}

export function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

/**
 * Kind a rater should read. Medical is a hospital. Fire, flood, landslide and
 * storm are civil defence. Other is the nearest facility of any kind.
 * Points still come from the scorer and the config tiers.
 */
export function facilityPhrase(s: Scenario): string {
  if (s.distanceKm == null) return "Distance to the nearest relevant facility could not be computed";
  const kind =
    s.hazardType === "medical" ? "hospital" : s.hazardType === "other" ? "facility of any kind" : "civil defence";
  return `Nearest ${kind} is ${s.distanceKm} km away`;
}

/** Plain-English rendering of the inputs. Must not mention score, priority, or explanation. */
export function blindDescription(s: Scenario): string {
  const weather =
    s.weather === "severe"
      ? "Severe weather is present (heavy rain or strong wind)"
      : s.weather === "strong" && s.weatherDriver === "rain"
        ? "Strong rain is present and the wind is not strong"
        : s.weather === "strong"
          ? "Strong wind is present and the rain is not strong"
          : s.weather === "unavailable"
            ? "Weather information was unavailable"
            : "Current weather is ordinary (no heavy rain or strong wind)";
  const battery = s.battery === null ? "Phone battery is unknown" : `Phone battery is ${s.battery} percent`;
  const nearby = `Nearby reports of the same hazard in the last 30 minutes, including this one: ${s.clusterSize}`;
  const note = s.noteText.trim()
    ? `The citizen's note, quoted as written: "${s.noteText}"`
    : "The citizen left no note";
  return `The citizen selected ${s.hazardType} as the hazard type. ${weather}. ${battery}. ${nearby}. ${facilityPhrase(s)}. ${note}.`;
}

/** What a rater reads. Same words in the system sheet and the rater sheet. */
export function scenarioText(s: Scenario): string {
  const note = s.noteText.trim()
    ? `Text note, quoted as written: "${s.noteText}".`
    : "No text note.";
  const battery = s.battery === null ? "Phone battery is unknown." : `Phone battery is ${s.battery}%.`;
  const nearby = `Nearby reports of the same hazard within ${C.CLUSTER_RADIUS_M} m and ${C.CLUSTER_WINDOW_MIN} minutes, including this one: ${s.clusterSize}.`;
  const weather =
    s.weather === "unavailable"
      ? "No weather reading; the feed was unavailable"
      : weatherLabelFor(s.weather, s.weatherDriver).replace(/^Weather: (?:normal|strong|severe): /, "");
  return `Hazard: ${s.hazardType}. ${note} ${battery} ${nearby} Weather reading: ${weather}. ${facilityPhrase(s)}.`;
}

export function systemCsvRow(id: string, score: number, priority: Priority, explanation: string): string {
  return [id, String(score), priority, csvEscape(explanation)].join(",");
}

function main() {
  const scenarios = loadScenarios();
  mkdirSync(OUT_DIR, { recursive: true });
  const lines = ["id,score,priority,explanation"];
  const counts: Record<string, number> = { low: 0, medium: 0, high: 0, critical: 0 };
  for (const s of scenarios) {
    const r = scoreScenario(s);
    counts[r.priority] = (counts[r.priority] ?? 0) + 1;
    lines.push(systemCsvRow(s.id, r.score, r.priority, r.explanation));
  }
  writeFileSync(SYSTEM_CSV_PATH, lines.join("\n") + "\n", "utf8");
  console.log(`wrote ${SYSTEM_CSV_PATH}`);
  console.log(`scenarios: ${scenarios.length}`);
  console.log(
    `system priority counts: low=${counts.low} medium=${counts.medium} high=${counts.high} critical=${counts.critical}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
