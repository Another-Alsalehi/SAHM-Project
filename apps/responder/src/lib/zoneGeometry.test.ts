import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  indexToZoneName,
  nextZoneName,
  ringContains,
  ringsInterfere,
  segmentsIntersect,
} from "./zoneGeometry.ts";

/** Unit square approx around Muscat for readable fixtures. */
const A: Array<[number, number]> = [
  [23.5, 58.3],
  [23.5, 58.4],
  [23.6, 58.4],
  [23.6, 58.3],
];

describe("ringContains", () => {
  it("treats an interior point as inside", () => {
    assert.equal(ringContains(23.55, 58.35, A), true);
  });

  it("treats an exterior point as outside", () => {
    assert.equal(ringContains(23.7, 58.5, A), false);
  });

  it("counts a boundary point as inside (documented for zone tagging)", () => {
    assert.equal(ringContains(23.5, 58.35, A), true);
    assert.equal(ringContains(23.55, 58.3, A), true);
  });

  it("counts a vertex as inside", () => {
    assert.equal(ringContains(23.5, 58.3, A), true);
  });
});

describe("segmentsIntersect", () => {
  it("detects a proper crossing", () => {
    assert.equal(segmentsIntersect([0, 0], [2, 2], [0, 2], [2, 0]), true);
  });

  it("detects a shared endpoint (touching)", () => {
    assert.equal(segmentsIntersect([0, 0], [1, 0], [1, 0], [2, 0]), true);
  });

  it("returns false for disjoint segments", () => {
    assert.equal(segmentsIntersect([0, 0], [1, 0], [0, 1], [1, 1]), false);
  });
});

describe("ringsInterfere", () => {
  it("detects overlapping interiors", () => {
    const b: Array<[number, number]> = [
      [23.55, 58.35],
      [23.55, 58.45],
      [23.65, 58.45],
      [23.65, 58.35],
    ];
    assert.equal(ringsInterfere(A, b), true);
  });

  it("detects rings that only touch at an edge", () => {
    const touching: Array<[number, number]> = [
      [23.5, 58.4],
      [23.5, 58.5],
      [23.6, 58.5],
      [23.6, 58.4],
    ];
    assert.equal(ringsInterfere(A, touching), true);
  });

  it("detects rings that only touch at a corner", () => {
    const corner: Array<[number, number]> = [
      [23.6, 58.4],
      [23.6, 58.5],
      [23.7, 58.5],
      [23.7, 58.4],
    ];
    assert.equal(ringsInterfere(A, corner), true);
  });

  it("detects one ring contained inside another without shared edges", () => {
    const inner: Array<[number, number]> = [
      [23.52, 58.32],
      [23.52, 58.38],
      [23.58, 58.38],
      [23.58, 58.32],
    ];
    assert.equal(ringsInterfere(A, inner), true);
    assert.equal(ringsInterfere(inner, A), true);
  });

  it("allows clearly separated rings", () => {
    const far: Array<[number, number]> = [
      [24.0, 59.0],
      [24.0, 59.1],
      [24.1, 59.1],
      [24.1, 59.0],
    ];
    assert.equal(ringsInterfere(A, far), false);
  });
});

describe("zone names", () => {
  it("assigns A then B", () => {
    assert.equal(nextZoneName([]), "A");
    assert.equal(nextZoneName(["A"]), "B");
  });

  it("continues past Z into AA", () => {
    assert.equal(indexToZoneName(0), "A");
    assert.equal(indexToZoneName(25), "Z");
    assert.equal(indexToZoneName(26), "AA");
    const used = Array.from({ length: 26 }, (_, i) => indexToZoneName(i));
    assert.equal(nextZoneName(used), "AA");
  });
});
