import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyWeatherOnRescore, batteryPoints, buildExplanation, facilityPoints, clusterPoints, computeScore, injuryTextPoints, priorityFromScore, rescoreForCluster, textPoints } from "../src/lib/scoring";
import { weatherExplanation } from "../src/lib/weatherWording";

const meta = { weatherLabel: "n/a", signals: [] as string[] };
/** Under 5 km: 0 points, so the pre-existing score expectations stay valid. */
const NEAR = { distanceKm: 1, kind: "hospital" };

describe("scoring", () => {
  it("unknown battery adds nothing (never treated as 0%)", () => {
    assert.equal(batteryPoints(null), 0);
    assert.equal(batteryPoints(0), 15);
    assert.equal(batteryPoints(15), 15);
    assert.equal(batteryPoints(16), 8);
    assert.equal(batteryPoints(30), 8);
    assert.equal(batteryPoints(31), 0);
  });

  it("cluster and text components are capped", () => {
    assert.equal(clusterPoints(1), 0);
    assert.equal(clusterPoints(2), 5);
    assert.equal(clusterPoints(50), 15);
    assert.equal(textPoints(1), 5);
    assert.equal(textPoints(9), 10);
    assert.equal(injuryTextPoints(false), 0);
    assert.equal(injuryTextPoints(true), 30);
  });

  it("maps score to priority at the documented thresholds", () => {
    assert.equal(priorityFromScore(100), "critical");
    assert.equal(priorityFromScore(80), "critical");
    assert.equal(priorityFromScore(79), "high");
    assert.equal(priorityFromScore(60), "high");
    assert.equal(priorityFromScore(59), "medium");
    assert.equal(priorityFromScore(35), "medium");
    assert.equal(priorityFromScore(34), "low");
  });

  it("SOS-only report (no text) is scored without any text component", () => {
    const r = computeScore({ hazardType: "flood", weatherEscalation: 15, battery: 10, arabicSignalCount: 0, clusterSize: 1, facility: NEAR }, meta);
    assert.equal(r.breakdown.text, 0);
    assert.equal(r.score, 45 + 15 + 15);
    assert.equal(r.priority, "high");
  });

  it("score is capped at 100 and the breakdown sums to the score when uncapped", () => {
    const r = computeScore({ hazardType: "landslide", weatherEscalation: 15, battery: 5, arabicSignalCount: 3, clusterSize: 9, facility: NEAR }, meta);
    assert.equal(r.score, 100);
    const small = computeScore({ hazardType: "other", weatherEscalation: 0, battery: 80, arabicSignalCount: 1, clusterSize: 2, facility: NEAR }, meta);
    const b = small.breakdown;
    assert.equal(small.score, b.hazard + b.weather + b.battery + b.cluster + b.text + (b.injury ?? 0) + (b.facility ?? 0));
  });

  it("explanation states the cap and raw total only when the raw sum exceeds 100", () => {
    const capped = computeScore({ hazardType: "landslide", weatherEscalation: 15, battery: 5, arabicSignalCount: 3, clusterSize: 9, facility: NEAR }, meta);
    const b = capped.breakdown;
    const raw = b.hazard + b.weather + b.battery + b.cluster + b.text + (b.injury ?? 0) + (b.facility ?? 0);
    assert.ok(raw > 100);
    assert.equal(capped.score, 100);
    assert.match(capped.explanation, new RegExp(`capped at 100 \\(raw total ${raw}\\)`));

    const under = computeScore({ hazardType: "other", weatherEscalation: 0, battery: 80, arabicSignalCount: 1, clusterSize: 2, facility: NEAR }, meta);
    assert.doesNotMatch(under.explanation, /capped/);
    // exactly 100 is not capped
    const at100 = buildExplanation({ ...capped.breakdown, hazard: capped.breakdown.hazard - (raw - 100) }, 9);
    assert.doesNotMatch(at100, /capped/);
    const at101 = buildExplanation({ ...capped.breakdown, hazard: capped.breakdown.hazard - (raw - 101) }, 9);
    assert.match(at101, /capped at 100 \(raw total 101\)/);

    const regrown = rescoreForCluster(capped.breakdown, 20);
    assert.equal(regrown.score, 100);
    assert.match(regrown.explanation, /capped at 100 \(raw total \d+\)/);
    const shrunk = rescoreForCluster(under.breakdown, 1);
    assert.doesNotMatch(shrunk.explanation, /capped/);
  });

  it("re-scoring after the cluster grows changes only the cluster component", () => {
    const first = computeScore({ hazardType: "flood", weatherEscalation: 15, battery: 50, arabicSignalCount: 0, clusterSize: 1, facility: NEAR }, meta);
    const grown = rescoreForCluster(first.breakdown, 3);
    assert.equal(grown.breakdown.cluster, 10);
    assert.equal(grown.score, first.score + 10);
    assert.equal(grown.breakdown.hazard, first.breakdown.hazard);
  });

  it("location and cluster reason lines survive a cluster re-score", () => {
    const first = computeScore(
      { hazardType: "flood", weatherEscalation: 0, battery: 80, arabicSignalCount: 0, clusterSize: 2, facility: NEAR },
      {
        weatherLabel: "n/a",
        signals: [],
        locationReason: "Approximate location",
        clusterReason: "Grouped using location tolerance (±200 m) because accuracy was low",
      },
    );
    assert.match(first.explanation, /Approximate location/);
    assert.match(first.explanation, /Grouped using location tolerance \(±200 m\) because accuracy was low/);
    const grown = rescoreForCluster(first.breakdown, 3);
    assert.equal(grown.breakdown.meta.locationReason, "Approximate location");
    assert.equal(grown.breakdown.meta.clusterReason, "Grouped using location tolerance (±200 m) because accuracy was low");
    assert.match(grown.explanation, /Approximate location/);
    assert.match(grown.explanation, /Grouped using location tolerance \(±200 m\) because accuracy was low/);
  });

  it("medical 55 and injury text +30 (outside the text cap) reach the expected scores", () => {
    const injuryMeta = { weatherLabel: "n/a", signals: ["injury"], injuryKeyword: "إصابة" };
    const cases: Array<{ hazard: "medical" | "landslide" | "fire" | "flood" | "other"; want: number; priority: string }> = [
      { hazard: "medical", want: 85, priority: "critical" },
      { hazard: "landslide", want: 80, priority: "critical" },
      { hazard: "fire", want: 78, priority: "high" },
      { hazard: "flood", want: 75, priority: "high" },
      { hazard: "other", want: 60, priority: "high" },
    ];
    for (const c of cases) {
      const r = computeScore(
        { hazardType: c.hazard, weatherEscalation: 0, battery: 80, arabicSignals: ["injury"], clusterSize: 1, facility: NEAR },
        injuryMeta,
      );
      assert.equal(r.score, c.want, c.hazard);
      assert.equal(r.priority, c.priority, c.hazard);
      assert.equal(r.breakdown.injury, 30);
      assert.equal(r.breakdown.text, 0);
      assert.match(r.explanation, /injury text signal \+30 \(إصابة\)/);
    }
    const medicalAlone = computeScore(
      { hazardType: "medical", weatherEscalation: 0, battery: 80, arabicSignals: [], clusterSize: 1, facility: NEAR },
      meta,
    );
    assert.equal(medicalAlone.score, 55);
    assert.equal(medicalAlone.priority, "medium");
    const floodAlone = computeScore(
      { hazardType: "flood", weatherEscalation: 0, battery: 80, arabicSignals: [], clusterSize: 1, facility: NEAR },
      meta,
    );
    assert.equal(floodAlone.score, 45, "non-medical SOS-only scores are unchanged");
  });

  it("non-injury signals stay capped at 10 and do not consume the injury bonus", () => {
    const r = computeScore(
      {
        hazardType: "flood",
        weatherEscalation: 0,
        battery: 80,
        arabicSignals: ["flooding", "trapped", "injury"],
        clusterSize: 1,
        facility: NEAR,
      },
      { weatherLabel: "n/a", signals: ["flooding", "trapped", "injury"], injuryKeyword: "نزيف" },
    );
    assert.equal(r.breakdown.text, 10);
    assert.equal(r.breakdown.injury, 30);
    assert.equal(r.score, 45 + 10 + 30);
    assert.match(r.explanation, /injury text signal \+30 \(نزيف\)/);
    assert.match(r.explanation, /Arabic text signals \+10 \(flooding, trapped\)/);
  });

  it("rescoreForCluster treats a missing injury field as 0 so older rows stay consistent", () => {
    const legacy = computeScore(
      { hazardType: "flood", weatherEscalation: 0, battery: 80, arabicSignalCount: 1, clusterSize: 1, facility: NEAR },
      { weatherLabel: "n/a", signals: ["flooding"] },
    );
    const { injury: _dropped, ...withoutInjury } = legacy.breakdown;
    const grown = rescoreForCluster(withoutInjury, 3);
    assert.equal(grown.breakdown.injury ?? 0, 0);
    assert.equal(grown.score, 45 + 10 + 5);
  });
});

