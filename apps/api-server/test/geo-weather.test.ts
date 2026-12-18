import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { boundingBox, haversineKm, haversineM } from "../src/lib/geo";
import { FACILITIES, lookupRelevantFacility, nearestFacility } from "../src/lib/facilities";
import { FACILITY_KINDS_BY_HAZARD } from "../src/config";
import { clearWeatherCache, formatWeather, getWeatherContext, rainRateThousandthsPerHour, WEATHER_UNAVAILABLE_LABEL } from "../src/lib/weather";
import {
  WEATHER_NORMAL_POINTS,
  WEATHER_RAIN_SEVERE_MM_PER_H,
  WEATHER_RAIN_STRONG_MM_PER_H,
  WEATHER_SEVERE_POINTS,
  WEATHER_STRONG_POINTS,
  WEATHER_UNAVAILABLE_ESCALATION,
} from "../src/config";
import { CreateReportBody } from "@sahm/api-zod";

describe("geo", () => {
  it("haversine: 0 for same point, ~111 km per degree of latitude", () => {
    assert.equal(haversineKm(23.5, 58.4, 23.5, 58.4), 0);
    assert.ok(Math.abs(haversineKm(23, 58, 24, 58) - 111.2) < 0.5);
  });
  it("500 m boundary behaves", () => {
    // 0.0045° latitude ≈ 500.4 m
    assert.ok(haversineM(23.5, 58.4, 23.5 + 0.0044, 58.4) < 500);
    assert.ok(haversineM(23.5, 58.4, 23.5 + 0.0046, 58.4) > 500);
  });
  it("bounding box contains the 500 m circle", () => {
    const b = boundingBox(23.5, 58.4, 0.5);
    assert.ok(b.minLat < 23.5 - 0.0045 && b.maxLat > 23.5 + 0.0045);
    assert.ok(b.minLon < 58.4 - 0.0048 && b.maxLon > 58.4 + 0.0048);
  });
  it("nearest facility", () => {
    // Fixed fixture — must not read the live OSM list, which changes as facilities.json grows.
    const fixture = [
      { name: "Close hospital", kind: "hospital" as const, latitude: 23.5, longitude: 58.41 },
      { name: "North police", kind: "police" as const, latitude: 23.6, longitude: 58.4 },
      { name: "Far civil defence", kind: "civil-defence" as const, latitude: 22.0, longitude: 57.0 },
      { name: "Distant hospital", kind: "hospital" as const, latitude: 17.0, longitude: 54.1 },
    ];
    const found = nearestFacility(23.5, 58.4, fixture);
    assert.equal(found!.facility.name, "Close hospital");
    // 0.01° of longitude at 23.5°N is ~1.02 km; 50 m tolerance.
    assert.ok(Math.abs(found!.distanceKm - 1.02) < 0.05, `distance was ${found!.distanceKm} km`);
  });
});


