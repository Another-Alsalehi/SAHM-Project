import assert from "node:assert/strict";
import { register } from "node:module";
import { beforeEach, describe, it } from "node:test";

/**
 * geofence.ts imports "./zoneGeometry" without an extension, which Node's type stripping
 * cannot resolve on its own (Vite can). This hook only appends ".ts" for that lookup; the
 * production file is imported unchanged.
 */
register(
  "data:text/javascript," +
    encodeURIComponent(
      `export async function resolve(s, c, next) {
        try { return await next(s, c); }
        catch (e) { if (e && e.code === "ERR_MODULE_NOT_FOUND" && s.startsWith(".")) return next(s + ".ts", c); throw e; }
      }`,
    ),
);

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string) {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string) {
    this.map.set(key, String(value));
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  keys() {
    return [...this.map.keys()];
  }
}

const ZONES_KEY = "sahm.geofence.zones";
type Geofence = typeof import("./geofence.ts");

let storage: MemoryStorage;
let loads = 0;
/** A fresh copy of the module, like a page reload: its start-up code reads whatever is in localStorage. */
const load = async (): Promise<Geofence> => {
  loads += 1;
  const url = new URL("./geofence.ts", import.meta.url);
  url.searchParams.set("load", String(loads));
  return (await import(url.href)) as Geofence;
};

const square = (lat: number, lng: number, size = 0.1): Array<[number, number]> => [
  [lat, lng],
  [lat, lng + size],
  [lat + size, lng + size],
  [lat + size, lng],
];

beforeEach(() => {
  storage = new MemoryStorage();
  (globalThis as { localStorage?: unknown }).localStorage = storage;
});

describe("watch zones: naming", () => {
  it("new zones are named A, B, C in the order they are added", async () => {
    const g = await load();
    const names = [square(23.5, 58.3), square(23.5, 58.6), square(23.5, 58.9)].map((ring) => {
      const r = g.addZone(ring);
      assert.equal(r.ok, true);
      return r.ok ? r.zone.name : null;
    });
    assert.deepEqual(names, ["A", "B", "C"]);
    const stored = JSON.parse(storage.getItem(ZONES_KEY)!) as Array<{ name: string }>;
    assert.deepEqual(stored.map((z) => z.name), ["A", "B", "C"]);
  });
});

describe("watch zones: overlap is not allowed", () => {
  it("a zone that overlaps an existing one is refused, stores nothing and does not use up a name", async () => {
    const g = await load();
    assert.equal(g.addZone(square(23.5, 58.3)).ok, true);
    const before = storage.getItem(ZONES_KEY);

    assert.deepEqual(g.addZone(square(23.55, 58.35)), { ok: false, reason: "overlap" });
    assert.equal(storage.getItem(ZONES_KEY), before);

    const next = g.addZone(square(23.5, 58.6));
    assert.equal(next.ok && next.zone.name, "B");
  });

  it("overlap with any saved zone counts, not only the first one", async () => {
    const g = await load();
    g.addZone(square(23.5, 58.3));
    g.addZone(square(23.5, 58.6));
    assert.deepEqual(g.addZone(square(23.55, 58.65)), { ok: false, reason: "overlap" });
  });
});

describe("watch zones: storage", () => {
  it("zones live only in localStorage: no network call, only sahm.geofence keys, and they survive a reload", async () => {
    const calls: string[] = [];
    const g0 = globalThis as { fetch?: unknown; XMLHttpRequest?: unknown };
    const realFetch = g0.fetch;
    g0.fetch = () => {
      calls.push("fetch");
      throw new Error("zones must not use the network");
    };
    g0.XMLHttpRequest = function XMLHttpRequest() {
      calls.push("xhr");
      throw new Error("zones must not use the network");
    };
    try {
      const g = await load();
      const added = g.addZone(square(23.5, 58.3));
      assert.equal(added.ok, true);
      g.renameZone(added.ok ? added.zone.id : "", "Wadi north");
      assert.deepEqual(calls, []);
    } finally {
      g0.fetch = realFetch;
      delete g0.XMLHttpRequest;
    }
    assert.ok(storage.keys().length > 0);
    assert.ok(storage.keys().every((key) => key.startsWith("sahm.geofence.")), storage.keys().join(","));

    const reloaded = await load();
    assert.equal(reloaded.zoneForPoint(23.55, 58.35)?.name, "Wadi north");
  });
});

describe("watch zones: a corrupt localStorage value never crashes", () => {
  it("text that is not JSON: the page loads with no zones and a new zone repairs the value", async () => {
    storage.setItem(ZONES_KEY, "{not json");
    const g = await load();
    assert.equal(g.zoneForPoint(23.55, 58.35), null);
    const added = g.addZone(square(23.5, 58.3));
    assert.equal(added.ok && added.zone.name, "A");
    assert.equal(Array.isArray(JSON.parse(storage.getItem(ZONES_KEY)!)), true);
  });

  it("valid JSON of the wrong shape is treated as no zones", async () => {
    for (const value of ['{"zones":[]}', "42", "null", '"A"']) {
      storage.setItem(ZONES_KEY, value);
      const g = await load();
      assert.equal(g.zoneForPoint(23.55, 58.35), null, value);
      const added = g.addZone(square(23.5, 58.3));
      assert.equal(added.ok && added.zone.name, "A", value);
    }
  });

  it("a list with some broken entries keeps the good zone and drops the bad ones", async () => {
    const good = { id: "keep", name: "A", ring: square(23.5, 58.3) };
    storage.setItem(
      ZONES_KEY,
      JSON.stringify([
        good,
        null,
        "text",
        { id: 7, name: "no string id", ring: square(24, 58) },
        { id: "short", name: "X", ring: [[1, 2], [3, 4]] },
        { id: "nan", name: "Y", ring: [[0, 0], [0, 1], ["x", 1]] },
      ]),
    );
    const g = await load();
    assert.equal(g.zoneForPoint(23.55, 58.35)?.id, "keep");
    const added = g.addZone(square(23.5, 58.6));
    assert.equal(added.ok && added.zone.name, "B");
    const stored = JSON.parse(storage.getItem(ZONES_KEY)!) as Array<{ id: string }>;
    assert.equal(stored.length, 2);
    assert.equal(stored[0]!.id, "keep");
  });

  it("corrupt seen and alert lists do not stop new reports being checked", async () => {
    const g = await load();
    g.addZone(square(23.5, 58.3));
    storage.setItem("sahm.geofence.seen", "][");
    storage.setItem("sahm.geofence.alerts", '{"a":1}');
    assert.doesNotThrow(() => g.noteGeofenceArrivals([{ id: "r1", latitude: 23.55, longitude: 58.35 }]));
    assert.doesNotThrow(() => g.noteGeofenceArrivals([{ id: "r1", latitude: 23.55, longitude: 58.35 }, { id: "r2", latitude: 23.56, longitude: 58.36 }]));
    const alerts = JSON.parse(storage.getItem("sahm.geofence.alerts")!) as string[];
    assert.deepEqual(alerts, ["r2"]);
  });
});
