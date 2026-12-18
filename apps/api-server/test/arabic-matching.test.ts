import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyzeArabic, normalizeArabic } from "../src/lib/arabic";
import { computeScore } from "../src/lib/scoring";

const ON = { negation: true } as const;
const EMPTY = { signals: [], matches: [], negated: [] };

describe("arabic normalisation: one rule per row", () => {
  const rows: Array<[string, string, string, string]> = [
    ["alef with hamza above", "أحمد", "احمد", "أ -> ا"],
    ["alef with madda", "آمن", "امن", "آ -> ا"],
    ["alef wasla", "ٱلحريق", "الحريق", "ٱ -> ا"],
    ["alef maqsura", "مستشفى", "مستشفي", "ى -> ي"],
    ["hamza on ya", "طوارئ", "طواري", "ئ -> ي"],
    ["hamza on waw", "مؤذي", "موذي", "ؤ -> و"],
    ["tanwin marks", "كتابًا", "كتابا", "U+064B removed"],
    ["shadda and sukun", "شَدّْ", "شد", "U+0651 and U+0652 removed"],
    ["superscript alef", "هٰذا", "هذا", "U+0670 removed"],
    ["Quranic annotation mark", "بسۡم", "بسم", "U+06E1 removed"],
    ["Persian ya", "طوار\u06CC", "طواري", "U+06CC -> ي"],
    ["Persian kaf", "\u06A9سر", "\u0643سر", "U+06A9 -> ك"],
    ["Latin letters are lower-cased", "SOS Fire", "sos fire", "toLowerCase"],
  ];
  for (const [name, input, want, rule] of rows) {
    it(`${name} (${rule})`, () => {
      assert.equal(normalizeArabic(input), want);
    });
  }

  it("normalising twice changes nothing more", () => {
    const samples = ["إصَابــة ٱلمُؤَذِّي ئى ة", "ﷲ", "Fire! حَرِيقٌ", "\u06CC\u06A9"];
    for (const text of samples) {
      const once = normalizeArabic(text);
      assert.equal(normalizeArabic(once), once, text);
    }
  });
});

describe("arabic matching survives how people actually type", () => {
  it("ta-marbuta typed as ha still matches (شعلة)", () => {
    assert.deepEqual(analyzeArabic("شعله في المطبخ").signals, ["fire"]);
  });

  it("alef-maqsura typed as ya still matches (مغمى)", () => {
    assert.deepEqual(analyzeArabic("مغمي عليه").signals, ["injury"]);
  });

  it("diacritics inside the word do not hide it", () => {
    assert.deepEqual(analyzeArabic("الحَرِيقُ كبير").signals, ["fire"]);
  });

  it("tatweel inside the word does not hide it", () => {
    assert.deepEqual(analyzeArabic("حـريـق").signals, ["fire"]);
  });
});

describe("arabic clitic prefixes: exactly one is removed", () => {
  const prefixed: Array<[string, string]> = [
    ["و", "وحريق"],
    ["وال", "والحريق"],
    ["ف", "فحريق"],
    ["ب", "بحريق"],
    ["ل", "لحريق"],
    ["ك", "كحريق"],
  ];
  for (const [prefix, word] of prefixed) {
    it(`prefix ${prefix} is removed: ${word}`, () => {
      const r = analyzeArabic(word);
      assert.deepEqual(r.signals, ["fire"]);
      assert.equal(r.matches[0]?.keyword, "حريق");
    });
  }

  it("a second prefix is not removed (وبالحريق is و + بال + stem)", () => {
    assert.deepEqual(analyzeArabic("وبالحريق"), EMPTY);
  });

  it("a prefix and a plural suffix work together (بالمحاصرين)", () => {
    assert.deepEqual(analyzeArabic("بالمحاصرين").signals, ["trapped"]);
  });
});

