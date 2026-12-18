import assert from "node:assert/strict";
import test from "node:test";
import { RoadRouteError, parseOsrm } from "../src/lib/road-route";

test("parseOsrm flips longitude, latitude into map coordinates", () => {
  const route = parseOsrm({
    code: "Ok",
    routes: [{ distance: 1200.4, duration: 90.2, geometry: { coordinates: [[58.1, 23.5], [58.2, 23.6]] } }],
  });
  assert.equal(route.distanceM, 1200);
  assert.equal(route.durationS, 90);
  assert.deepEqual(route.coordinates, [[23.5, 58.1], [23.6, 58.2]]);
});

test("parseOsrm rejects a response with no drivable road", () => {
  assert.throws(() => parseOsrm({ code: "NoRoute", routes: [] }), (error: unknown) => error instanceof RoadRouteError && error.status === 404);
});
