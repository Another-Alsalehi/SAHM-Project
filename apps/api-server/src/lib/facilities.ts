import type { Facility, HazardType } from "@sahm/api-zod";
import * as C from "../config";
import { haversineKm } from "./geo";
import raw from "./facilities.json";

/**
 * Emergency facilities used for the responder map and nearest-facility lookup.
 * Data from OpenStreetMap (© OpenStreetMap contributors, ODbL) plus team manual
 * verification for about 12 entries. Provenance: docs/data/facilities_final.csv.
 * Do not copy anything from Google Maps.
 *
 * Distance to the nearest RELEVANT facility is a priority factor (see config.ts).
 * The OSM list is incomplete in remote areas, so distance can be overstated there.
 */
export const FACILITIES: Facility[] = raw as Facility[];

export function nearestFacility(latitude: number, longitude: number, list: Facility[] = FACILITIES) {
  let best: { facility: Facility; distanceKm: number } | null = null;
  for (const facility of list) {
    const distanceKm = haversineKm(latitude, longitude, facility.latitude, facility.longitude);
    if (!best || distanceKm < best.distanceKm) best = { facility, distanceKm };
  }
  return best;
}

export type FacilityLookup =
  | { found: true; facility: Facility; distanceKm: number }
  | { found: false; reason: string };

/**
 * Nearest facility of a kind relevant to the hazard. Never invents a distance:
 * when it cannot be computed the reason is returned instead.
 */
export function lookupRelevantFacility(
  latitude: number | null,
  longitude: number | null,
  hazardType: HazardType,
  list: Facility[] = FACILITIES,
): FacilityLookup {
  if (latitude === null || longitude === null) return { found: false, reason: "no location" };
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return { found: false, reason: "location is not a valid coordinate" };
  const kinds = C.FACILITY_KINDS_BY_HAZARD[hazardType] ?? C.FACILITY_KINDS_BY_HAZARD.other;
  const relevant = list.filter(
    (f) => kinds.includes(f.kind) && Number.isFinite(f.latitude) && Number.isFinite(f.longitude),
  );
  if (relevant.length === 0) return { found: false, reason: "no facility of a relevant kind in the list" };
  const best = nearestFacility(latitude, longitude, relevant);
  if (!best || !Number.isFinite(best.distanceKm)) return { found: false, reason: "distance could not be computed" };
  return { found: true, facility: best.facility, distanceKm: best.distanceKm };
}
