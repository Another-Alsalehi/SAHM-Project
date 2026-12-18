import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BASE_MAPS,
  BASE_MAP_CHOICES,
  isBaseMapChoice,
  readBaseMapChoice,
  resolveBaseMapStyle,
  writeBaseMapChoice,
  type BaseMapChoice,
} from "./baseMap.ts";

function memoryStorage(seed: Record<string, string> = {}): Storage {
  const data = { ...seed };
  return {
    get length() {
      return Object.keys(data).length;
    },
    clear() {
      for (const key of Object.keys(data)) delete data[key];
    },
    getItem(key: string) {
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key]! : null;
    },
    key(index: number) {
      return Object.keys(data)[index] ?? null;
    },
    removeItem(key: string) {
      delete data[key];
    },
    setItem(key: string, value: string) {
      data[key] = String(value);
    },
  };
}

describe("resolveBaseMapStyle", () => {
  it("Auto follows the dashboard theme: Street in light, Dark in dark", () => {
    assert.deepEqual(resolveBaseMapStyle("auto", { dark: false, fieldFocus: false }), {
      style: "street",
      satelliteBlocked: false,
    });
    assert.deepEqual(resolveBaseMapStyle("auto", { dark: true, fieldFocus: false }), {
      style: "dark",
      satelliteBlocked: false,
    });
  });

  it("an explicit choice overrides Auto", () => {
    for (const choice of ["street", "dark", "terrain", "satellite"] as const) {
      assert.equal(resolveBaseMapStyle(choice, { dark: true, fieldFocus: false }).style, choice);
      assert.equal(resolveBaseMapStyle(choice, { dark: false, fieldFocus: false }).style, choice);
    }
  });

  it("Field Focus blocks Satellite and falls back to Street without changing other styles", () => {
    const blocked = resolveBaseMapStyle("satellite", { dark: true, fieldFocus: true });
    assert.deepEqual(blocked, { style: "street", satelliteBlocked: true });
    assert.equal(resolveBaseMapStyle("terrain", { dark: false, fieldFocus: true }).style, "terrain");
    assert.equal(resolveBaseMapStyle("dark", { dark: false, fieldFocus: true }).style, "dark");
    assert.equal(resolveBaseMapStyle("auto", { dark: true, fieldFocus: true }).style, "dark");
  });

  it("turning Field Focus off restores the Satellite choice", () => {
    assert.equal(resolveBaseMapStyle("satellite", { dark: false, fieldFocus: true }).style, "street");
    assert.equal(resolveBaseMapStyle("satellite", { dark: false, fieldFocus: false }).style, "satellite");
  });
});

describe("base map storage", () => {
  it("reads Auto when storage is missing, empty, or invalid", () => {
    assert.equal(readBaseMapChoice(null), "auto");
    assert.equal(readBaseMapChoice(memoryStorage()), "auto");
    assert.equal(readBaseMapChoice(memoryStorage({ "sahm.baseMap": "nope" })), "auto");
  });

  it("round-trips a valid choice", () => {
    const store = memoryStorage();
    assert.equal(writeBaseMapChoice("terrain", store), true);
    assert.equal(readBaseMapChoice(store), "terrain");
  });

  it("survives a blocked storage write and read", () => {
    const blocked: Pick<Storage, "getItem" | "setItem"> = {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("blocked");
      },
    };
    assert.equal(writeBaseMapChoice("satellite", blocked), false);
    assert.equal(readBaseMapChoice(blocked), "auto");
  });

  it("accepts only the five known choices", () => {
    for (const choice of BASE_MAP_CHOICES) assert.equal(isBaseMapChoice(choice), true);
    assert.equal(isBaseMapChoice("hybrid"), false);
    assert.equal(isBaseMapChoice(""), false);
  });
});

describe("base map attribution", () => {
  it("every style has a non-empty attribution that credits Esri", () => {
    for (const style of ["street", "dark", "terrain", "satellite"] as const) {
      const attr = BASE_MAPS[style].attribution;
      assert.ok(attr.length > 40, `${style} attribution too short`);
      assert.match(attr, /Esri/i, `${style} must credit Esri`);
    }
  });

  it("Satellite attribution names imagery providers", () => {
    assert.match(BASE_MAPS.satellite.attribution, /Earthstar Geographics/i);
    assert.match(BASE_MAPS.satellite.attribution, /Vantor|DigitalGlobe|Maxar/i);
  });

  it("Terrain attribution names topographic sources", () => {
    assert.match(BASE_MAPS.terrain.attribution, /USGS/i);
    assert.match(BASE_MAPS.terrain.attribution, /GEBCO|OpenStreetMap/i);
  });
});

describe("base map tile limits", () => {
  it("sets maxNativeZoom and maxZoom so the map never requests empty high-zoom cells", () => {
    for (const style of Object.keys(BASE_MAPS) as Array<keyof typeof BASE_MAPS>) {
      const cfg = BASE_MAPS[style];
      assert.ok(cfg.maxNativeZoom >= 16, style);
      assert.ok(cfg.maxZoom >= cfg.maxNativeZoom, style);
      assert.ok(cfg.url.includes("server.arcgisonline.com"), style);
    }
  });

  it("uses the measured per-style maxNativeZoom caps with maxZoom 20", () => {
    assert.equal(BASE_MAPS.dark.maxNativeZoom, 16);
    assert.equal(BASE_MAPS.street.maxNativeZoom, 17);
    assert.equal(BASE_MAPS.terrain.maxNativeZoom, 17);
    assert.equal(BASE_MAPS.satellite.maxNativeZoom, 18);
    for (const style of ["street", "dark", "terrain", "satellite"] as const) {
      assert.equal(BASE_MAPS[style].maxZoom, 20, style);
      assert.ok(BASE_MAPS[style].maxZoom >= BASE_MAPS[style].maxNativeZoom, style);
    }
  });
});

// Keep TypeScript from dropping the choice union in the test file.
void (null as unknown as BaseMapChoice);