describe("relevant facility lookup", () => {
  // Muscat-ish point; police is nearest overall, hospital is the farthest.
  const at = { lat: 23.5, lon: 58.4 };
  const fixture = [
    { name: "Near police", kind: "police" as const, latitude: 23.51, longitude: 58.4 },
    { name: "Mid civil defence", kind: "civil-defence" as const, latitude: 23.55, longitude: 58.4 },
    { name: "Far hospital", kind: "hospital" as const, latitude: 23.9, longitude: 58.4 },
  ];

  it("medical uses hospitals only, even when police is much nearer", () => {
    const r = lookupRelevantFacility(at.lat, at.lon, "medical", fixture);
    assert.ok(r.found);
    assert.equal(r.facility.name, "Far hospital");
    assert.ok(r.distanceKm > 40);
  });

  it("fire, flood, landslide and storm use civil defence + police (never hospitals)", () => {
    for (const hazard of ["fire", "flood", "landslide", "storm"] as const) {
      const r = lookupRelevantFacility(at.lat, at.lon, hazard, fixture);
      assert.ok(r.found, hazard);
      assert.equal(r.facility.name, "Near police", hazard);
      const noPolice = lookupRelevantFacility(at.lat, at.lon, hazard, fixture.filter((f) => f.kind !== "police"));
      assert.ok(noPolice.found);
      assert.equal(noPolice.facility.name, "Mid civil defence", `${hazard} must skip the hospital`);
    }
  });

  it("other considers every kind", () => {
    const r = lookupRelevantFacility(at.lat, at.lon, "other", fixture);
    assert.ok(r.found);
    assert.equal(r.facility.name, "Near police");
    const onlyHospital = lookupRelevantFacility(at.lat, at.lon, "other", fixture.filter((f) => f.kind === "hospital"));
    assert.ok(onlyHospital.found);
    assert.equal(onlyHospital.facility.name, "Far hospital");
  });

  it("the kinds mapping matches the supervisor rules", () => {
    assert.deepEqual([...FACILITY_KINDS_BY_HAZARD.medical], ["hospital"]);
    for (const h of ["fire", "flood", "landslide", "storm"] as const) {
      assert.deepEqual([...FACILITY_KINDS_BY_HAZARD[h]].sort(), ["civil-defence", "police"]);
    }
    assert.deepEqual([...FACILITY_KINDS_BY_HAZARD.other].sort(), ["civil-defence", "hospital", "police"]);
  });

  it("safety net: returns a reason instead of inventing a distance", () => {
    const reasons = [
      lookupRelevantFacility(null, null, "flood", fixture),
      lookupRelevantFacility(Number.NaN, 58.4, "flood", fixture),
      lookupRelevantFacility(23.5, Number.POSITIVE_INFINITY, "flood", fixture),
      lookupRelevantFacility(23.5, 58.4, "flood", []),
      lookupRelevantFacility(23.5, 58.4, "medical", fixture.filter((f) => f.kind !== "hospital")),
    ];
    for (const r of reasons) {
      assert.equal(r.found, false);
      assert.ok(!r.found && r.reason.length > 0);
    }
  });

  it("with the real 315-entry list every hazard finds a relevant facility from a remote point", () => {
    for (const hazard of Object.keys(FACILITY_KINDS_BY_HAZARD) as Array<keyof typeof FACILITY_KINDS_BY_HAZARD>) {
      const r = lookupRelevantFacility(19.0, 56.0, hazard);
      assert.ok(r.found, hazard);
      assert.ok(FACILITY_KINDS_BY_HAZARD[hazard].includes(r.facility.kind), `${hazard} -> ${r.facility.kind}`);
      assert.ok(Number.isFinite(r.distanceKm) && r.distanceKm > 0);
    }
  });
});

describe("facilities dataset", () => {
  const KINDS = new Set(["police", "hospital", "civil-defence"]);
  // Rough Oman bounding box — keeps the list on-country without inventing precision.
  const LAT = { min: 16.0, max: 27.0 };
  const LON = { min: 51.5, max: 60.5 };

  it("has 315 entries (OSM + team-verified)", () => {
    assert.equal(FACILITIES.length, 315);
  });

  it("every entry has a valid kind, finite lat/lon inside Oman, and a non-empty name", () => {
    for (const f of FACILITIES) {
      assert.ok(typeof f.name === "string" && f.name.trim().length > 0, `empty name: ${JSON.stringify(f)}`);
      assert.ok(KINDS.has(f.kind), `bad kind ${f.kind} for ${f.name}`);
      assert.equal(typeof f.latitude, "number");
      assert.equal(typeof f.longitude, "number");
      assert.ok(Number.isFinite(f.latitude), `non-finite lat for ${f.name}`);
      assert.ok(Number.isFinite(f.longitude), `non-finite lon for ${f.name}`);
      assert.ok(f.latitude >= LAT.min && f.latitude <= LAT.max, `lat out of Oman for ${f.name}: ${f.latitude}`);
      assert.ok(f.longitude >= LON.min && f.longitude <= LON.max, `lon out of Oman for ${f.name}: ${f.longitude}`);
    }
  });
});

