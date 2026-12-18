import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  LEVELS,
  alignedPairs,
  cohenKappa,
  compareRatings,
  confusionMatrix,
  exactAgreement,
  parseCsv,
  parseLevel,
  quadraticWeightedKappa,
  withinOneLevelAgreement,
  type Level,
  type RatingMap,
} from "../eval/priority/agreement";
import { BLIND_SHEET_PATH, loadScenarios, scoreScenario } from "../eval/priority/run-system";
import { analyzeArabic } from "../src/lib/arabic";
import {
  FACILITY_DISTANCE_TIERS,
  WEATHER_NORMAL_POINTS,
  WEATHER_SEVERE_POINTS,
  WEATHER_STRONG_POINTS,
  WEATHER_UNAVAILABLE_ESCALATION,
} from "../src/config";

const ratings = (entries: Array<[string, Level]>): RatingMap => new Map(entries);

describe("priority agreement kappa", () => {
  it("perfect agreement is 1 for exact, kappa, weighted kappa, and within-one-level", () => {
    const pairs: Array<[Level, Level]> = LEVELS.flatMap((l) => Array.from({ length: 3 }, () => [l, l] as [Level, Level]));
    assert.equal(exactAgreement(pairs), 1);
    assert.equal(cohenKappa(pairs), 1);
    assert.equal(quadraticWeightedKappa(pairs), 1);
    assert.equal(withinOneLevelAgreement(pairs), 1);
  });

  it("a known hand-computed 4-item example: unweighted kappa 1/3, quadratic-weighted 0.375", () => {
    // low/low, medium/high, high/high, critical/medium
    // n=4, p_o=2/4=0.5, p_e=(1·1+1·1+1·2+1·0)/16=0.25, κ=(0.5-0.25)/0.75=1/3
    // quadratic weights w=(i-j)²/9; Σ w n_ij=5/9; Σ w E_ij=8/9; κ_w=1-5/8=0.375
    const pairs: Array<[Level, Level]> = [
      ["low", "low"],
      ["medium", "high"],
      ["high", "high"],
      ["critical", "medium"],
    ];
    assert.equal(exactAgreement(pairs), 0.5);
    assert.ok(Math.abs(cohenKappa(pairs) - 1 / 3) < 1e-12);
    assert.ok(Math.abs(quadraticWeightedKappa(pairs) - 0.375) < 1e-12);
    assert.equal(withinOneLevelAgreement(pairs), 0.75);
    assert.deepEqual(confusionMatrix(pairs), [
      [1, 0, 0, 0],
      [0, 0, 1, 0],
      [0, 0, 1, 0],
      [0, 1, 0, 0],
    ]);
  });

  it("chance-level agreement is kappa 0", () => {
    const pairs: Array<[Level, Level]> = [
      ...Array.from({ length: 25 }, () => ["low", "low"] as [Level, Level]),
      ...Array.from({ length: 25 }, () => ["low", "medium"] as [Level, Level]),
      ...Array.from({ length: 25 }, () => ["medium", "low"] as [Level, Level]),
      ...Array.from({ length: 25 }, () => ["medium", "medium"] as [Level, Level]),
    ];
    assert.equal(exactAgreement(pairs), 0.5);
    assert.equal(cohenKappa(pairs), 0);
  });

  it("quadratic-weighted kappa on an ordinal off-by-one vs off-by-three example", () => {
    const agree: Array<[Level, Level]> = [
      ...Array.from({ length: 8 }, () => ["low", "low"] as [Level, Level]),
      ...Array.from({ length: 8 }, () => ["critical", "critical"] as [Level, Level]),
    ];
    const near = [...agree, ["low", "medium"] as [Level, Level], ["low", "medium"] as [Level, Level]];
    const far = [...agree, ["low", "critical"] as [Level, Level], ["low", "critical"] as [Level, Level]];
    const kNear = quadraticWeightedKappa(near);
    const kFar = quadraticWeightedKappa(far);
    assert.ok(kNear > 0 && kFar > 0);
    assert.ok(kNear > kFar, `off-by-one ${kNear} should outweigh off-by-three ${kFar}`);
    assert.equal(withinOneLevelAgreement(near), 1);
    assert.ok(withinOneLevelAgreement(far) < 1);
    assert.equal(exactAgreement(near), exactAgreement(far));
  });

  it("compareRatings aligns on shared ids only", () => {
    const a = ratings([
      ["p01", "low"],
      ["p02", "high"],
      ["p99", "critical"],
    ]);
    const b = ratings([
      ["p01", "low"],
      ["p02", "medium"],
    ]);
    const r = compareRatings(a, b);
    assert.equal(r.n, 2);
    assert.equal(r.exact, 0.5);
    assert.equal(alignedPairs(a, b).length, 2);
  });
});

