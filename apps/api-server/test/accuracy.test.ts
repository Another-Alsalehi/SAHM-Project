import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  accuracyBand,
  accuracyContributionM,
  clusterMatchRadiusM,
  clusterToleranceM,
} from "../src/lib/accuracy";
import * as C from "../src/config";

describe("accuracyBand", () => {
  it("boundaries 20 / 20.1 / 100 / 100.1 / null", () => {
    assert.equal(accuracyBand(20), "high");
    assert.equal(accuracyBand(20.1), "medium");
    assert.equal(accuracyBand(100), "medium");
    assert.equal(accuracyBand(100.1), "low");
    assert.equal(accuracyBand(null), "unknown");
  });

  it("NaN, negative, and undefined are unknown — never treated as 0 or as good", () => {
    assert.equal(accuracyBand(Number.NaN), "unknown");
    assert.equal(accuracyBand(-1), "unknown");
    assert.equal(accuracyBand(undefined), "unknown");
    assert.equal(accuracyContributionM(null), 0);
    assert.equal(accuracyContributionM(Number.NaN), 0);
    assert.equal(accuracyContributionM(-5), 0);
  });
});

describe("cluster tolerance", () => {
  it("match radius is 500 m plus the summed accuracies, capped", () => {
    assert.equal(clusterToleranceM(100, 100), 200);
    assert.equal(clusterMatchRadiusM(100, 100), 700);
    assert.equal(clusterMatchRadiusM(10, 10), 520);
    assert.equal(clusterMatchRadiusM(null, null), C.CLUSTER_RADIUS_M);
    assert.equal(clusterMatchRadiusM(10, null), 510);
    assert.equal(clusterToleranceM(400, 400), C.ACCURACY_TOLERANCE_CAP_M);
    assert.equal(clusterMatchRadiusM(400, 400), C.CLUSTER_RADIUS_M + C.ACCURACY_TOLERANCE_CAP_M);
  });
});
