import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  RESPONSE_TIME_WINDOW_MS,
  durationSamples,
  medianSeconds,
  metricFromSamples,
  resolveDurationSamples,
} from "../src/lib/response-times";

const DAY = 24 * 60 * 60 * 1000;
const now = Date.UTC(2026, 10, 13, 12, 0, 0);
const windowStart = now - RESPONSE_TIME_WINDOW_MS;

describe("medianSeconds", () => {
  it("returns null when fewer than 3 samples", () => {
    assert.equal(medianSeconds([]), null);
    assert.equal(medianSeconds([10]), null);
    assert.equal(medianSeconds([10, 20]), null);
    assert.deepEqual(metricFromSamples([10, 20]), { medianSeconds: null, sampleSize: 2 });
  });

  it("returns the middle value for an odd count", () => {
    assert.equal(medianSeconds([30, 10, 20]), 20);
    assert.equal(medianSeconds([5, 1, 9, 3, 7]), 5);
  });

  it("averages the two middle values for an even count", () => {
    assert.equal(medianSeconds([10, 20, 30, 40]), 25);
    assert.equal(medianSeconds([4, 2, 8, 6]), 5);
  });
});

describe("durationSamples (time to first action)", () => {
  it("skips missing timestamps instead of treating them as zero", () => {
    const samples = durationSamples(
      [
        { receivedAtMs: now - 60_000, eventAtMs: now - 30_000 },
        { receivedAtMs: null, eventAtMs: now - 30_000 },
        { receivedAtMs: now - 60_000, eventAtMs: null },
        { receivedAtMs: now - 90_000, eventAtMs: now - 60_000 },
      ],
      windowStart,
    );
    assert.deepEqual(samples, [30, 30]);
  });

  it("excludes reports older than 7 days", () => {
    const samples = durationSamples(
      [
        { receivedAtMs: windowStart - 1, eventAtMs: windowStart + 60_000 },
        { receivedAtMs: windowStart, eventAtMs: windowStart + 120_000 },
        { receivedAtMs: now - DAY, eventAtMs: now - DAY + 45_000 },
      ],
      windowStart,
    );
    assert.deepEqual(samples, [120, 45]);
  });

  it("skips negative gaps", () => {
    assert.deepEqual(
      durationSamples([{ receivedAtMs: now, eventAtMs: now - 1_000 }], windowStart),
      [],
    );
  });
});

describe("resolveDurationSamples", () => {
  it("reopened-then-resolved uses the latest resolve only", () => {
    // SQL DISTINCT ON … ORDER BY created_at DESC keeps only the later resolve after a reopen.
    const samples = resolveDurationSamples(
      [{ reportId: "r1", batchId: null, receivedAtMs: now - 500_000, eventAtMs: now - 50_000 }],
      windowStart,
    );
    assert.deepEqual(samples, [450]);
  });

  it("builds one sample per report when there is no batch", () => {
    const samples = resolveDurationSamples(
      [
        { reportId: "a", batchId: null, receivedAtMs: now - 300_000, eventAtMs: now - 60_000 },
        { reportId: "b", batchId: null, receivedAtMs: now - 200_000, eventAtMs: now - 50_000 },
        { reportId: "c", batchId: null, receivedAtMs: now - 100_000, eventAtMs: now - 20_000 },
      ],
      windowStart,
    );
    assert.deepEqual(samples.sort((x, y) => x - y), [80, 150, 240]);
  });

  it("counts a cluster batch once, using the first report id", () => {
    const samples = resolveDurationSamples(
      [
        { reportId: "r2", batchId: "batch-1", receivedAtMs: now - 100_000, eventAtMs: now - 10_000 },
        { reportId: "r1", batchId: "batch-1", receivedAtMs: now - 200_000, eventAtMs: now - 10_000 },
        { reportId: "r3", batchId: null, receivedAtMs: now - 80_000, eventAtMs: now - 20_000 },
        { reportId: "r4", batchId: null, receivedAtMs: now - 70_000, eventAtMs: now - 10_000 },
      ],
      windowStart,
    );
    // batch-1 → r1 (190s); r3 → 60s; r4 → 60s
    assert.deepEqual(samples.sort((x, y) => x - y), [60, 60, 190]);
    assert.equal(metricFromSamples(samples).medianSeconds, 60);
  });

  it("excludes reports older than 7 days and skips missing timestamps", () => {
    const samples = resolveDurationSamples(
      [
        { reportId: "old", batchId: null, receivedAtMs: windowStart - DAY, eventAtMs: now },
        { reportId: "bad", batchId: null, receivedAtMs: null, eventAtMs: now },
        { reportId: "ok", batchId: null, receivedAtMs: now - 50_000, eventAtMs: now - 10_000 },
      ],
      windowStart,
    );
    assert.deepEqual(samples, [40]);
    assert.equal(metricFromSamples(samples).medianSeconds, null);
    assert.equal(metricFromSamples(samples).sampleSize, 1);
  });
});