describe("weather", () => {
  beforeEach(() => clearWeatherCache());
  const HAZARDS = ["flood", "storm", "landslide", "fire", "medical", "other"] as const;
  const ok = (rain: number, wind: number) =>
    (async () => new Response(JSON.stringify({ current: { precipitation: rain, wind_speed_10m: wind } }), { status: 200 })) as unknown as typeof fetch;
  const boundaries = [
    { name: "rain 1.8 mm (7.2 mm/h) is normal", rain: 1.8, wind: 0, level: "normal", points: WEATHER_NORMAL_POINTS, rate: "7.2", windText: "0" },
    { name: "rain 1.9 mm (7.6 mm/h) is strong", rain: 1.9, wind: 0, level: "strong", points: WEATHER_STRONG_POINTS, rate: "7.6", windText: "0" },
    { name: "rain 12.5 mm (50 mm/h) is strong", rain: 12.5, wind: 0, level: "strong", points: WEATHER_STRONG_POINTS, rate: "50", windText: "0" },
    { name: "rain 12.6 mm (50.4 mm/h) is severe", rain: 12.6, wind: 0, level: "severe", points: WEATHER_SEVERE_POINTS, rate: "50.4", windText: "0" },
    { name: "wind 49.9 km/h is normal", rain: 0, wind: 49.9, level: "normal", points: WEATHER_NORMAL_POINTS, rate: "0", windText: "49.9" },
    { name: "wind 50 km/h is strong", rain: 0, wind: 50, level: "strong", points: WEATHER_STRONG_POINTS, rate: "0", windText: "50" },
    { name: "wind 74.9 km/h is strong", rain: 0, wind: 74.9, level: "strong", points: WEATHER_STRONG_POINTS, rate: "0", windText: "74.9" },
    { name: "wind 75 km/h is severe", rain: 0, wind: 75, level: "severe", points: WEATHER_SEVERE_POINTS, rate: "0", windText: "75" },
    { name: "severe rain beats strong wind", rain: 12.6, wind: 50, level: "severe", points: WEATHER_SEVERE_POINTS, rate: "50.4", windText: "50" },
    { name: "severe wind beats strong rain", rain: 1.9, wind: 75, level: "severe", points: WEATHER_SEVERE_POINTS, rate: "7.6", windText: "75" },
    { name: "strong wind beats normal rain", rain: 1.8, wind: 50, level: "strong", points: WEATHER_STRONG_POINTS, rate: "7.2", windText: "50" },
    { name: "strong rain beats normal wind", rain: 12.5, wind: 49.9, level: "strong", points: WEATHER_STRONG_POINTS, rate: "50", windText: "49.9" },
  ] as const;

  it("1.9 mm over 15 min is 7.6 mm/h and stays strong when compared in thousandths", () => {
    assert.equal(rainRateThousandthsPerHour(1.9), Math.round(WEATHER_RAIN_STRONG_MM_PER_H * 1000));
    assert.ok(rainRateThousandthsPerHour(1.8) < Math.round(WEATHER_RAIN_STRONG_MM_PER_H * 1000));
    assert.equal(rainRateThousandthsPerHour(12.5), Math.round(WEATHER_RAIN_SEVERE_MM_PER_H * 1000));
    assert.ok(rainRateThousandthsPerHour(12.6) > Math.round(WEATHER_RAIN_SEVERE_MM_PER_H * 1000));
    assert.equal(formatWeather("flood", 1.9, 0).escalation, WEATHER_STRONG_POINTS);
    assert.equal(formatWeather("flood", 12.5, 74.9).escalation, WEATHER_STRONG_POINTS);
    assert.equal(formatWeather("flood", 12.6, 0).escalation, WEATHER_SEVERE_POINTS);
    assert.equal(formatWeather("flood", 0, 75).escalation, WEATHER_SEVERE_POINTS);
  });

  for (const hazard of HAZARDS) {
    for (const c of boundaries) {
      it(`${hazard}: ${c.name} adds ${c.points}`, async () => {
        const r = await getWeatherContext(23.5, 58.4, hazard, ok(c.rain, c.wind));
        assert.equal(r.available, true);
        assert.equal(r.escalation, c.points);
        assert.equal(r.label.includes("not a factor"), false);
        assert.equal(r.label.includes("may delay"), false);
        assert.equal(
          r.label,
          `Weather: ${c.level}: ${c.rain.toFixed(1)} mm rain (last 15 min, about ${c.rate} mm/h), wind ${c.windText} km/h`,
        );
      });
    }

    it(`${hazard}: weather unavailable adds ${WEATHER_UNAVAILABLE_ESCALATION} and is not marked available`, async () => {
      const down = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
      const r = await getWeatherContext(23.5, 58.4, hazard, down);
      assert.equal(r.available, false);
      assert.equal(r.escalation, WEATHER_UNAVAILABLE_ESCALATION);
      assert.equal(r.label, WEATHER_UNAVAILABLE_LABEL);
      assert.notEqual(r.escalation, 0);
    });
  }

  it("no location does not call the feed and does not invent a reading", async () => {
    const boom = (async () => { throw new Error("must not be called"); }) as unknown as typeof fetch;
    const r = await getWeatherContext(null, null, "fire", boom);
    assert.equal(r.escalation, 0);
    assert.equal(r.available, true);
    assert.match(r.label, /^No location/);
  });
  it("a reading under both strong edges is normal for flood and for fire", async () => {
    const flood = await getWeatherContext(23.5, 58.4, "flood", ok(1.8, 49.9));
    clearWeatherCache();
    const fire = await getWeatherContext(23.5, 58.4, "fire", ok(1.8, 49.9));
    assert.equal(flood.escalation, WEATHER_NORMAL_POINTS);
    assert.equal(fire.escalation, WEATHER_NORMAL_POINTS);
    assert.match(flood.label, /^Weather: normal: /);
    assert.equal(fire.label, flood.label);
    assert.equal(fire.label.includes("may delay"), false);
  });
  describe("missing or malformed readings are never treated as 0", () => {
    const body = (current: unknown) =>
      (async () => new Response(JSON.stringify({ current }), { status: 200 })) as unknown as typeof fetch;
    const UNAVAILABLE = WEATHER_UNAVAILABLE_LABEL;

    const bad: Array<[string, unknown]> = [
      ["precipitation missing", { wind_speed_10m: 50 }],
      ["wind missing", { precipitation: 5 }],
      ["both missing", {}],
      ["no current block", undefined],
      ["null values", { precipitation: null, wind_speed_10m: null }],
      ["string values", { precipitation: "5", wind_speed_10m: "50" }],
      ["string precipitation only", { precipitation: "5", wind_speed_10m: 10 }],
      ["NaN-like wind (JSON null)", { precipitation: 1, wind_speed_10m: Number.NaN }],
    ];
    for (const [name, current] of bad) {
      it(`${name}: unavailable result, same as feed failure, not cached`, async () => {
        const r = await getWeatherContext(23.5, 58.4, "flood", body(current));
        assert.equal(r.available, false);
        assert.equal(r.label, UNAVAILABLE);
        assert.equal(r.escalation, WEATHER_UNAVAILABLE_ESCALATION);
        // not cached: a later good reading is used immediately
        const good = await getWeatherContext(23.5, 58.4, "flood", ok(3, 10));
        assert.equal(good.available, true);
        assert.equal(good.escalation, WEATHER_STRONG_POINTS);
      });
    }

    it("Infinity is rejected too", async () => {
      const inf = (async () => new Response('{"current":{"precipitation":1e999,"wind_speed_10m":5}}', { status: 200 })) as unknown as typeof fetch;
      const r = await getWeatherContext(23.5, 58.4, "flood", inf);
      assert.equal(r.available, false);
    });

    it("a malformed reading is unavailable for fire, medical and other too, and is not cached as zero", async () => {
      for (const hazard of ["fire", "medical", "other"] as const) {
        clearWeatherCache();
        const r = await getWeatherContext(21.5, 57.5, hazard, body({ precipitation: "5", wind_speed_10m: 50 }));
        assert.equal(r.available, false, hazard);
        assert.equal(r.escalation, WEATHER_UNAVAILABLE_ESCALATION, hazard);
        assert.equal(r.label, UNAVAILABLE, hazard);
        const good = await getWeatherContext(21.5, 57.5, hazard, ok(0, 10));
        assert.equal(good.available, true, hazard);
        assert.equal(good.escalation, 0, hazard);
      }
    });

    it("both present: normal and severe still work", async () => {
      const normal = await getWeatherContext(23.5, 58.4, "flood", ok(0, 0));
      assert.equal(normal.available, true);
      assert.equal(normal.escalation, WEATHER_NORMAL_POINTS);
      assert.match(normal.label, /^Weather: normal/);
      clearWeatherCache();
      const severe = await getWeatherContext(23.5, 58.4, "flood", ok(12.6, 75));
      assert.equal(severe.available, true);
      assert.equal(severe.escalation, WEATHER_SEVERE_POINTS);
      assert.match(severe.label, /^Weather: severe/);
    });
  });
  it("caches the reading per ~11 km cell and uses one sentence for every hazard", async () => {
    let calls = 0;
    const counting = (async () => { calls++; return new Response(JSON.stringify({ current: { precipitation: 6, wind_speed_10m: 10 } })); }) as unknown as typeof fetch;
    const flood = await getWeatherContext(23.51, 58.41, "flood", counting);
    const fire = await getWeatherContext(23.52, 58.42, "fire", counting);
    assert.equal(calls, 1);
    assert.equal(flood.escalation, WEATHER_STRONG_POINTS);
    assert.equal(fire.escalation, WEATHER_STRONG_POINTS);
    assert.equal(flood.label, "Weather: strong: 6.0 mm rain (last 15 min, about 24 mm/h), wind 10 km/h");
    assert.equal(fire.label, flood.label);
  });
});

