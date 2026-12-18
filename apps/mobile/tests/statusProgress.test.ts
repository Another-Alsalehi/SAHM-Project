import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { filledThrough, progressIndexForReport, STATUS_PROGRESS_STEPS } from "../src/core/statusProgress";

describe("progressIndexForReport", () => {
  it("maps each of the four recorded statuses to its step index", () => {
    assert.equal(progressIndexForReport({ delivery: "sent", serverStatus: "new" }), 0);
    assert.equal(progressIndexForReport({ delivery: "sent", serverStatus: "acknowledged" }), 1);
    assert.equal(progressIndexForReport({ delivery: "sent", serverStatus: "dispatched" }), 2);
    assert.equal(progressIndexForReport({ delivery: "sent", serverStatus: "resolved" }), 3);
  });

  it("shows no bar while the report is still queued", () => {
    assert.equal(progressIndexForReport({ delivery: "queued", serverStatus: null }), null);
    assert.equal(progressIndexForReport({ delivery: "queued", serverStatus: "new" }), null);
  });

  it("shows no bar for missing or unknown status values and never throws", () => {
    assert.equal(progressIndexForReport({ delivery: "sent", serverStatus: null }), null);
    assert.equal(progressIndexForReport({ delivery: "sent", serverStatus: undefined }), null);
    assert.equal(progressIndexForReport({ delivery: "sent", serverStatus: "" }), null);
    assert.equal(progressIndexForReport({ delivery: "sent", serverStatus: "team_on_way" }), null);
    assert.equal(progressIndexForReport({ delivery: "rejected", serverStatus: "new" }), 0);
    assert.doesNotThrow(() => progressIndexForReport({ delivery: "sent", serverStatus: "???\0" as string }));
  });

  it("keeps the four steps in server order", () => {
    assert.deepEqual([...STATUS_PROGRESS_STEPS], ["new", "acknowledged", "dispatched", "resolved"]);
  });

  it("fills every step up to the current index", () => {
    assert.deepEqual([...filledThrough(null)], []);
    assert.deepEqual([...filledThrough(0)], ["new"]);
    assert.deepEqual([...filledThrough(2)], ["new", "acknowledged", "dispatched"]);
  });
});