describe("arabic text turned into score points (real text, production negation setting)", () => {
  const score = (text: string) => {
    const a = analyzeArabic(text, ON);
    const r = computeScore(
      { hazardType: "other", weatherEscalation: 0, battery: 80, arabicSignals: a.signals, clusterSize: 1, facility: null },
      { weatherLabel: "n/a", signals: a.signals },
    );
    return { signals: a.signals, text: r.breakdown.text, injury: r.breakdown.injury ?? 0, total: r.score, hazard: r.breakdown.hazard };
  };

  it("one category is +5 however many of its words appear", () => {
    const r = score("حريق نار دخان حريق");
    assert.deepEqual(r.signals, ["fire"]);
    assert.equal(r.text, 5);
    assert.equal(r.injury, 0);
  });

  it("two categories are +10", () => {
    const r = score("ماء حريق");
    assert.deepEqual(r.signals, ["flooding", "fire"]);
    assert.equal(r.text, 10);
  });

  it("three and five categories stay at +10", () => {
    assert.equal(score("ماء حريق محاصرون").text, 10);
    const five = score("ماء حريق محاصرون خطر انهيار");
    assert.equal(five.signals.length, 5);
    assert.equal(five.text, 10);
  });

  it("injury alone is +30 and adds nothing to the text component", () => {
    const r = score("إصابة");
    assert.deepEqual(r.signals, ["injury"]);
    assert.equal(r.text, 0);
    assert.equal(r.injury, 30);
    assert.equal(r.total, r.hazard + 30);
  });

  it("injury with five other categories is +30 on top of the capped +10", () => {
    const r = score("إصابة ماء حريق محاصرون خطر انهيار");
    assert.equal(r.signals.length, 6);
    assert.equal(r.text, 10);
    assert.equal(r.injury, 30);
    assert.equal(r.total, r.hazard + 40);
  });

  it("a negated category earns nothing while an un-negated one still does", () => {
    const r = score("لا يوجد حريق لكن الماء يغمر");
    assert.deepEqual(r.signals, ["flooding"]);
    assert.equal(r.text, 5);
  });
});

describe("arabic negation", () => {
  const negators = ["ماله", "مافي", "مافيه", "بدون", "لم", "لن", "ليس", "غير", "عدم"];
  for (const negator of negators) {
    it(`negator ${negator} drops the match when enabled and is ignored by default`, () => {
      const text = `${negator} حريق`;
      const on = analyzeArabic(text, ON);
      assert.deepEqual(on.signals, []);
      assert.deepEqual(on.negated.map((m) => m.signal), ["fire"]);
      assert.deepEqual(analyzeArabic(text).signals, ["fire"]);
    });
  }

  it("the exempt word نبض (bare) is kept: no pulse is itself the injury signal", () => {
    const r = analyzeArabic("لا نبض عنده", ON);
    assert.ok(r.signals.includes("injury"));
    assert.equal(r.negated.some((m) => m.keyword === "نبض"), false);
  });

  it("negation only removes the word it governs", () => {
    const r = analyzeArabic("ما في حريق لكن غرق", ON);
    assert.deepEqual(r.signals, ["flooding"]);
    assert.deepEqual(r.negated.map((m) => m.signal), ["fire"]);
  });

  it("a negator after the keyword does not suppress it", () => {
    assert.deepEqual(analyzeArabic("حريق لا", ON).signals, ["fire"]);
  });

  it("English negation words are not negators", () => {
    assert.deepEqual(analyzeArabic("no not never حريق", ON).signals, ["fire"]);
  });

  it("negation: false behaves exactly like the default", () => {
    assert.deepEqual(analyzeArabic("لا حريق", { negation: false }), analyzeArabic("لا حريق"));
    assert.deepEqual(analyzeArabic("لا حريق", { negation: false }).signals, ["fire"]);
  });
});

describe("arabic module input robustness", () => {
  it("no usable text of any kind gives an empty analysis", () => {
    assert.deepEqual(analyzeArabic(undefined), EMPTY);
    assert.deepEqual(analyzeArabic("   \n\t\u00a0 "), EMPTY);
    assert.deepEqual(analyzeArabic("\u200f\u200e", ON), EMPTY);
  });

  it("Arabic words inside English text are found and English words match nothing", () => {
    const r = analyzeArabic("Flood water ماء يغمر the road, fire help", ON);
    assert.deepEqual(r.signals, ["flooding"]);
    assert.deepEqual(r.matches.map((m) => m.keyword), ["ماء", "يغمر"]);
  });

  it("Arabic punctuation separates words", () => {
    assert.deepEqual(analyzeArabic("حريق،غرق؟").signals, ["flooding", "fire"]);
  });

  it("very long text gives the same answer as the short text and costs linear work", () => {
    const unit = "ماء يغمر الطريق والعائلة محاصرون ";
    const one = analyzeArabic(unit, ON);
    const repeats = 3000;
    const started = performance.now();
    const long = analyzeArabic(unit.repeat(repeats), ON);
    const elapsedMs = performance.now() - started;
    assert.ok(unit.repeat(repeats).length > 90_000);
    assert.deepEqual(long.signals, one.signals);
    assert.equal(long.matches.length, one.matches.length * repeats);
    assert.equal(long.negated.length, 0);
    assert.ok(elapsedMs < 5000, `100k characters took ${Math.round(elapsedMs)} ms`);
  });

  it("one 100,000-character token with no spaces neither hangs nor matches", () => {
    const started = performance.now();
    const r = analyzeArabic("ا".repeat(100_000), ON);
    assert.deepEqual(r, EMPTY);
    assert.ok(performance.now() - started < 5000);
  });
});
