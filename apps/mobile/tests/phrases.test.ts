import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chipPhrases, isDangerPhrase, noteHasPhrase, phraseSeparator, phrasesFor, togglePhrase } from "../src/core/phrases";
import { MAX_DESCRIPTION } from "../src/core/types";

const house = "غرق في البيت";
const help = "ساعدوني";
const rising = "الماء يرتفع";

describe("preset phrase chips", () => {
  it("appends a chip to an empty note with no leading space", () => {
    assert.equal(togglePhrase("", house), house);
    assert.equal(togglePhrase("   ", help), help);
  });

  it("joins three chips with an Arabic comma between each sentence", () => {
    const one = togglePhrase("", house);
    const two = togglePhrase(one, help);
    const three = togglePhrase(two, rising);
    assert.equal(one, house);
    assert.equal(two, "غرق في البيت، ساعدوني");
    assert.equal(three, "غرق في البيت، ساعدوني، الماء يرتفع");
    assert.equal(three.includes("  "), false);
  });

  it("joins English chips with a Latin comma", () => {
    const sep = phraseSeparator("en");
    const one = togglePhrase("", "Trapped", MAX_DESCRIPTION, sep);
    const two = togglePhrase(one, "Need rescue", MAX_DESCRIPTION, sep);
    assert.equal(two, "Trapped, Need rescue");
  });

  it("inserts a comma when typed text has no trailing separator", () => {
    assert.equal(togglePhrase("غرق في البيت", help), "غرق في البيت، ساعدوني");
  });

  it("does not add a second separator when typed text already ends with whitespace", () => {
    assert.equal(togglePhrase("غرق في البيت ", help), "غرق في البيت، ساعدوني");
    assert.equal(togglePhrase("غرق في البيت  ", help), "غرق في البيت، ساعدوني");
  });

  it("removes the middle chip of three and collapses leftover commas", () => {
    const three = "غرق في البيت، ساعدوني، الماء يرتفع";
    assert.equal(togglePhrase(three, help), "غرق في البيت، الماء يرتفع");
  });

  it("removes the only chip and leaves an empty note", () => {
    assert.equal(togglePhrase(house, house), "");
  });

  it("detects a phrase typed manually as present (start, middle, end) without matching a substring", () => {
    assert.equal(noteHasPhrase(help, help), true);
    assert.equal(noteHasPhrase("غرق في البيت، ساعدوني الآن", help), true);
    assert.equal(noteHasPhrase("ساعدوني، الماء يرتفع", help), true);
    assert.equal(noteHasPhrase("غرق في البيت، ساعدوني", help), true);
    assert.equal(noteHasPhrase("ساعدوني", "ساعد"), false);
    assert.equal(noteHasPhrase("غرق في البيتساعدوني", help), false);
    assert.equal(togglePhrase("غرق في البيتساعدوني", help), "غرق في البيتساعدوني، ساعدوني");
  });

  it("does not add a phrase that would exceed the 240 character cap or cut it in half", () => {
    const full = "x".repeat(MAX_DESCRIPTION);
    assert.equal(togglePhrase(full, help), full);
    const almost = "x".repeat(MAX_DESCRIPTION - 3);
    assert.equal(togglePhrase(almost, help), almost);
    assert.ok(togglePhrase(almost, help).length <= MAX_DESCRIPTION);
    const sep = phraseSeparator("ar");
    const exactFit = "x".repeat(MAX_DESCRIPTION - help.length - sep.length);
    assert.equal(togglePhrase(exactFit, help), `${exactFit}${sep}${help}`);
    assert.equal(togglePhrase(exactFit, help).length, MAX_DESCRIPTION);
  });
});

describe("medical confirm chips", () => {
  it("keeps the injury stems the server already matches, in clearer wording", () => {
    const medical = chipPhrases("ar").filter((row) => row.hazard === "medical");
    const text = medical.map((row) => row.phrase).join(" ");
    assert.ok(text.includes("مغمى"));
    assert.ok(text.includes("نزيف"));
    assert.ok(text.includes("اختناق"));
    assert.ok(text.includes("نبض"));
    assert.equal(medical.some((row) => row.phrase === "إصابة نزيف"), false);
    assert.equal(medical.some((row) => row.phrase === "لا ينبض"), false);
    assert.ok(phrasesFor("medical").length >= 8);
  });

  it("marks life-threatening medical chips as danger and leaves burns unmarked", () => {
    assert.equal(isDangerPhrase("confirm.phrase.medical.noPulse"), true);
    assert.equal(isDangerPhrase("confirm.phrase.medical.unconscious"), true);
    assert.equal(isDangerPhrase("confirm.phrase.medical.burns"), false);
    assert.equal(isDangerPhrase("confirm.phrase.flood.waterInHouse"), false);
  });
});

