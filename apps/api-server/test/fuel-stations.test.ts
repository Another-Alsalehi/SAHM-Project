import assert from "node:assert/strict";
import test from "node:test";
import { FuelStationError, parseFuelOverpass } from "../src/lib/fuel-stations";

test("parseFuelOverpass keeps named nodes and way centres", () => {
  const parsed = parseFuelOverpass({
    elements: [
      { type: "node", id: 11, lat: 23.58, lon: 58.38, tags: { amenity: "fuel", name: "محطة صلالة", brand: "Shell" } },
      { type: "way", id: 22, center: { lat: 23.6, lon: 58.4 }, tags: { amenity: "fuel", operator: "BP" } },
      { type: "way", id: 23, tags: { amenity: "fuel", name: "no centre" } },
      { type: "node", id: 24, tags: { amenity: "fuel" } },
      { type: "node", id: 25, lat: 1, lon: 2, tags: { amenity: "cafe" } },
    ],
  });
  assert.equal(parsed.stations.length, 2);
  assert.equal(parsed.stations[0]?.name, "محطة صلالة");
  assert.equal(parsed.stations[0]?.brand, "Shell");
  assert.deepEqual([parsed.stations[0]?.lat, parsed.stations[0]?.lng], [23.58, 58.38]);
  assert.equal(parsed.stations[1]?.name, null);
  assert.equal(parsed.stations[1]?.brand, "BP");
  assert.deepEqual([parsed.stations[1]?.lat, parsed.stations[1]?.lng], [23.6, 58.4]);
});

test("parseFuelOverpass skips missing coordinates and non-string names", () => {
  const parsed = parseFuelOverpass({
    elements: [
      { type: "node", id: 1, lat: Number.NaN, lon: 58, tags: { amenity: "fuel", name: "bad" } },
      { type: "node", id: 2, lat: 23, lon: 58, tags: { amenity: "fuel", name: 99 } },
      { type: "node", id: 3, lat: 23.1, lon: 58.1, tags: { amenity: "fuel", name: "  ok  ", brand: 12, operator: "  Al Maha  " } },
    ],
  });
  assert.equal(parsed.stations.length, 2);
  assert.equal(parsed.stations[0]?.name, null);
  assert.equal(parsed.stations[1]?.name, "ok");
  assert.equal(parsed.stations[1]?.brand, "Al Maha");
});

test("parseFuelOverpass cuts long names and caps the count at 300", () => {
  const long = "x".repeat(120);
  const elements = Array.from({ length: 305 }, (_, index) => ({
    type: "node",
    id: index + 1,
    lat: 23 + index * 0.0001,
    lon: 58,
    tags: { amenity: "fuel", name: index === 0 ? long : `n${index}` },
  }));
  const parsed = parseFuelOverpass({ elements });
  assert.equal(parsed.stations.length, 300);
  assert.equal(parsed.stations[0]?.name?.length, 80);
  assert.equal(parsed.stations[0]?.name, long.slice(0, 80));
});

test("parseFuelOverpass rejects a document that is not Overpass JSON", () => {
  assert.throws(() => parseFuelOverpass({ remark: "no" }), (error: unknown) => error instanceof FuelStationError && error.status === 502);
});
