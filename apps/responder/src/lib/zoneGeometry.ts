/**
 * Watch-zone geometry helpers (display / drawing only).
 * Points are [latitude, longitude]. A point exactly on a ring edge or vertex
 * counts as inside the first matching zone when tagging reports.
 */

export type LatLng = [number, number];

const EPS = 1e-12;

function almostEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= EPS;
}

/** Ray-cast inclusion. Boundary / vertex hits count as inside. */
export function ringContains(lat: number, lng: number, ring: ReadonlyArray<LatLng>): boolean {
  if (ring.length < 3) return false;
  if (pointOnRingBoundary(lat, lng, ring)) return true;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [latI, lngI] = ring[i]!;
    const [latJ, lngJ] = ring[j]!;
    const crosses = latI > lat !== latJ > lat;
    if (!crosses) continue;
    const atLng = ((lngJ - lngI) * (lat - latI)) / (latJ - latI) + lngI;
    if (lng < atLng) inside = !inside;
  }
  return inside;
}

function pointOnSegment(
  lat: number,
  lng: number,
  a: LatLng,
  b: LatLng,
): boolean {
  const [latA, lngA] = a;
  const [latB, lngB] = b;
  const cross = (lng - lngA) * (latB - latA) - (lat - latA) * (lngB - lngA);
  if (Math.abs(cross) > 1e-9) return false;
  const dot = (lng - lngA) * (lngB - lngA) + (lat - latA) * (latB - latA);
  if (dot < -EPS) return false;
  const lenSq = (lngB - lngA) ** 2 + (latB - latA) ** 2;
  if (dot - lenSq > EPS) return false;
  return true;
}

function pointOnRingBoundary(lat: number, lng: number, ring: ReadonlyArray<LatLng>): boolean {
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    if (pointOnSegment(lat, lng, a, b)) return true;
  }
  return false;
}

type Orient = number;
function orient(a: LatLng, b: LatLng, c: LatLng): Orient {
  return (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
}

function onSegmentInclusive(a: LatLng, b: LatLng, p: LatLng): boolean {
  return (
    Math.min(a[0], b[0]) - EPS <= p[0] &&
    p[0] <= Math.max(a[0], b[0]) + EPS &&
    Math.min(a[1], b[1]) - EPS <= p[1] &&
    p[1] <= Math.max(a[1], b[1]) + EPS
  );
}

/** True when segments AB and CD share any point (proper cross, T-junction, or overlap). */
export function segmentsIntersect(a: LatLng, b: LatLng, c: LatLng, d: LatLng): boolean {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);

  if (o1 * o2 < 0 && o3 * o4 < 0) return true;

  if (almostEqual(o1, 0) && onSegmentInclusive(a, b, c)) return true;
  if (almostEqual(o2, 0) && onSegmentInclusive(a, b, d)) return true;
  if (almostEqual(o3, 0) && onSegmentInclusive(c, d, a)) return true;
  if (almostEqual(o4, 0) && onSegmentInclusive(c, d, b)) return true;
  return false;
}

/**
 * True when two closed rings overlap, touch at an edge/vertex, or one contains
 * the other. Used to block drawing a watch zone that collides with an existing one.
 */
export function ringsInterfere(a: ReadonlyArray<LatLng>, b: ReadonlyArray<LatLng>): boolean {
  if (a.length < 3 || b.length < 3) return false;
  for (let i = 0; i < a.length; i += 1) {
    const a0 = a[i]!;
    const a1 = a[(i + 1) % a.length]!;
    for (let j = 0; j < b.length; j += 1) {
      const b0 = b[j]!;
      const b1 = b[(j + 1) % b.length]!;
      if (segmentsIntersect(a0, a1, b0, b1)) return true;
    }
  }
  // Containment without shared edges: any vertex of one inside the other.
  if (ringContains(a[0]![0], a[0]![1], b)) return true;
  if (ringContains(b[0]![0], b[0]![1], a)) return true;
  return false;
}

/** Auto zone names: A…Z, then AA, AB, … */
export function nextZoneName(existing: ReadonlyArray<string>): string {
  const used = new Set(existing.map((name) => name.trim().toUpperCase()));
  let n = 0;
  for (;;) {
    const name = indexToZoneName(n);
    if (!used.has(name)) return name;
    n += 1;
  }
}

export function indexToZoneName(index: number): string {
  let n = index;
  let out = "";
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}
