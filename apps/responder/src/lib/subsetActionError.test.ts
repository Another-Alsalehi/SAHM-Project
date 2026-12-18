import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { subsetPartialFailureMessage } from "./subsetActionError.ts";

describe("subsetPartialFailureMessage", () => {
  it("states how many succeeded before the failure", () => {
    assert.equal(
      subsetPartialFailureMessage(2, 4, "abcd1234", "Unable to update the status"),
      "Changed 2 of 4 reports. Failed on abcd1234: Unable to update the status. The rest were not changed.",
    );
  });

  it("works when none had succeeded yet", () => {
    assert.equal(
      subsetPartialFailureMessage(0, 3, "deadbeef", "Report not found"),
      "Changed 0 of 3 reports. Failed on deadbeef: Report not found. The rest were not changed.",
    );
  });
});
