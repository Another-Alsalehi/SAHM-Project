import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyzeArabic, normalizeArabic } from "../src/lib/arabic";

describe("arabic hazard-context module", () => {
  it("normalises hamza forms, diacritics and tatweel", () => {
    assert.equal(normalizeArabic("إصَابــة"), normalizeArabic("اصابه"));
    assert.equal(normalizeArabic("مدرسة"), normalizeArabic("مدرسه"));
  });

  it("finds signals regardless of hamza spelling", () => {
    assert.deepEqual(analyzeArabic("إصابة في الرأس").signals, ["injury"]);
    assert.deepEqual(analyzeArabic("اصابة في الرأس").signals, ["injury"]);
  });

  it("handles clitic prefixes (و / ال / ب)", () => {
    assert.ok(analyzeArabic("والعائلة محاصرون").signals.includes("trapped"));
    assert.ok(analyzeArabic("الحريق كبير").signals.includes("fire"));
    assert.ok(analyzeArabic("وهناك خطر").signals.includes("danger"));
  });

  it("prototype seed sentence still yields flooding + trapped", () => {
    const s = analyzeArabic("ماء يغمر الطريق والعائلة محاصرون").signals;
    assert.ok(s.includes("flooding") && s.includes("trapped"));
  });

  it("does not match keywords inside unrelated words", () => {
    assert.deepEqual(analyzeArabic("عصير نارنج").signals, []);
    assert.deepEqual(analyzeArabic("مرحبا كيف الحال").signals, []);
  });

  it("v4 flooding: several positives, including dialect stems", () => {
    for (const text of ["الماي طافح في الحوش", "المنسوب يرتفع في الوادي", "الماء يتدفق من السد", "فيضان في مجرى السيل"]) {
      assert.ok(analyzeArabic(text).signals.includes("flooding"), text);
    }
  });

  it("v4 fire: several positives; نارنج is not fire", () => {
    for (const text of ["دخاخين في البيت", "شعلة في المطبخ", "شرار من السخان", "دخن كثيف"]) {
      assert.ok(analyzeArabic(text).signals.includes("fire"), text);
    }
    assert.equal(analyzeArabic("عصير نارنج").signals.includes("fire"), false);
  });

  it("v4 injury: several positives", () => {
    for (const text of ["ما ينبض", "جلطة في الطريق", "نحتاج اسعاف", "شخص دهس"]) {
      assert.ok(analyzeArabic(text).signals.includes("injury"), text);
    }
  });

  it("v4 trapped: several positives", () => {
    for (const text of ["الناس محصورين", "محبوسين في المصعد", "علقت السيارة في الوادي", "انحصرت العائلة"]) {
      assert.ok(analyzeArabic(text).signals.includes("trapped"), text);
    }
  });

  it("v4 danger: several positives", () => {
    for (const text of ["تكفون لحقونا", "فزعة في الحارة", "انقذونا", "تسرب غاز"]) {
      assert.ok(analyzeArabic(text).signals.includes("danger"), text);
    }
  });

  it("v4 collapse: several positives", () => {
    for (const text of ["انخسف الشارع", "تشققات في الجدار", "المنزل منهار", "ركام على الطريق"]) {
      assert.ok(analyzeArabic(text).signals.includes("collapse"), text);
    }
  });

  it("empty / null / english-only text never throws and gives no signal", () => {
    assert.deepEqual(analyzeArabic(null).signals, []);
    assert.deepEqual(analyzeArabic("").signals, []);
    assert.deepEqual(analyzeArabic("Water rising near the bridge").signals, []);
  });

  it("returns each category once and reports which word matched", () => {
    const r = analyzeArabic("حريق حريق وانفجار");
    assert.equal(r.signals.filter((s) => s === "fire").length, 1);
    assert.ok(r.matches.some((m) => m.keyword === "انفجار" && m.signal === "danger"));
  });

  it("negation is OFF by default so existing evaluations keep their numbers", () => {
    assert.deepEqual(analyzeArabic("الحمدلله ما فيه إصابات").signals, ["injury"]);
    assert.deepEqual(analyzeArabic("لا يوجد خطر").signals, ["danger"]);
    assert.equal(analyzeArabic("ما فيه إصابات").negated.length, 0);
  });

  it("negation ON drops a match when a negator is one of the two previous tokens", () => {
    const n = { negation: true } as const;
    assert.deepEqual(analyzeArabic("لا يوجد خطر", n).signals, []);
    assert.ok(analyzeArabic("لا يوجد خطر", n).negated.some((m) => m.signal === "danger"));
    assert.deepEqual(analyzeArabic("الحمدلله ما فيه إصابات", n).signals, []);
    assert.ok(analyzeArabic("الحمدلله ما فيه إصابات", n).negated.some((m) => m.signal === "injury"));
    assert.deepEqual(analyzeArabic("ما في حريق", n).signals, []);
    assert.ok(analyzeArabic("ما في حريق", n).negated.some((m) => m.signal === "fire"));
    assert.deepEqual(analyzeArabic("ولا إصابات", n).signals, []);
    assert.deepEqual(analyzeArabic("إصابة نزيف", n).signals, ["injury"]);
    assert.equal(analyzeArabic("إصابة نزيف", n).negated.length, 0);
  });

  it("negation ON does not drop ينبض / نبض (absence of pulse is itself injury)", () => {
    const n = { negation: true } as const;
    assert.ok(analyzeArabic("شخص ما ينبض اسعاف", n).signals.includes("injury"));
    assert.ok(!analyzeArabic("شخص ما ينبض اسعاف", n).negated.some((m) => m.keyword === "ينبض"));
  });

  it("a negator three or more tokens before the keyword does not suppress it", () => {
    const r = analyzeArabic("لا تقترب من النار", { negation: true });
    assert.ok(r.signals.includes("fire"), `signals=${r.signals.join(",")}`);
  });

  it("text with no negator is unchanged when negation is ON", () => {
    const off = analyzeArabic("ماء يغمر الطريق والعائلة محاصرون");
    const on = analyzeArabic("ماء يغمر الطريق والعائلة محاصرون", { negation: true });
    assert.deepEqual(on.signals, off.signals);
    assert.deepEqual(on.matches, off.matches);
    assert.equal(on.negated.length, 0);
  });

  it("never throws; empty text still returns no signals", () => {
    assert.deepEqual(analyzeArabic(null, { negation: true }), { signals: [], matches: [], negated: [] });
    assert.deepEqual(analyzeArabic("", { negation: true }), { signals: [], matches: [], negated: [] });
  });
});
