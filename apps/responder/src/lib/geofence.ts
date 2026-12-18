import { useSyncExternalStore } from "react";
import { nextZoneName, ringContains, ringsInterfere, type LatLng } from "./zoneGeometry";

/** A ring of [latitude, longitude] corners. */
export type Zone = Array<LatLng>;

export type NamedZone = {
  id: string;
  /** Display name — auto A, B, C… or responder-edited. */
  name: string;
  ring: Zone;
};

const ZONES = "sahm.geofence.zones";
/** Legacy single-ring key; migrated once into ZONES as Zone A. */
const LEGACY_ZONE = "sahm.geofence.zone";
const SEEN = "sahm.geofence.seen";
const ALERTS = "sahm.geofence.alerts";

type Snapshot = { zones: NamedZone[]; alerts: string[] };

const listeners = new Set<() => void>();
let snapshot: Snapshot = { zones: [], alerts: [] };

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function newId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `z-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }
}

function parseRing(parsed: unknown): Zone | null {
  if (!Array.isArray(parsed) || parsed.length < 3) return null;
  const zone: Zone = [];
  for (const point of parsed) {
    if (!Array.isArray(point) || point.length !== 2) return null;
    const lat = point[0];
    const lng = point[1];
    if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    zone.push([lat, lng]);
  }
  return zone;
}

function readZones(): NamedZone[] {
  try {
    const raw = storage()?.getItem(ZONES);
    if (raw != null) {
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      const zones: NamedZone[] = [];
      for (const item of parsed) {
        if (!item || typeof item !== "object") continue;
        const rec = item as { id?: unknown; name?: unknown; ring?: unknown };
        if (typeof rec.id !== "string" || typeof rec.name !== "string") continue;
        const ring = parseRing(rec.ring);
        if (!ring) continue;
        zones.push({ id: rec.id, name: rec.name, ring });
      }
      return zones;
    }
    // One-time migrate of the previous single-zone key.
    const legacy = parseRing(JSON.parse(storage()?.getItem(LEGACY_ZONE) ?? "null") as unknown);
    if (!legacy) return [];
    const migrated: NamedZone[] = [{ id: newId(), name: "A", ring: legacy }];
    storage()?.setItem(ZONES, JSON.stringify(migrated));
    storage()?.removeItem(LEGACY_ZONE);
    return migrated;
  } catch {
    return [];
  }
}

function writeZones(zones: NamedZone[]) {
  storage()?.setItem(ZONES, JSON.stringify(zones));
  storage()?.removeItem(LEGACY_ZONE);
}

function readIds(key: string): string[] | null {
  try {
    const raw = storage()?.getItem(key) ?? null;
    if (raw == null) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string")) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeIds(key: string, ids: Iterable<string>) {
  storage()?.setItem(key, JSON.stringify([...ids]));
}

function publish() {
  snapshot = { zones: readZones(), alerts: readIds(ALERTS) ?? [] };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useGeofence(): Snapshot {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
}

export type AddZoneResult =
  | { ok: true; zone: NamedZone }
  | { ok: false; reason: "too_small" | "overlap" };

/** Add a closed ring as a new named zone, or refuse if it intersects an existing one. */
export function addZone(ring: Zone): AddZoneResult {
  if (ring.length < 3) return { ok: false, reason: "too_small" };
  const current = readZones();
  for (const existing of current) {
    if (ringsInterfere(ring, existing.ring)) return { ok: false, reason: "overlap" };
  }
  const zone: NamedZone = {
    id: newId(),
    name: nextZoneName(current.map((z) => z.name)),
    ring: ring.map(([lat, lng]) => [lat, lng] as LatLng),
  };
  writeZones([...current, zone]);
  publish();
  return { ok: true, zone };
}

export function renameZone(id: string, name: string) {
  const trimmed = name.trim();
  if (!trimmed) return;
  const current = readZones();
  const next = current.map((zone) => (zone.id === id ? { ...zone, name: trimmed.slice(0, 40) } : zone));
  writeZones(next);
  publish();
}

export function removeZone(id: string) {
  writeZones(readZones().filter((zone) => zone.id !== id));
  publish();
}

export function clearZones() {
  storage()?.removeItem(ZONES);
  storage()?.removeItem(LEGACY_ZONE);
  publish();
}

/** @deprecated Prefer addZone / clearZones — kept for call-site migration. */
export function setZone(ring: Zone) {
  addZone(ring);
}

/** @deprecated Prefer clearZones. */
export function clearZone() {
  clearZones();
}

export function dismissZoneAlert(id: string) {
  const alerts = new Set(readIds(ALERTS) ?? []);
  if (!alerts.delete(id)) return;
  writeIds(ALERTS, alerts);
  publish();
}

/** Re-export for callers that still import containment from this module. */
export { ringContains } from "./zoneGeometry";

/**
 * Display-time zone tag. A point on a boundary counts as inside that zone.
 * When several zones could match (should not happen if overlaps are blocked),
 * the first zone in storage order wins.
 */
export function zoneForPoint(lat: number, lng: number, zones: readonly NamedZone[] = readZones()): NamedZone | null {
  for (const zone of zones) {
    if (zone.ring.length >= 3 && ringContains(lat, lng, zone.ring)) return zone;
  }
  return null;
}

type Arrival = { id: string; latitude: number | null; longitude: number | null };

/**
 * The first list seen in this browser is the baseline: nothing already on screen is an alert.
 * A later report whose fix is inside any saved zone is flagged until it is opened.
 */
export function noteGeofenceArrivals(reports: readonly Arrival[]) {
  const seen = readIds(SEEN);
  if (!seen) {
    writeIds(SEEN, reports.map((report) => report.id));
    return;
  }
  const known = new Set(seen);
  const zones = readZones().filter((zone) => zone.ring.length >= 3);
  const watching = zones.length > 0;
  const alerts = new Set(readIds(ALERTS) ?? []);
  let sawNew = false;
  let flagged = false;
  for (const report of reports) {
    if (known.has(report.id)) continue;
    known.add(report.id);
    sawNew = true;
    if (
      watching &&
      report.latitude != null &&
      report.longitude != null &&
      zoneForPoint(report.latitude, report.longitude, zones)
    ) {
      alerts.add(report.id);
      flagged = true;
    }
  }
  if (sawNew) writeIds(SEEN, known);
  if (flagged) {
    writeIds(ALERTS, alerts);
    publish();
  }
}

snapshot = { zones: readZones(), alerts: readIds(ALERTS) ?? [] };
