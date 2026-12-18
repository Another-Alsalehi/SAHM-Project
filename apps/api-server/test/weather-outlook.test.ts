import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { WeatherOutlookQuery } from "@sahm/api-zod";
import {
  OUTLOOK_CACHE_MAX,
  clearOutlookCache,
  fetchWeatherOutlook,
  numOrNull,
  outlookCacheHas,
  outlookCacheKey,
  outlookCacheSize,
  outlookUrl,
  parseOutlook,
  roundCoord,
} from "../src/lib/weather-outlook";

function outlookPayload(temp = 31) {
  return {
    current: {
      temperature_2m: temp,
      apparent_temperature: temp + 2,
      weather_code: 1,
      wind_speed_10m: 12,
      relative_humidity_2m: 40,
    },
    hourly: {
      time: ["2099-01-01T12:00"],
      temperature_2m: [temp],
      weather_code: [1],
      precipitation_probability: [10],
    },
    daily: {
      time: ["2099-01-01"],
      weather_code: [1],
      temperature_2m_max: [temp + 1],
      temperature_2m_min: [temp - 5],
      precipitation_probability_max: [20],
    },
  };
}

describe("weather outlook validation and parsing", () => {
  it("rejects invalid lat/lng", () => {
    assert.equal(WeatherOutlookQuery.safeParse({ lat: 91, lng: 58 }).success, false);
    assert.equal(WeatherOutlookQuery.safeParse({ lat: 23.5, lng: 181 }).success, false);
    assert.equal(WeatherOutlookQuery.safeParse({ lat: "nope", lng: 58 }).success, false);
    assert.equal(WeatherOutlookQuery.safeParse({ lat: Number.NaN, lng: 58 }).success, false);
    assert.equal(WeatherOutlookQuery.safeParse({ lat: 23.588, lng: 58.382 }).success, true);
  });

  it("rounds coordinates to two decimals for the cache key and URL", () => {
    assert.equal(roundCoord(23.5881), 23.59);
    assert.equal(outlookCacheKey(23.5881, 58.3829), "23.59,58.38");
    assert.equal(outlookCacheKey(23.584, 58.385), outlookCacheKey(23.58, 58.39));
    const url = outlookUrl(23.5881, 58.3829);
    assert.match(url, /latitude=23\.59/);
    assert.match(url, /longitude=58\.38/);
    assert.match(url, /^https:\/\/api\.open-meteo\.com\/v1\/forecast\?/);
    assert.ok(!url.includes("23.5881"));
  });

  it("turns missing or invalid fields into null, never 0 by default", () => {
    assert.equal(numOrNull(undefined), null);
    assert.equal(numOrNull(null), null);
    assert.equal(numOrNull("12"), null);
    assert.equal(numOrNull(Number.NaN), null);
    assert.equal(numOrNull(0), 0);
    assert.equal(numOrNull(12.5), 12.5);

    const parsed = parseOutlook(
      {
        current: { temperature_2m: null, weather_code: "x" },
        hourly: { time: ["2099-01-01T12:00"], temperature_2m: [null], weather_code: [undefined], precipitation_probability: ["no"] },
        daily: { time: ["2099-01-01"], weather_code: [null], temperature_2m_max: [undefined], temperature_2m_min: ["x"], precipitation_probability_max: [null] },
      },
      23.59,
      58.38,
      new Date("2099-01-01T11:00:00Z"),
    );
    assert.equal(parsed.current.temperatureC, null);
    assert.equal(parsed.current.weatherCode, null);
    assert.equal(parsed.hours[0]?.temperatureC, null);
    assert.equal(parsed.hours[0]?.weatherCode, null);
    assert.equal(parsed.hours[0]?.precipProbabilityPct, null);
    assert.equal(parsed.days[0]?.weatherCode, null);
    assert.equal(parsed.days[0]?.tempMaxC, null);
    assert.equal(parsed.days[0]?.tempMinC, null);
    assert.equal(parsed.days[0]?.precipProbabilityPct, null);
  });

  it("keeps only the next 12 hours and 6 days", () => {
    clearOutlookCache();
    const now = new Date("2026-06-01T10:00:00Z");
    const times = Array.from({ length: 20 }, (_, i) => {
      const d = new Date(Date.UTC(2026, 5, 1, 9 + i));
      return d.toISOString().replace(/\.\d{3}Z$/, "");
    });
    const days = Array.from({ length: 10 }, (_, i) => `2026-06-${String(i + 1).padStart(2, "0")}`);
    const parsed = parseOutlook(
      {
        current: { temperature_2m: 31, apparent_temperature: 33, weather_code: 1, wind_speed_10m: 12, relative_humidity_2m: 40 },
        hourly: {
          time: times,
          temperature_2m: times.map((_, i) => 20 + i),
          weather_code: times.map(() => 1),
          precipitation_probability: times.map(() => 10),
        },
        daily: {
          time: days,
          weather_code: days.map(() => 2),
          temperature_2m_max: days.map((_, i) => 30 + i),
          temperature_2m_min: days.map((_, i) => 20 + i),
          precipitation_probability_max: days.map(() => 15),
        },
      },
      23.51,
      58.73,
      now,
    );
    assert.ok(parsed.hours.length <= 12);
    assert.equal(parsed.days.length, 6);
    assert.ok(parsed.hours.every((hour) => Date.parse(hour.time) >= now.getTime() - 60_000));
    assert.equal(parsed.lat, 23.51);
    assert.equal(parsed.lng, 58.73);
    assert.equal(parsed.current.temperatureC, 31);
  });
});