describe("priority scenarios schema", () => {
  const scenarios = loadScenarios();
  const allowedHazards = new Set(["flood", "storm", "landslide", "fire", "medical", "other"]);
  const allowedWeather = new Set([
    WEATHER_NORMAL_POINTS,
    WEATHER_STRONG_POINTS,
    WEATHER_SEVERE_POINTS,
    WEATHER_UNAVAILABLE_ESCALATION,
  ]);

  it("has 37 unique ids p01..p37", () => {
    assert.equal(scenarios.length, 37);
    const ids = scenarios.map((s) => s.id);
    assert.equal(new Set(ids).size, 37);
    assert.deepEqual(
      ids.slice().sort(),
      Array.from({ length: 37 }, (_, i) => `p${String(i + 1).padStart(2, "0")}`),
    );
  });

  it("uses only allowed field values", () => {
    for (const s of scenarios) {
      assert.ok(allowedHazards.has(s.hazardType), s.hazardType);
      assert.ok(allowedWeather.has(s.weatherEscalation), `${s.id} weather ${s.weatherEscalation}`);
      assert.ok(s.battery === null || (Number.isFinite(s.battery) && s.battery >= 0 && s.battery <= 100), `${s.id} battery`);
      assert.ok(Number.isInteger(s.clusterSize) && s.clusterSize >= 1 && s.clusterSize <= 5, `${s.id} cluster`);
      assert.equal(typeof s.noteText, "string");
      assert.equal(typeof s.title, "string");
      assert.ok(s.title.length > 0, s.id);
    }
  });

  it("covers all six hazards, the four weather points, battery null/10/25/80, cluster 1/2/3/5", () => {
    const hazards = new Set(scenarios.map((s) => s.hazardType));
    assert.deepEqual([...allowedHazards].sort(), [...hazards].sort());
    const weather = new Set(scenarios.map((s) => s.weatherEscalation));
    assert.deepEqual(
      [...weather].sort((a, b) => a - b),
      [WEATHER_NORMAL_POINTS, WEATHER_UNAVAILABLE_ESCALATION, WEATHER_STRONG_POINTS, WEATHER_SEVERE_POINTS].sort((a, b) => a - b),
    );
    const batteries = new Set(scenarios.map((s) => s.battery));
    for (const b of [null, 10, 25, 80]) assert.ok(batteries.has(b), `missing battery ${b}`);
    const clusters = new Set(scenarios.map((s) => s.clusterSize));
    for (const c of [1, 2, 3, 5]) assert.ok(clusters.has(c), `missing cluster ${c}`);
    const strong = scenarios.filter((s) => s.weather === "strong");
    assert.deepEqual(
      strong.map((s) => s.weatherDriver).sort(),
      ["rain", "wind"],
    );
    assert.ok(strong.every((s) => s.hazardType !== "flood"));
    const tierEdges = FACILITY_DISTANCE_TIERS.map(([km]) => km);
    for (const s of strong) assert.ok(s.distanceKm != null && tierEdges.includes(s.distanceKm), s.id);
  });

  it("covers notes with zero, one, and two or more Arabic signals, two injury notes, and one negated note", () => {
    const signalCounts = scenarios.map((s) => analyzeArabic(s.noteText).signals.length);
    assert.ok(signalCounts.some((n) => n === 0));
    assert.ok(signalCounts.some((n) => n === 1));
    assert.ok(signalCounts.some((n) => n >= 2));
    const injury = scenarios.filter((s) => analyzeArabic(s.noteText).signals.includes("injury"));
    assert.ok(injury.length >= 2, `injury notes: ${injury.map((s) => s.id).join(",")}`);
    const negated = scenarios.filter((s) => /ما\s*فيه/.test(s.noteText) && /إصابات|اصابات/.test(s.noteText));
    assert.ok(negated.length >= 1, "expected a negated-injury note such as ما فيه إصابات");
  });

  it("has at least three pairs that differ in exactly one factor", () => {
    const keys = ["hazardType", "weatherEscalation", "weatherDriver", "battery", "clusterSize", "noteText", "distanceKm"] as const;
    const pairs: string[] = [];
    for (let i = 0; i < scenarios.length; i++) {
      for (let j = i + 1; j < scenarios.length; j++) {
        const diffs = keys.filter((k) => scenarios[i][k] !== scenarios[j][k]);
        if (diffs.length === 1) pairs.push(`${scenarios[i].id}/${scenarios[j].id}:${diffs[0]}`);
      }
    }
    assert.ok(pairs.length >= 3, `one-factor pairs: ${pairs.join("; ")}`);
  });
});