describe("confirm chips for every hazard", () => {
  it("uses clearer Arabic and keeps scoring stems, with extra condition phrases", () => {
    const byHazard = (hazard: string) => chipPhrases("ar").filter((row) => row.hazard === hazard).map((row) => row.phrase);

    const flood = byHazard("flood").join(" ");
    assert.ok(flood.includes("وادي"));
    assert.ok(flood.includes("يغرق"));
    assert.ok(flood.includes("سيل"));
    assert.ok(flood.includes("محاصرون"));
    assert.equal(byHazard("flood").includes("عالقين في الوادي"), false);
    assert.equal(byHazard("flood").includes("شخص غارق"), false);
    assert.ok(phrasesFor("flood").length >= 8);

    const storm = byHazard("storm").join(" ");
    assert.ok(storm.includes("عالقون"));
    assert.ok(storm.includes("رياح قوية"));
    assert.ok(storm.includes("تهدم السقف"));
    assert.equal(byHazard("storm").includes("سقف تهدم"), false);
    assert.ok(storm.includes("سقوط"));
    assert.ok(storm.includes("تصدع"));
    assert.ok(storm.includes("اشتداد الأمطار"));
    assert.ok(storm.includes("محاصرون بسبب الأمطار"));
    assert.ok(storm.includes("محاصرون بسبب الصواعق"));
    assert.ok(storm.includes("برد بحجم كبير"));
    assert.equal(byHazard("storm").includes("منزل تصدع"), false);
    assert.equal(byHazard("storm").includes("رياح تهدم البيوت"), false);
    assert.equal(byHazard("storm").includes("رياح قوية تهدم"), false);
    assert.equal(byHazard("storm").includes("عالقين بسبب العاصفة"), false);
    assert.ok(phrasesFor("storm").length >= 12);

    const slide = byHazard("landslide").join(" ");
    assert.ok(slide.includes("ركام"));
    assert.ok(slide.includes("انهيار"));
    assert.ok(slide.includes("انزلاق"));
    assert.ok(slide.includes("منزل انهار بسبب انهيار أرضي"));
    assert.equal(byHazard("landslide").includes("منزل انهار بسبب انزلاق التربة"), false);
    assert.ok(slide.includes("انجراف الأرض"));
    assert.equal(byHazard("landslide").includes("انجراف أرض"), false);
    assert.equal(byHazard("landslide").includes("الطريق منهار"), false);
    assert.ok(phrasesFor("landslide").length >= 9);

    const fire = byHazard("fire").join(" ");
    assert.ok(fire.includes("محاصرون"));
    assert.ok(fire.includes("حريق"));
    assert.ok(fire.includes("دخان"));
    assert.ok(fire.includes("تسرب"));
    assert.ok(phrasesFor("fire").length >= 8);

    const other = byHazard("other").join(" ");
    assert.ok(other.includes("محاصرون"));
    assert.ok(other.includes("انفجار"));
    assert.ok(other.includes("نجدة"));
    assert.ok(other.includes("دهسته"));
    assert.ok(other.includes("إعصار"));
    assert.ok(other.includes("رملية"));
    assert.ok(other.includes("سيول"));
    assert.ok(other.includes("أمطار"));
    assert.ok(phrasesFor("other").length >= 12);
  });

  it("washes life-threatening chips and leaves situational ones unmarked", () => {
    assert.equal(isDangerPhrase("confirm.phrase.flood.drowning"), true);
    assert.equal(isDangerPhrase("confirm.phrase.flood.onRoof"), true);
    assert.equal(isDangerPhrase("confirm.phrase.flood.heavyRain"), false);
    assert.equal(isDangerPhrase("confirm.phrase.storm.trapped"), true);
    assert.equal(isDangerPhrase("confirm.phrase.storm.trappedByRain"), true);
    assert.equal(isDangerPhrase("confirm.phrase.storm.trappedByLightning"), true);
    assert.equal(isDangerPhrase("confirm.phrase.storm.largeHail"), true);
    assert.equal(isDangerPhrase("confirm.phrase.storm.rainIntensifying"), false);
    assert.equal(isDangerPhrase("confirm.phrase.storm.strongWinds"), false);
    assert.equal(isDangerPhrase("confirm.phrase.storm.fallingTrees"), false);
    assert.equal(isDangerPhrase("confirm.phrase.landslide.underRubble"), true);
    assert.equal(isDangerPhrase("confirm.phrase.landslide.houseFromSlide"), true);
    assert.equal(isDangerPhrase("confirm.phrase.landslide.soilSlide"), false);
    assert.equal(isDangerPhrase("confirm.phrase.fire.childrenTrapped"), true);
    assert.equal(isDangerPhrase("confirm.phrase.fire.carFire"), false);
    assert.equal(isDangerPhrase("confirm.phrase.other.explosion"), true);
    assert.equal(isDangerPhrase("confirm.phrase.other.cyclone"), true);
    assert.equal(isDangerPhrase("confirm.phrase.other.flashFloods"), true);
    assert.equal(isDangerPhrase("confirm.phrase.other.heavyRain"), false);
    assert.equal(isDangerPhrase("confirm.phrase.other.injured"), false);
  });
});