describe("nearest-facility distance factor", () => {
  const near = (distanceKm: number, kind = "hospital") => ({ distanceKm, kind });
  const base = { hazardType: "flood" as const, weatherEscalation: 0, battery: 80, arabicSignalCount: 0, clusterSize: 1 };

  it("tier boundaries are inclusive on the lower edge", () => {
    const cases: Array<[number, number]> = [
      [0, 0],
      [4.99, 0],
      [5, 5],
      [14.99, 5],
      [15, 10],
      [29.99, 10],
      [30, 15],
      [100, 15],
    ];
    for (const [km, want] of cases) assert.equal(facilityPoints(km), want, `${km} km`);
  });

  it("a missing, non-finite or negative distance is worth 0 and is never guessed", () => {
    for (const bad of [null, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1]) {
      assert.equal(facilityPoints(bad), 0, String(bad));
    }
  });

  it("adds the points to the other factors and writes a readable line, including 0-point cases", () => {
    const far = computeScore({ ...base, facility: near(22.4) }, meta);
    assert.equal(far.breakdown.facility, 10);
    assert.equal(far.score, 45 + 10);
    assert.match(far.explanation, /Nearest hospital is 22\.4 km away: \+10/);

    const close = computeScore({ ...base, facility: near(3, "police") }, meta);
    assert.equal(close.breakdown.facility, 0);
    assert.equal(close.score, 45);
    assert.match(close.explanation, /Nearest police is 3 km away: \+0/);

    const civil = computeScore({ ...base, facility: near(22, "civil-defence") }, meta);
    assert.match(civil.explanation, /Nearest civil defence is 22 km away: \+10/);
  });

  it("the explanation never rounds a value up across a boundary", () => {
    const under = computeScore({ ...base, facility: near(4.99) }, meta);
    assert.equal(under.breakdown.facility, 0);
    assert.match(under.explanation, /Nearest hospital is 4\.9 km away: \+0/);
    const at = computeScore({ ...base, facility: near(5) }, meta);
    assert.equal(at.breakdown.facility, 5);
    assert.match(at.explanation, /Nearest hospital is 5 km away: \+5/);
    const under30 = computeScore({ ...base, facility: near(29.99) }, meta);
    assert.match(under30.explanation, /29\.9 km away: \+10/);
  });

  it("safety net: no distance means 0 points and the reason is written, never an invented number", () => {
    const r = computeScore({ ...base, facility: null }, { ...meta, facilityReason: "no location" });
    assert.equal(r.breakdown.facility, 0);
    assert.equal(r.score, 45);
    assert.match(r.explanation, /Nearest facility distance unavailable \(no location\): \+0/);
    assert.doesNotMatch(r.explanation, /km away/);
    assert.equal(r.breakdown.meta.facilityKm, undefined);
    assert.equal(r.breakdown.meta.facilityReason, "no location");

    const noReason = computeScore({ ...base, facility: null }, meta);
    assert.match(noReason.explanation, /distance unavailable \(distance could not be computed\): \+0/);
  });

  it("the cap at 100 still holds and the cap line counts the distance points", () => {
    const r = computeScore(
      { hazardType: "landslide", weatherEscalation: 15, battery: 5, arabicSignalCount: 3, clusterSize: 9, facility: near(80, "police") },
      meta,
    );
    const b = r.breakdown;
    const raw = b.hazard + b.weather + b.battery + b.cluster + b.text + (b.injury ?? 0) + (b.facility ?? 0);
    assert.equal(b.facility, 15);
    assert.equal(raw, 50 + 15 + 15 + 15 + 10 + 15);
    assert.equal(r.score, 100);
    assert.match(r.explanation, new RegExp(`capped at 100 \\(raw total ${raw}\\)`));
  });

  it("thresholds are unchanged: the distance tier can move a report across a level boundary", () => {
    const common = { ...base, battery: 20 }; // flood 45 + battery 8 = 53
    const justUnder = computeScore({ ...common, facility: near(14.99) }, meta);
    assert.equal(justUnder.score, 58);
    assert.equal(justUnder.priority, "medium");
    const atTier = computeScore({ ...common, facility: near(15) }, meta);
    assert.equal(atTier.score, 63);
    assert.equal(atTier.priority, "high");
  });

  it("re-scoring after the cluster grows keeps the facility points and the explanation in sync", () => {
    const first = computeScore({ ...base, facility: near(22, "civil-defence") }, meta);
    const grown = rescoreForCluster(first.breakdown, 3);
    assert.equal(grown.breakdown.facility, 10);
    assert.equal(grown.score, first.score + 10);
    assert.match(grown.explanation, /Nearest civil defence is 22 km away: \+10/);
    assert.match(grown.explanation, /cluster of 3 \+10/);
    const sum = grown.breakdown.hazard + grown.breakdown.weather + grown.breakdown.battery + grown.breakdown.cluster + grown.breakdown.text + (grown.breakdown.injury ?? 0) + (grown.breakdown.facility ?? 0);
    assert.equal(grown.score, sum);
  });

  it("rows stored before the factor existed are re-scored without gaining distance points", () => {
    const old = computeScore({ ...base, facility: near(50) }, meta).breakdown;
    const legacy = { ...old, facility: undefined, meta: { ...old.meta, facilityKm: undefined, facilityKind: undefined } };
    delete (legacy as { facility?: number }).facility;
    const re = rescoreForCluster(legacy, 2);
    assert.equal(re.score, 45 + 5);
    assert.doesNotMatch(re.explanation, /Nearest/);
  });
});

