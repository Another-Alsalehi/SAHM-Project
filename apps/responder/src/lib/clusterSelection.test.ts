import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { nextClusterSelection } from "./clusterSelection.ts";

const lone = { id: "a", clusterId: "c1", clusterSize: 1 };
const m1 = { id: "m1", clusterId: "c9", clusterSize: 3 };
const members = ["m1", "m2", "m3"];

describe("nextClusterSelection", () => {
  it("keeps a lone report as a single selection", () => {
    assert.deepEqual(nextClusterSelection(lone, ["a"], []), {
      selectedId: "a",
      selectedIds: ["a"],
    });
  });

  it("selects every member on first click into a cluster", () => {
    assert.deepEqual(nextClusterSelection(m1, members, []), {
      selectedId: "m1",
      selectedIds: ["m1", "m2", "m3"],
    });
  });

  it("toggles an individual off while staying in the cluster", () => {
    assert.deepEqual(nextClusterSelection(m1, members, members), {
      selectedId: "m2",
      selectedIds: ["m2", "m3"],
    });
  });

  it("reselects a previously deselected member", () => {
    assert.deepEqual(nextClusterSelection(m1, members, ["m2", "m3"]), {
      selectedId: "m1",
      selectedIds: ["m2", "m3", "m1"],
    });
  });

  it("switches to a new cluster with a full select", () => {
    const other = { id: "x1", clusterId: "c2", clusterSize: 2 };
    assert.deepEqual(nextClusterSelection(other, ["x1", "x2"], members), {
      selectedId: "x1",
      selectedIds: ["x1", "x2"],
    });
  });
});
