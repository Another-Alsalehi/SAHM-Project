import assert from "node:assert/strict";
import test from "node:test";
import { WadiError, parseOverpass, sampleLine } from "../src/lib/wadis";

test("parseOverpass keeps named channels and drops incomplete ways", () => {
  const parsed = parseOverpass({
    elements: [
      { type: "way", id: 7, tags: { waterway: "river", name: "وادي عدي" }, geometry: [{ lat: 23.5, lon: 58.4 }, { lat: 23.51, lon: 58.41 }] },
      { type: "way", id: 8, tags: { waterway: "stream" }, geometry: [{ lat: 1, lon: 2 }] },
      { type: "node", id: 9 },
    ],
  });
  assert.equal(parsed.lines.length, 1);
  assert.equal(parsed.lines[0]?.name, "وادي عدي");
  assert.equal(parsed.lines[0]?.kind, "river");
  assert.deepEqual(parsed.lines[0]?.points, [[23.5, 58.4], [23.51, 58.41]]);
});

test("parseOverpass rejects a document that is not Overpass JSON", () => {
  assert.throws(() => parseOverpass({ remark: "no" }), (error: unknown) => error instanceof WadiError && error.status === 502);
});

test("sampleLine keeps both ends", () => {
  const points = Array.from({ length: 10 }, (_, index) => [index, index] as [number, number]);
  const sampled = sampleLine(points, 4);
  assert.deepEqual(sampled, [[0, 0], [3, 3], [6, 6], [9, 9]]);
});
