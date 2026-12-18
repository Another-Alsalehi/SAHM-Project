import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { BATTERY_CRITICAL_PCT, BATTERY_WARN_PCT, batteryTone } from "../src/core/batteryUi";
import { paletteFor } from "../src/theme/palette";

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

describe("batteryTone", () => {
  it("marks ≤15 critical, ≤30 warn, above ok, null unknown", () => {
    assert.equal(batteryTone(15), "critical");
    assert.equal(batteryTone(14), "critical");
    assert.equal(batteryTone(30), "warn");
    assert.equal(batteryTone(16), "warn");
    assert.equal(batteryTone(31), "ok");
    assert.equal(batteryTone(69), "ok");
    assert.equal(batteryTone(null), "unknown");
  });
});

describe("battery UI thresholds stay aligned with server config", () => {
  it("matches BATTERY_LOW / BATTERY_MID from apps/api-server/src/config.ts", () => {
    const src = readFileSync(new URL("../../../apps/api-server/src/config.ts", import.meta.url), "utf8");
    const low = Number(src.match(/export const BATTERY_LOW = (\d+)/)?.[1]);
    const mid = Number(src.match(/export const BATTERY_MID = (\d+)/)?.[1]);
    assert.equal(BATTERY_CRITICAL_PCT, low);
    assert.equal(BATTERY_WARN_PCT, mid);
  });
});

describe("offline amber message contrast (WCAG AA)", () => {
  it("amber text on amberBg is ≥ 4.5:1 in light and dark", () => {
    for (const scheme of ["light", "dark"] as const) {
      const p = paletteFor(scheme);
      const ratio = contrast(p.amber, p.amberBg);
      assert.ok(ratio >= 4.5, `${scheme} amber on amberBg = ${ratio.toFixed(2)}`);
    }
  });

  it("emergency number white on emergencyBg is ≥ 4.5:1", () => {
    for (const scheme of ["light", "dark"] as const) {
      const p = paletteFor(scheme);
      assert.ok(contrast("#FFFFFF", p.emergencyBg) >= 4.5, scheme);
    }
  });
});
