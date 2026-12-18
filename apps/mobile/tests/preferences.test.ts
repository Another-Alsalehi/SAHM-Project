import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dictionaries } from "../src/i18n/dictionary";
import {
  parseLang,
  parseThemePreference,
  resolveScheme,
  rtlFlagsFor,
} from "../src/state/preferencesLogic";
import { hazardAccent, paletteFor, tileScrim } from "../src/theme/palette";

/** WCAG relative-luminance contrast, used to lock the home-screen label colours. */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const channel = (n: number) => {
      const c = n / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    const h = hex.replace("#", "");
    const r = channel(parseInt(h.slice(0, 2), 16));
    const g = channel(parseInt(h.slice(2, 4), 16));
    const bl = channel(parseInt(h.slice(4, 6), 16));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("language preference", () => {
  it("accepts only ar and en", () => {
    assert.equal(parseLang("ar"), "ar");
    assert.equal(parseLang("en"), "en");
    assert.equal(parseLang(null), null);
    assert.equal(parseLang(""), null);
    assert.equal(parseLang("fr"), null);
    assert.equal(parseLang("AR"), null);
  });

  it("keeps allowRTL true for both languages so Arabic can switch back to RTL", () => {
    assert.deepEqual(rtlFlagsFor("ar"), { allowRTL: true, forceRTL: true });
    assert.deepEqual(rtlFlagsFor("en"), { allowRTL: true, forceRTL: false });
  });
});

describe("theme preference", () => {
  it("accepts light, dark and system", () => {
    assert.equal(parseThemePreference("light"), "light");
    assert.equal(parseThemePreference("dark"), "dark");
    assert.equal(parseThemePreference("system"), "system");
    assert.equal(parseThemePreference(null), null);
    assert.equal(parseThemePreference("auto"), null);
  });

  it("follows the phone when the preference is system, otherwise uses the saved choice", () => {
    assert.equal(resolveScheme("system", "dark"), "dark");
    assert.equal(resolveScheme("system", "light"), "light");
    assert.equal(resolveScheme("dark", "light"), "dark");
    assert.equal(resolveScheme("light", "dark"), "light");
  });

  it("dark and light palettes keep the same semantic keys", () => {
    const light = paletteFor("light");
    const dark = paletteFor("dark");
    assert.deepEqual(Object.keys(light), Object.keys(dark));
    assert.notEqual(light.bg, dark.bg);
    assert.equal(light.crimson, "#C8325A");
    assert.equal(light.tileLabel, "#FFFFFF");
    assert.ok(contrast(light.tileLabel, light.tileScrim) >= 4.5);
    assert.ok(contrast(light.emergencyText, light.emergencyBg) >= 4.5);
    assert.ok(contrast(light.onColor, light.crimson) >= 4.5);
    assert.ok(contrast(dark.onColor, dark.crimson) >= 4.5);
    assert.equal(light.hazardFlood, dark.hazardFlood);
    assert.notEqual(light.hazardFire, light.hazardMedical);
    for (const [name, hex] of Object.entries(hazardAccent)) {
      assert.ok(contrast(tileScrim, hex) >= 4.5, `${name} accent needs a dark label`);
    }
  });
});

describe("settings copy", () => {
  it("ships a single-language theme title and the three theme options in both languages", () => {
    assert.equal(dictionaries.en["settings.theme"], "Theme");
    assert.equal(dictionaries.ar["settings.theme"], "المظهر");
    assert.equal(dictionaries.en["settings.themeLight"], "Light");
    assert.equal(dictionaries.ar["settings.themeDark"], "داكن");
    assert.ok(dictionaries.en["settings.themeSystem"]);
    assert.ok(dictionaries.ar["settings.themeSystem"]);
  });
});
