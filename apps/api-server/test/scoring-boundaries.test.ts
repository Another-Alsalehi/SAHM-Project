import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeScore } from "../src/lib/scoring";

describe("cluster component boundaries", () => {
  it("grows by 5 per extra report, reaches 15 on the 4th report and does not grow after that", () => {
    const parts = [1, 2, 3, 4, 5, 6].map((clusterSize) => {
      const r = computeScore(
        { hazardType: "other", weatherEscalation: 0, battery: 80, arabicSignals: [], clusterSize, facility: null },
        { weatherLabel: "n/a", signals: [] },
      );
      return { cluster: r.breakdown.cluster, score: r.score };
    });
    assert.deepEqual(parts.map((p) => p.cluster), [0, 5, 10, 15, 15, 15]);
    assert.deepEqual(parts.map((p) => p.score), [30, 35, 40, 45, 45, 45]);
  });
});