describe("report contract", () => {
  const base = { localId: "0b7c1c3e-8d4f-4c55-9a52-7a4c3e9f1a11", hazardType: "flood", latitude: 23.5, longitude: 58.4, battery: 50, createdAt: new Date().toISOString(), queued: false };
  it("accepts null location and null battery (no fake defaults)", () => {
    assert.ok(CreateReportBody.safeParse({ ...base, latitude: null, longitude: null, battery: null }).success);
  });
  it("rejects half a coordinate pair, bad ids and over-long text", () => {
    assert.ok(!CreateReportBody.safeParse({ ...base, longitude: null }).success);
    assert.ok(!CreateReportBody.safeParse({ ...base, localId: "x" }).success);
    assert.ok(!CreateReportBody.safeParse({ ...base, description: "a".repeat(241) }).success);
  });
  it("strips control characters from the description", () => {
    const r = CreateReportBody.parse({ ...base, description: "  water\u0000 rising\u0007  " });
    assert.equal(r.description, "water rising");
  });
  it("accepts old payloads that omit locationSource and defaults them to gps", () => {
    const parsed = CreateReportBody.parse(base);
    assert.equal(parsed.locationSource, "gps");
    assert.ok(!("locationSource" in base));
  });
  it("stores an explicit manual locationSource", () => {
    const parsed = CreateReportBody.parse({ ...base, locationSource: "manual" });
    assert.equal(parsed.locationSource, "manual");
  });
});
