import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { reportFilterBucket, reportMatchesFilter, reportMatchesQuery } from "../src/core/reportFilter";
import type { LocalReport } from "../src/core/types";

function report(partial: Partial<LocalReport>): LocalReport {
  return {
    id: "1",
    hazardType: "medical",
    latitude: 23.5,
    longitude: 58.5,
    accuracyM: 10,
    locationSource: "gps",
    battery: 80,
    description: null,
    createdAt: new Date().toISOString(),
    delivery: "queued",
    attempts: 0,
    lastError: null,
    nextAttemptAt: null,
    sentAt: null,
    receivedAt: null,
    serverStatus: null,
    ...partial,
  };
}

describe("reportFilterBucket", () => {
  it("maps queued and rejected to waiting", () => {
    assert.equal(reportFilterBucket(report({ delivery: "queued" })), "waiting");
    assert.equal(reportFilterBucket(report({ delivery: "rejected" })), "waiting");
  });

  it("maps sent delivery to sent until responder progress", () => {
    assert.equal(reportFilterBucket(report({ delivery: "sent", serverStatus: "new" })), "sent");
    assert.equal(reportFilterBucket(report({ delivery: "sent", serverStatus: null })), "sent");
  });

  it("maps acknowledged and dispatched to received", () => {
    assert.equal(reportFilterBucket(report({ delivery: "sent", serverStatus: "acknowledged" })), "received");
    assert.equal(reportFilterBucket(report({ delivery: "sent", serverStatus: "dispatched" })), "received");
  });

  it("maps resolved to resolved", () => {
    assert.equal(reportFilterBucket(report({ delivery: "sent", serverStatus: "resolved" })), "resolved");
  });
});

describe("reportMatchesFilter", () => {
  it("passes everything when filter is null", () => {
    assert.equal(reportMatchesFilter(report({ delivery: "queued" }), null), true);
  });

  it("filters by bucket", () => {
    const queued = report({ delivery: "queued" });
    assert.equal(reportMatchesFilter(queued, "waiting"), true);
    assert.equal(reportMatchesFilter(queued, "sent"), false);
  });
});

describe("reportMatchesQuery", () => {
  it("matches empty query to every report", () => {
    assert.equal(reportMatchesQuery(report({ id: "abc" }), "  "), true);
  });

  it("matches report id, hazard key, description, and extra labels", () => {
    const r = report({
      id: "a1b2c3d4-ffff",
      hazardType: "flood",
      description: "water on the road near the school",
    });
    assert.equal(reportMatchesQuery(r, "a1b2"), true);
    assert.equal(reportMatchesQuery(r, "flood"), true);
    assert.equal(reportMatchesQuery(r, "school"), true);
    assert.equal(reportMatchesQuery(r, "فيضان", ["فيضان"]), true);
    assert.equal(reportMatchesQuery(r, "fire"), false);
  });

  it("requires every whitespace-separated token", () => {
    const r = report({ description: "smoke near the market" });
    assert.equal(reportMatchesQuery(r, "smoke market"), true);
    assert.equal(reportMatchesQuery(r, "smoke school"), false);
  });
});
