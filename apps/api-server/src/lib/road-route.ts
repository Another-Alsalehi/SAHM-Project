import type { RoadRoute } from "@sahm/api-zod";

const OSRM_BASE = (process.env.OSRM_BASE_URL ?? "https://router.project-osrm.org").replace(/\/$/, "");

export class RoadRouteError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** Reads an OSRM route response. Geometry arrives as [longitude, latitude] and is flipped for the map. */
export function parseOsrm(payload: unknown): RoadRoute {
  if (!payload || typeof payload !== "object") throw new RoadRouteError("No road connects these points.", 404);
  const body = payload as {
    code?: string;
    routes?: Array<{ distance?: number; duration?: number; geometry?: { coordinates?: unknown } }>;
  };
  const route = body.code === "Ok" ? body.routes?.[0] : undefined;
  const raw = route?.geometry?.coordinates;
  if (!route || typeof route.distance !== "number" || typeof route.duration !== "number" || !Array.isArray(raw)) {
    throw new RoadRouteError("No road connects these points.", 404);
  }
  const coordinates: [number, number][] = [];
  for (const pair of raw) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const longitude = pair[0];
    const latitude = pair[1];
    if (typeof longitude !== "number" || typeof latitude !== "number" || !Number.isFinite(longitude) || !Number.isFinite(latitude)) continue;
    coordinates.push([latitude, longitude]);
  }
  if (coordinates.length < 2) throw new RoadRouteError("No road connects these points.", 404);
  return { distanceM: Math.round(route.distance), durationS: Math.round(route.duration), coordinates };
}

export async function drivingRoute(from: { lat: number; lng: number }, to: { lat: number; lng: number }): Promise<RoadRoute> {
  const path = `${from.lng.toFixed(6)},${from.lat.toFixed(6)};${to.lng.toFixed(6)},${to.lat.toFixed(6)}`;
  const url = `${OSRM_BASE}/route/v1/driving/${path}?overview=full&geometries=geojson&alternatives=false`;
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  } catch {
    throw new RoadRouteError("Road data is unavailable.", 502);
  }
  if (!response.ok && response.status !== 400) throw new RoadRouteError("Road data is unavailable.", 502);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new RoadRouteError("Road data is unavailable.", 502);
  }
  return parseOsrm(payload);
}
