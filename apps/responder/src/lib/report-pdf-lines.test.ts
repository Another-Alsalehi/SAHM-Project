import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  FSI,
  LRI,
  PDI,
  pdfFacilityValue,
  pdfSignedPoints,
  pdfWeatherLine,
  stripBidiIsolates,
} from "./report-pdf-lines.ts";

describe("pdfSignedPoints", () => {
  it("keeps English signed numbers unchanged", () => {
    assert.equal(pdfSignedPoints(45, "ltr"), "+45");
    assert.equal(pdfSignedPoints(4, "ltr"), "+4");
    assert.equal(pdfSignedPoints(15, "ltr"), "+15");
    assert.equal(pdfSignedPoints(0, "ltr"), "0");
  });

  it("isolates Arabic signed numbers so they still read +45, +4, +15", () => {
    assert.equal(pdfSignedPoints(45, "rtl"), `${LRI}+45${PDI}`);
    assert.equal(pdfSignedPoints(4, "rtl"), `${LRI}+4${PDI}`);
    assert.equal(pdfSignedPoints(15, "rtl"), `${LRI}+15${PDI}`);
    assert.equal(stripBidiIsolates(pdfSignedPoints(45, "rtl")), "+45");
    assert.equal(stripBidiIsolates(pdfSignedPoints(4, "rtl")), "+4");
    assert.equal(stripBidiIsolates(pdfSignedPoints(15, "rtl")), "+15");
  });

  it("does not change the numeric value", () => {
    for (const n of [0, 4, 8, 15, 45]) {
      const visible = stripBidiIsolates(pdfSignedPoints(n, "rtl"));
      if (n === 0) assert.equal(visible, "0");
      else assert.equal(visible, `+${n}`);
      assert.equal(stripBidiIsolates(pdfSignedPoints(n, "ltr")), visible);
    }
  });
});

describe("pdfFacilityValue", () => {
  const arabicName = "مركز شرطة صلالة";

  it("keeps an Arabic facility name before the distance in English, with km", () => {
    const line = pdfFacilityValue(arabicName, 30.09, "ltr");
    assert.equal(line, `${FSI}${arabicName}${PDI} · ${LRI}30.09 km${PDI}`);
    assert.equal(stripBidiIsolates(line), `${arabicName} · 30.09 km`);
    assert.match(stripBidiIsolates(line), /· 30\.09 km$/);
    assert.ok(stripBidiIsolates(line).startsWith(arabicName));
    assert.ok(!stripBidiIsolates(line).includes("كم"));
  });

  it("prints كم in the Arabic PDF and keeps the distance after the name", () => {
    const line = pdfFacilityValue(arabicName, 30.09, "rtl");
    assert.equal(stripBidiIsolates(line), `${arabicName} · 30.09 كم`);
    assert.match(stripBidiIsolates(line), /· 30\.09 كم$/);
    assert.ok(!stripBidiIsolates(line).endsWith("km"));
  });

  it("does not change the distance number", () => {
    assert.equal(stripBidiIsolates(pdfFacilityValue(arabicName, 30.09, "ltr")).includes("30.09"), true);
    assert.equal(stripBidiIsolates(pdfFacilityValue(arabicName, 30.09, "rtl")).includes("30.09"), true);
  });
});

describe("pdfWeatherLine", () => {
  it("puts +0 after the wind unit in English", () => {
    const rain = "0.0 mm rain (last 15 min, about 0 mm/h) · wind 7 km/h";
    const line = pdfWeatherLine({
      weatherLabel: "Weather",
      kindLabel: "Normal",
      rainWind: rain,
      points: 0,
      dir: "ltr",
    });
    assert.equal(line, "Weather · Normal · 0.0 mm rain (last 15 min, about 0 mm/h) · wind 7 km/h · +0");
  });

  it("isolates +0 in Arabic without changing the number", () => {
    const line = pdfWeatherLine({
      weatherLabel: "الطقس",
      kindLabel: "عادي",
      rainWind: "0.0 مم مطر",
      points: 0,
      dir: "rtl",
    });
    assert.equal(stripBidiIsolates(line).endsWith("· +0"), true);
    assert.equal(stripBidiIsolates(line).includes("+0"), true);
  });
});