describe("priority blind sheet", () => {
  const csv = readFileSync(BLIND_SHEET_PATH, "utf8");
  const rows = parseCsv(csv);
  const scenarios = loadScenarios();

  it("has columns id, description, rating and one row per scenario", () => {
    assert.deepEqual(
      rows[0].map((h) => h.trim().toLowerCase()),
      ["id", "description", "rating"],
    );
    assert.equal(rows.length - 1, scenarios.length);
    const ids = rows.slice(1).map((r) => r[0]);
    assert.deepEqual(ids, scenarios.map((s) => s.id));
    assert.ok(rows.slice(1).every((r) => (r[2] ?? "").trim() === ""), "rating column must be empty");
  });

  it("contains no score, no priority, and no explanation", () => {
    assert.doesNotMatch(csv, /\b(score|priority|explanation)s?\b/i);
  });

  it("renders the inputs in plain words and quotes Arabic notes as written", () => {
    const byId = new Map(rows.slice(1).map((r) => [r[0], r[1]]));
    for (const s of scenarios) {
      const d = byId.get(s.id) ?? "";
      assert.match(d, new RegExp(`selected ${s.hazardType} as the hazard type`));
      if (s.weather === "severe") assert.match(d, /Severe weather is present/);
      else if (s.weather === "strong" && s.weatherDriver === "rain") assert.match(d, /Strong rain is present/);
      else if (s.weather === "strong") assert.match(d, /Strong wind is present/);
      else if (s.weather === "unavailable") assert.match(d, /Weather information was unavailable/);
      else assert.match(d, /ordinary/);
      if (s.distanceKm == null) assert.match(d, /could not be computed/);
      else if (s.hazardType === "medical") assert.ok(d.includes(`Nearest hospital is ${s.distanceKm} km away`), s.id);
      else if (s.hazardType === "other") assert.ok(d.includes(`Nearest facility of any kind is ${s.distanceKm} km away`), s.id);
      else assert.ok(d.includes(`Nearest civil defence is ${s.distanceKm} km away`), s.id);
      if (s.battery === null) assert.match(d, /battery is unknown/);
      else assert.match(d, new RegExp(`battery is ${s.battery} percent`));
      assert.match(d, new RegExp(`last 30 minutes, including this one: ${s.clusterSize}`));
      if (s.noteText.trim()) assert.ok(d.includes(s.noteText), `${s.id} must quote the note`);
      else assert.match(d, /left no note/);
    }
  });

  it("parseLevel accepts the four ordered ratings", () => {
    assert.equal(parseLevel(" High "), "high");
    assert.equal(parseLevel("nope"), null);
  });
});

describe("system scoring of scenarios (spread check, do not tune)", () => {
  it("scores every scenario and does not collapse onto a single priority", () => {
    const scenarios = loadScenarios();
    const counts: Record<string, number> = { low: 0, medium: 0, high: 0, critical: 0 };
    for (const s of scenarios) counts[scoreScenario(s).priority]++;
    const used = Object.entries(counts).filter(([, n]) => n > 0);
    assert.ok(used.length >= 3, `spread ${JSON.stringify(counts)}`);
    assert.ok(
      Math.max(...Object.values(counts)) <= 20,
      `one level dominates: ${JSON.stringify(counts)}`,
    );
  });
});
