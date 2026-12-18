import assert from "node:assert/strict";
import test from "node:test";
import { RainError, parseRainMaps } from "../src/lib/rain-maps";

test("parseRainMaps keeps observed radar, forecast frames and cloud paths", () => {
  const parsed = parseRainMaps({
    generated: 100,
    host: "https://evil.example",
    radar: {
      past: [
        { time: 200, path: "/v2/radar/abc123" },
        { time: 100, path: "/v2/radar/older1" },
      ],
      nowcast: [{ time: 300, path: "/v2/radar/nowcast_abc" }],
    },
    satellite: { infrared: [{ time: 180, path: "/v2/satellite/cloud1" }] },
  });
  assert.equal(parsed.generated, 100);
  assert.deepEqual(parsed.frames.map((frame) => [frame.time, frame.kind]), [
    [100, "past"],
    [200, "past"],
    [300, "forecast"],
  ]);
  assert.deepEqual(parsed.clouds, [{ time: 180, path: "/v2/satellite/cloud1" }]);
});

test("parseRainMaps drops paths that are not RainViewer tiles", () => {
  const parsed = parseRainMaps({
    radar: {
      past: [
        { time: 1, path: "https://tilecache.rainviewer.com/v2/radar/abc123" },
        { time: 2, path: "/v2/radar/../secret" },
        { time: 3, path: "/v2/satellite/not-radar" },
        { time: 4, path: "/v2/radar/okpath" },
      ],
      nowcast: [],
    },
    satellite: { infrared: [{ time: 4, path: "/v2/radar/not-a-cloud" }] },
  });
  assert.deepEqual(parsed.frames, [{ time: 4, path: "/v2/radar/okpath", kind: "past" }]);
  assert.deepEqual(parsed.clouds, []);
});

test("parseRainMaps rejects a document that is not the RainViewer index", () => {
  assert.throws(() => parseRainMaps(null), (error: unknown) => error instanceof RainError && error.status === 502);
});