describe("weather factor on every hazard", () => {
  const HAZARDS = ["flood", "storm", "landslide", "fire", "medical", "other"] as const;
  const near = { distanceKm: 1, kind: "hospital" };
  const NOTE = "Weather may delay responders";
  const NOTE_AR = "الطقس قد يؤخر المستجيبين";
  const severeLine = "Weather: severe: 6.0 mm rain (last 15 min, about 24 mm/h), wind 50 km/h: +15";
  const strongLine = "Weather: strong: 1.9 mm rain (last 15 min, about 7.6 mm/h), wind 20 km/h: +8";
  const normalLine = "Weather: normal: 0.0 mm rain (last 15 min, about 0 mm/h), wind 5 km/h: +0";
  const unavailableLine = "Weather: data unavailable (precaution): +3";
  const storedUnavailableLine = "Weather: data unavailable (precaution): +4";
  const severeAr = "الطقس: شديد: 6.0 ملم مطر (آخر 15 دقيقة، نحو 24 ملم/س)، رياح 50 كم/س: +15";
  const strongAr = "الطقس: قوي: 1.9 ملم مطر (آخر 15 دقيقة، نحو 7.6 ملم/س)، رياح 20 كم/س: +8";
  const normalAr = "الطقس: عادي: 0.0 ملم مطر (آخر 15 دقيقة، نحو 0 ملم/س)، رياح 5 كم/س: +0";
  const unavailableAr = "الطقس: البيانات غير متاحة (احتياط): +3";
  const cases = [
    { name: "normal", points: 0, label: "Weather: normal: 0.0 mm rain, wind 5 km/h", line: normalLine, ar: normalAr, note: false },
    { name: "strong", points: 8, label: "Weather: strong: 1.9 mm rain (last 15 min, about 7.6 mm/h), wind 20 km/h", line: strongLine, ar: strongAr, note: true },
    { name: "severe", points: 15, label: "Weather: severe: 6.0 mm rain, wind 50 km/h", line: severeLine, ar: severeAr, note: true },
    { name: "unavailable", points: 3, label: "Weather: data unavailable (precaution)", line: unavailableLine, ar: unavailableAr, note: true },
  ] as const;
  // Older stored sentences must come out in the same form when a cluster is re-scored.
  const legacyLabels = {
    normal: ["Normal weather: 0.0 mm rain, 5 km/h wind", "Normal weather (0.0 mm rain, 5 km/h wind) may delay responders"],
    severe: ["Severe weather: 6.0 mm rain, 50 km/h wind", "Severe weather (6.0 mm rain, 50 km/h wind) may delay responders"],
    unavailable: ["Weather feed unavailable — manual review advised"],
  };

  for (const hazard of HAZARDS) {
    for (const item of cases) {
      it(`${hazard}: ${item.name} weather uses the shared wording and the existing points`, () => {
        const r = computeScore(
          { hazardType: hazard, weatherEscalation: item.points, battery: 80, arabicSignalCount: 0, clusterSize: 1, facility: near },
          { weatherLabel: item.label, signals: [] },
        );
        assert.equal(r.breakdown.weather, item.points);
        assert.ok(r.explanation.includes(item.line), r.explanation);
        const en = weatherExplanation(item.label, item.points, "en");
        const ar = weatherExplanation(item.label, item.points, "ar");
        assert.equal(en.line, item.line);
        assert.equal(ar.line, item.ar);
        if (item.note) {
          assert.equal(en.note, NOTE);
          assert.equal(ar.note, NOTE_AR);
          assert.ok(r.explanation.includes(NOTE));
        } else {
          assert.equal(en.note, null);
          assert.equal(ar.note, null);
          assert.equal(r.explanation.includes(NOTE), false);
          assert.equal(r.explanation.includes("may delay"), false);
        }
        assert.equal(r.explanation.includes("Weather not a factor"), false);
        assert.equal(r.explanation.includes("no weather escalation"), false);
      });
    }
  }

  it("the line and the note are identical for every hazard type, in English and Arabic", () => {
    for (const item of cases) {
      const clauses = HAZARDS.map((hazard) => {
        const explanation = computeScore(
          { hazardType: hazard, weatherEscalation: item.points, battery: 80, arabicSignalCount: 0, clusterSize: 1, facility: near },
          { weatherLabel: item.label, signals: [] },
        ).explanation;
        const start = explanation.indexOf("Weather:");
        const after = explanation.slice(start);
        return after.slice(0, after.indexOf(" · battery"));
      });
      assert.equal(new Set(clauses).size, 1, clauses.join(" || "));
      assert.equal(clauses[0], item.note ? `${item.line} · ${NOTE}` : item.line);
      const arabic = HAZARDS.map(() => weatherExplanation(item.label, item.points, "ar"));
      assert.equal(new Set(arabic.map((row) => row.line)).size, 1);
      assert.equal(arabic[0].line, item.ar);
      assert.equal(arabic[0].note, item.note ? NOTE_AR : null);
    }
  });

  it("re-scoring an older cluster member uses the shared wording and keeps the points", () => {
    for (const hazard of HAZARDS) {
      for (const label of legacyLabels.severe) {
        const first = computeScore(
          { hazardType: hazard, weatherEscalation: 15, battery: 80, arabicSignalCount: 0, clusterSize: 1, facility: near },
          { weatherLabel: label, signals: [] },
        );
        const grown = rescoreForCluster(first.breakdown, 3);
        assert.equal(grown.breakdown.weather, 15);
        assert.ok(grown.explanation.includes(severeLine), grown.explanation);
        assert.ok(grown.explanation.includes(NOTE));
        assert.ok(grown.explanation.includes("cluster of 3 +10"));
      }
      for (const label of legacyLabels.normal) {
        const grown = rescoreForCluster(computeScore(
          { hazardType: hazard, weatherEscalation: 0, battery: 80, arabicSignalCount: 0, clusterSize: 1, facility: near },
          { weatherLabel: label, signals: [] },
        ).breakdown, 2);
        assert.equal(grown.breakdown.weather, 0);
        assert.ok(grown.explanation.includes(normalLine), grown.explanation);
        assert.equal(grown.explanation.includes(NOTE), false);
        assert.equal(grown.explanation.includes("may delay"), false);
      }
      for (const label of legacyLabels.unavailable) {
        const grown = rescoreForCluster(computeScore(
          { hazardType: hazard, weatherEscalation: 4, battery: 80, arabicSignalCount: 0, clusterSize: 1, facility: near },
          { weatherLabel: label, signals: [] },
        ).breakdown, 2);
        assert.equal(grown.breakdown.weather, 4);
        assert.ok(grown.explanation.includes(storedUnavailableLine));
        assert.ok(grown.explanation.includes(NOTE));
      }
    }
  });

  it("the cap of 100 and the explanation stay consistent when weather pushes a report over the cap", () => {
    const r = computeScore(
      {
        hazardType: "medical",
        weatherEscalation: 15,
        battery: 5,
        arabicSignals: ["flooding", "trapped", "injury"],
        clusterSize: 9,
        facility: { distanceKm: 80, kind: "hospital" },
      },
      { weatherLabel: "Weather: severe: 6.0 mm rain, wind 50 km/h", signals: ["flooding", "trapped", "injury"], injuryKeyword: "إصابة" },
    );
    const b = r.breakdown;
    const raw = b.hazard + b.weather + b.battery + b.cluster + b.text + (b.injury ?? 0) + (b.facility ?? 0);
    assert.equal(b.hazard, 55);
    assert.equal(b.weather, 15);
    assert.equal(b.battery, 15);
    assert.equal(b.cluster, 15);
    assert.equal(b.text, 10);
    assert.equal(b.injury, 30);
    assert.equal(b.facility, 15);
    assert.equal(raw, 155);
    assert.ok(raw > 100);
    assert.equal(r.score, 100);
    assert.equal(r.priority, "critical");
    assert.ok(r.explanation.includes(severeLine));
    assert.ok(r.explanation.includes(NOTE));
    assert.match(r.explanation, /score capped at 100 \(raw total 155\)/);
    assert.equal(r.score, Math.min(100, raw));
  });

  it("a member stored as 'not a factor' takes the shared wording when the cluster grows; a real reading does not", () => {
    const stored = computeScore(
      { hazardType: "medical", weatherEscalation: 0, battery: 80, arabicSignalCount: 0, clusterSize: 1, facility: near },
      { weatherLabel: "Weather not a factor for this hazard", signals: [] },
    );
    const incoming = { escalation: 15, label: "Weather: severe: 6.0 mm rain, wind 50 km/h" };
    const upgraded = applyWeatherOnRescore(stored.breakdown, "Weather not a factor for this hazard", incoming);
    const grown = rescoreForCluster(upgraded, 2);
    assert.equal(grown.breakdown.weather, 15);
    assert.ok(grown.explanation.includes(severeLine));
    assert.ok(grown.explanation.includes(NOTE));
    assert.ok(grown.explanation.includes("cluster of 2 +5"));
    assert.equal(grown.explanation.includes("Weather not a factor"), false);

    const already = computeScore(
      { hazardType: "fire", weatherEscalation: 0, battery: 80, arabicSignalCount: 0, clusterSize: 1, facility: near },
      { weatherLabel: "Weather: normal: 0.0 mm rain, wind 5 km/h", signals: [] },
    );
    const kept = applyWeatherOnRescore(already.breakdown, already.breakdown.meta.weatherLabel, incoming);
    assert.equal(kept, already.breakdown);
    assert.equal(rescoreForCluster(kept, 2).breakdown.weather, 0);
    assert.ok(rescoreForCluster(kept, 2).explanation.includes(normalLine));
    assert.equal(rescoreForCluster(kept, 2).explanation.includes(NOTE), false);
  });

  it("a stored reading keeps its level and points, and a row with no reading stays unrecorded", () => {
    const stored = weatherExplanation("Weather: severe: 2.0 mm rain, wind 10 km/h", 15, "en");
    assert.equal(stored.kind, "severe");
    assert.equal(stored.points, 15);
    assert.equal(stored.line, "Weather: severe: 2.0 mm rain (last 15 min, about 8 mm/h), wind 10 km/h: +15");
    assert.equal(stored.note, NOTE);
    const storedAr = weatherExplanation("Weather: severe: 2.0 mm rain, wind 10 km/h", 15, "ar");
    assert.equal(storedAr.line, "الطقس: شديد: 2.0 ملم مطر (آخر 15 دقيقة، نحو 8 ملم/س)، رياح 10 كم/س: +15");

    for (const label of ["", "Weather not a factor for this hazard"]) {
      const en = weatherExplanation(label, 0, "en");
      const ar = weatherExplanation(label, 0, "ar");
      assert.equal(en.kind, "unrecorded");
      assert.equal(en.note, null);
      assert.equal(en.line, "Weather: not recorded for this report: +0");
      assert.equal(ar.line, "الطقس: غير مسجّل لهذا البلاغ: +0");
      assert.equal(en.line.includes("normal"), false);
      assert.equal(ar.line.includes("عادي"), false);
    }
  });
});


