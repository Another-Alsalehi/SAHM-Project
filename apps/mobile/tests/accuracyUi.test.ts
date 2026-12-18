import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  ACCURACY_HIGH_MAX_M,
  ACCURACY_MEDIUM_MAX_M,
  ACCURACY_STALE_MS,
  accuracyView,
  accuracyWord,
} from "../src/core/accuracyUi";

describe("accuracyWord bands (server thresholds)", () => {
  it("classifies 19, 20, 21, 100, 101", () => {
    assert.equal(accuracyWord(19), "high");
    assert.equal(accuracyWord(20), "high");
    assert.equal(accuracyWord(21), "medium");
    assert.equal(accuracyWord(100), "medium");
    assert.equal(accuracyWord(101), "low");
  });
});

describe("accuracyView", () => {
  const now = 1_000_000;

  it("returns unavailable for null accuracy", () => {
    assert.deepEqual(
      accuracyView({ source: "gps", accuracyM: null, timestampMs: now, nowMs: now }),
      { kind: "unavailable", accuracyM: null, word: null, stale: false },
    );
  });

  it("marks GPS older than 60s as outdated (no number)", () => {
    const view = accuracyView({
      source: "gps",
      accuracyM: 15,
      timestampMs: now - ACCURACY_STALE_MS - 1,
      nowMs: now,
    });
    assert.equal(view.kind, "outdated");
    assert.equal(view.accuracyM, null);
    assert.equal(view.stale, true);
  });

  it("keeps a fresh GPS reading with band word", () => {
    const view = accuracyView({
      source: "gps",
      accuracyM: 15,
      timestampMs: now - 1_000,
      nowMs: now,
    });
    assert.deepEqual(view, { kind: "gps", accuracyM: 15, word: "high", stale: false });
  });

  it("shows manual pin without a GPS metre value", () => {
    assert.deepEqual(
      accuracyView({ source: "manual", accuracyM: 100, timestampMs: now, nowMs: now }),
      { kind: "manual", accuracyM: null, word: null, stale: false },
    );
  });

  it("shows unavailable when there is no source", () => {
    assert.equal(accuracyView({ source: "none", accuracyM: 10, timestampMs: now, nowMs: now }).kind, "unavailable");
  });
});

describe("accuracy thresholds stay aligned with server config", () => {
  it("matches ACCURACY_HIGH_MAX_M / ACCURACY_MEDIUM_MAX_M from apps/api-server/src/config.ts", () => {
    const src = readFileSync(new URL("../../../apps/api-server/src/config.ts", import.meta.url), "utf8");
    const high = Number(src.match(/export const ACCURACY_HIGH_MAX_M = (\d+)/)?.[1]);
    const medium = Number(src.match(/export const ACCURACY_MEDIUM_MAX_M = (\d+)/)?.[1]);
    assert.equal(ACCURACY_HIGH_MAX_M, high);
    assert.equal(ACCURACY_MEDIUM_MAX_M, medium);
  });
});
