import raw from "./wilayats.json";

/**
 * Wilayat outlines are the simplified geoBoundaries ADM2 set for Oman
 * (Oman National Geographic Structure). Arabic names are the usual wilayat names.
 * A ring is [longitude, latitude] pairs. Even-odd across rings treats holes correctly.
 */
type WilayatShape = { en: string; ar: string; rings: number[][][] };

const WILAYATS = raw as WilayatShape[];

function ringContains(longitude: number, latitude: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const crosses = (yi > latitude) !== (yj > latitude);
    if (crosses && longitude < ((xj - xi) * (latitude - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export type WilayatHit = { en: string; ar: string };

/** The wilayat that contains this point, or null when it falls outside every outline. */
export function wilayatAt(latitude: number, longitude: number): WilayatHit | null {
  for (const wilayat of WILAYATS) {
    let inside = false;
    for (const ring of wilayat.rings) {
      if (ringContains(longitude, latitude, ring)) inside = !inside;
    }
    if (inside) return { en: wilayat.en, ar: wilayat.ar };
  }
  return null;
}

export function countByWilayat(rows: ReadonlyArray<{ latitude: number | null; longitude: number | null }>): Array<WilayatHit & { count: number }> {
  const counts = new Map<string, WilayatHit & { count: number }>();
  for (const row of rows) {
    if (row.latitude == null || row.longitude == null) continue;
    const hit = wilayatAt(row.latitude, row.longitude);
    if (!hit) continue;
    const current = counts.get(hit.en) ?? { ...hit, count: 0 };
    current.count += 1;
    counts.set(hit.en, current);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.en.localeCompare(b.en));
}

/** Approximate centre of a wilayat from the average of its outer ring. Rings are [longitude, latitude]. */
export function wilayatCentre(en: string): { lat: number; lng: number } | null {
  const shape = WILAYATS.find((wilayat) => wilayat.en === en);
  const ring = shape?.rings[0];
  if (!ring || ring.length === 0) return null;
  let lat = 0;
  let lng = 0;
  let count = 0;
  for (const point of ring) {
    const lon = point[0];
    const latitude = point[1];
    if (!Number.isFinite(lon) || !Number.isFinite(latitude)) continue;
    lng += lon;
    lat += latitude;
    count += 1;
  }
  if (count === 0) return null;
  return { lat: lat / count, lng: lng / count };
}

/** All wilayats with a usable centre for the weather outlook picker. */
export function listWilayatCentres(): Array<{ en: string; ar: string; lat: number; lng: number }> {
  const rows: Array<{ en: string; ar: string; lat: number; lng: number }> = [];
  for (const wilayat of WILAYATS) {
    const centre = wilayatCentre(wilayat.en);
    if (!centre) continue;
    rows.push({ en: wilayat.en, ar: wilayat.ar, lat: centre.lat, lng: centre.lng });
  }
  return rows.sort((a, b) => a.en.localeCompare(b.en));
}

/** Bounding box of a wilayat outline as Leaflet-style [[south, west], [north, east]]. */
export function wilayatBounds(en: string): [[number, number], [number, number]] | null {
  const shape = WILAYATS.find((wilayat) => wilayat.en === en);
  if (!shape) return null;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const ring of shape.rings) {
    for (const point of ring) {
      const lon = point[0];
      const lat = point[1];
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
    }
  }
  if (!Number.isFinite(minLat) || !Number.isFinite(maxLat) || !Number.isFinite(minLon) || !Number.isFinite(maxLon)) return null;
  return [
    [minLat, minLon],
    [maxLat, maxLon],
  ];
}