describe("weather outlook cache cap", () => {
  const realFetch = globalThis.fetch;

  before(() => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(outlookPayload()), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;
  });

  after(() => {
    globalThis.fetch = realFetch;
    clearOutlookCache();
  });

  it("evicts the oldest key when the cache is full so a fresh location still fits", async () => {
    clearOutlookCache();
    assert.equal(OUTLOOK_CACHE_MAX, 60);

    for (let i = 0; i < OUTLOOK_CACHE_MAX; i += 1) {
      const lat = 10 + i * 0.01;
      await fetchWeatherOutlook({ lat, lng: 50 });
    }
    assert.equal(outlookCacheSize(), OUTLOOK_CACHE_MAX);
    const oldest = outlookCacheKey(10, 50);
    const newestSeed = outlookCacheKey(10 + (OUTLOOK_CACHE_MAX - 1) * 0.01, 50);
    assert.equal(outlookCacheHas(oldest), true);
    assert.equal(outlookCacheHas(newestSeed), true);

    await fetchWeatherOutlook({ lat: 20, lng: 60 });
    assert.equal(outlookCacheSize(), OUTLOOK_CACHE_MAX);
    assert.equal(outlookCacheHas(oldest), false, "oldest insertion must be evicted");
    assert.equal(outlookCacheHas(outlookCacheKey(20, 60)), true);
    assert.equal(outlookCacheHas(newestSeed), true);
  });
});

describe("weather outlook upstream errors stay generic", () => {
  const realFetch = globalThis.fetch;

  after(() => {
    globalThis.fetch = realFetch;
    clearOutlookCache();
  });

  it("returns 502 wording without leaking upstream body text", async () => {
    clearOutlookCache();
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ reason: "SECRET_UPSTREAM_DETAIL_xyz" }), {
        status: 503,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;

    await assert.rejects(
      () => fetchWeatherOutlook({ lat: 23.51, lng: 58.73 }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, "Weather outlook is unavailable.");
        assert.ok(!error.message.includes("SECRET"));
        assert.ok(!JSON.stringify(error).includes("SECRET_UPSTREAM_DETAIL"));
        return true;
      },
    );
  });
});
