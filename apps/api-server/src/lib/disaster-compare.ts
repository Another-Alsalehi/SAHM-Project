import { sql } from "drizzle-orm";
import type { DisasterHotspot, DisasterWindowStats } from "@sahm/api-zod";
import { db } from "@sahm/db";
import { metricFromSamples } from "./response-times";

const PRIORITY_WEIGHT: Record<string, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

/** ~5 km cells — density without claiming exact address-level precision. */
const CELL = 0.05;

type ReportRow = {
  id: string;
  hazard_type: string;
  priority: string;
  latitude: number | null;
  longitude: number | null;
  created_at: Date | string;
};

function dayStartUtc(ymd: string): Date {
  return new Date(`${ymd}T00:00:00.000Z`);
}

function dayAfterUtc(ymd: string): Date {
  return new Date(dayStartUtc(ymd).getTime() + 24 * 60 * 60 * 1000);
}

function toMs(value: unknown): number | null {
  if (value == null) return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === "string" || typeof value === "number") {
    const ms = new Date(value).getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function cellKey(lat: number, lng: number): string {
  const la = Math.round(lat / CELL) * CELL;
  const ln = Math.round(lng / CELL) * CELL;
  return `${la.toFixed(2)},${ln.toFixed(2)}`;
}

function hotspotLists(rows: ReportRow[]): { density: DisasterHotspot[]; severity: DisasterHotspot[] } {
  const cells = new Map<string, DisasterHotspot>();
  for (const row of rows) {
    if (row.latitude == null || row.longitude == null) continue;
    if (!Number.isFinite(row.latitude) || !Number.isFinite(row.longitude)) continue;
    const key = cellKey(row.latitude, row.longitude);
    const [latS, lngS] = key.split(",").map(Number);
    const current = cells.get(key) ?? {
      latitude: latS!,
      longitude: lngS!,
      reportCount: 0,
      severityLoad: 0,
    };
    current.reportCount += 1;
    current.severityLoad += PRIORITY_WEIGHT[row.priority] ?? 1;
    cells.set(key, current);
  }
  const all = [...cells.values()];
  const density = [...all].sort((a, b) => b.reportCount - a.reportCount || b.severityLoad - a.severityLoad).slice(0, 5);
  const severity = [...all].sort((a, b) => b.severityLoad - a.severityLoad || b.reportCount - a.reportCount).slice(0, 5);
  return { density, severity };
}

function hazardSlices(rows: ReportRow[]) {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.hazard_type, (counts.get(row.hazard_type) ?? 0) + 1);
  return [...counts.entries()]
    .map(([hazardType, count]) => ({ hazardType, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);
}

async function loadWindow(from: string, to: string): Promise<DisasterWindowStats> {
  const start = dayStartUtc(from);
  const end = dayAfterUtc(to);

  const reportRows = (
    await db.execute(sql`
      SELECT id, hazard_type, priority, latitude, longitude, created_at
      FROM sahm_reports
      WHERE created_at >= ${start} AND created_at < ${end}
      ORDER BY created_at ASC
      LIMIT 5000`)
  ).rows as ReportRow[];

  const firstAckRows = (
    await db.execute(sql`
      SELECT DISTINCT ON (a.report_id)
        r.created_at AS created_at,
        a.created_at AS event_at
      FROM sahm_audit_events a
      INNER JOIN sahm_reports r ON r.id = a.report_id
      WHERE a.action = 'status_change'
        AND a.report_id IS NOT NULL
        AND a.metadata->>'from' = 'new'
        AND a.metadata->>'to' IN ('acknowledged', 'dispatched')
        AND r.created_at >= ${start}
        AND r.created_at < ${end}
      ORDER BY a.report_id, a.created_at ASC`)
  ).rows as Array<{ created_at: unknown; event_at: unknown }>;

  const samples: number[] = [];
  for (const row of firstAckRows) {
    const created = toMs(row.created_at);
    const event = toMs(row.event_at);
    if (created == null || event == null) continue;
    const seconds = (event - created) / 1000;
    if (!Number.isFinite(seconds) || seconds < 0) continue;
    samples.push(seconds);
  }
  const response = metricFromSamples(samples);
  const hotspots = hotspotLists(reportRows);

  return {
    from,
    to,
    totalReports: reportRows.length,
    medianResponseSeconds: response.medianSeconds,
    responseSampleSize: response.sampleSize,
    hazards: hazardSlices(reportRows),
    densityHotspots: hotspots.density,
    severityHotspots: hotspots.severity,
    mapPoints: reportRows
      .filter((row) => row.latitude != null && row.longitude != null)
      .slice(0, 200)
      .map((row) => ({
        latitude: row.latitude!,
        longitude: row.longitude!,
        priority: row.priority,
      })),
  };
}

/** Compare 2–4 historical day windows. Read-only; does not change scores. */
export async function compareDisasterWindows(
  ranges: ReadonlyArray<{ from: string; to: string }>,
): Promise<{ windows: DisasterWindowStats[] }> {
  const windows = await Promise.all(ranges.map((range) => loadWindow(range.from, range.to)));
  return { windows };
}
