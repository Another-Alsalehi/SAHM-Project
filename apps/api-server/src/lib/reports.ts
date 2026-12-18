import { randomUUID } from "node:crypto";
import { and, between, eq, isNotNull, ne, sql } from "drizzle-orm";
import type { CreateReportBody, Priority, Report as ApiReport, ReportDetail } from "@sahm/api-zod";
import { db, reportsTable, type Report, type Tx } from "@sahm/db";
import * as C from "../config";
import {
  CLUSTER_PREFILTER_RADIUS_M,
  approximateLocationReason,
  clusterMatchRadiusM,
  clusterToleranceM,
  groupedWithToleranceReason,
} from "./accuracy";
import { analyzeArabic, type ArabicAnalysis } from "./arabic";
import { writeAudit } from "./audit";
import { lookupRelevantFacility } from "./facilities";
import { boundingBox, haversineM } from "./geo";
import { applyWeatherOnRescore, computeScore, rescoreForCluster } from "./scoring";
import { getWeatherContext } from "./weather";

const PRIORITY_RANK: Record<Priority, number> = { critical: 0, high: 1, medium: 2, low: 3 };

export function toApiReport(r: Report): ApiReport {
  return {
    id: r.id,
    localId: r.localId,
    hazardType: r.hazardType as ApiReport["hazardType"],
    latitude: r.latitude,
    longitude: r.longitude,
    locationAccuracyM: r.locationAccuracyM,
    locationSource: (r.locationSource === "manual" ? "manual" : "gps") as ApiReport["locationSource"],
    battery: r.battery,
    description: r.description,
    createdAt: r.createdAt.toISOString(),
    receivedAt: r.receivedAt.toISOString(),
    delaySeconds: Math.max(0, Math.round((r.receivedAt.getTime() - r.createdAt.getTime()) / 1000)),
    queued: r.queued,
    status: r.status as ApiReport["status"],
    priority: r.priority as Priority,
    systemPriority: r.systemPriority as Priority,
    overridden: r.overridden,
    overrideReason: r.overrideReason,
    overriddenBy: r.overriddenBy,
    score: r.score,
    breakdown: r.breakdown,
    explanation: r.explanation,
    clusterId: r.clusterId,
    clusterSize: r.clusterSize,
    weather: r.weather,
    weatherEscalation: r.weatherEscalation,
    nearestFacility: r.nearestFacility,
    facilityDistanceKm: r.facilityDistanceKm,
    arabicSignals: r.arabicSignals,
  };
}

/** Highest urgency first; ties broken by score, then most recent. */
export function sortReports<T extends { priority: string; score: number; createdAt: Date | string }>(rows: T[]): T[] {
  return [...rows].sort(
    (a, b) =>
      PRIORITY_RANK[a.priority as Priority] - PRIORITY_RANK[b.priority as Priority] ||
      b.score - a.score ||
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
}

function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}

interface NeighborMatch {
  report: Report;
  distanceM: number;
  toleranceM: number;
  /** True when the extra GPS-accuracy metres (not the 500 m base) made the pair a match. */
  usedTolerance: boolean;
}

/**
 * Same hazard type, within CLUSTER_WINDOW_MIN, and within
 * 500 m + min(acc_new + acc_candidate, ACCURACY_TOLERANCE_CAP_M).
 * Null accuracy contributes 0 m — we never guess a GPS error radius.
 */
async function findNeighbors(
  tx: Tx,
  hazardType: string,
  lat: number,
  lon: number,
  at: Date,
  accuracyM: number | null,
): Promise<NeighborMatch[]> {
  const box = boundingBox(lat, lon, CLUSTER_PREFILTER_RADIUS_M / 1000);
  const windowMs = C.CLUSTER_WINDOW_MIN * 60 * 1000;
  const candidates = await tx
    .select()
    .from(reportsTable)
    .where(
      and(
        eq(reportsTable.hazardType, hazardType),
        // A resolved report is closed: a new report must never join it (it starts a new cluster instead).
        ne(reportsTable.status, "resolved"),
        isNotNull(reportsTable.latitude),
        between(reportsTable.createdAt, new Date(at.getTime() - windowMs), new Date(at.getTime() + windowMs)),
        between(reportsTable.latitude, box.minLat, box.maxLat),
        between(reportsTable.longitude, box.minLon, box.maxLon),
      ),
    );
  const matches: NeighborMatch[] = [];
  for (const c of candidates) {
    const distanceM = haversineM(lat, lon, c.latitude!, c.longitude!);
    const toleranceM = clusterToleranceM(accuracyM, c.locationAccuracyM);
    if (distanceM <= clusterMatchRadiusM(accuracyM, c.locationAccuracyM)) {
      matches.push({
        report: c,
        distanceM,
        toleranceM,
        usedTolerance: distanceM > C.CLUSTER_RADIUS_M,
      });
    }
  }
  return matches;
}

/** Same lock for intake and for resolve/reopen, so a new report cannot join a cluster while it is being closed. */
export async function lockClusters(tx: Tx, hazardType: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"sahm-cluster:" + hazardType}))`);
}

export interface CreateResult {
  report: Report;
  duplicate: boolean;
}

/**
 * Idempotent intake. The device-generated localId makes retries safe:
 * a second submission of the same id returns the stored report instead of failing.
 */
export async function createReport(input: CreateReportBody): Promise<CreateResult> {
  const [existing] = await db.select().from(reportsTable).where(eq(reportsTable.localId, input.localId));
  if (existing) return { report: existing, duplicate: true };

  const receivedAt = new Date();
  // A phone with a wrong clock must not be able to put a report in the future.
  const createdAt = input.createdAt.getTime() > receivedAt.getTime() ? receivedAt : input.createdAt;
  const { latitude, longitude } = input;

  // Network / pure-CPU enrichment happens BEFORE the transaction so no DB lock is held during I/O.
  const weather = await getWeatherContext(latitude, longitude, input.hazardType);
  let arabic: ArabicAnalysis = { signals: [], matches: [], negated: [] };
  try { arabic = analyzeArabic(input.description, { negation: true }) } catch { /* the Arabic module must never block delivery; log a short non-sensitive warning without the text */
    console.warn("Arabic analysis failed; saving report without text signals");
  }
  const lookup = lookupRelevantFacility(latitude, longitude, input.hazardType);
  const facility = lookup.found ? lookup : null;

  try {
    return await db.transaction(async (tx) => {
      // Serialise cluster maintenance per hazard type so concurrent reports cannot miss each other.
      await lockClusters(tx, input.hazardType);

      const id = randomUUID();
      let clusterId: string = id;
      let nearest: NeighborMatch | undefined;
      if (latitude !== null && longitude !== null) {
        const neighbors = await findNeighbors(
          tx,
          input.hazardType,
          latitude,
          longitude,
          createdAt,
          input.locationAccuracyM ?? null,
        );
        if (neighbors.length > 0) {
          // Nearest cluster wins (smallest haversine). Other qualifying clusters are not merged.
          neighbors.sort(
            (a, b) => a.distanceM - b.distanceM || a.report.createdAt.getTime() - b.report.createdAt.getTime(),
          );
          nearest = neighbors[0];
          clusterId = nearest.report.clusterId;
        }
      }
      const existingMembers = nearest
        ? await tx.select().from(reportsTable).where(eq(reportsTable.clusterId, clusterId))
        : [];
      const clusterSize = existingMembers.length + 1;

      const scored = computeScore(
        {
          hazardType: input.hazardType,
          weatherEscalation: weather.escalation,
          battery: input.battery,
          arabicSignals: arabic.signals,
          clusterSize,
          facility: facility ? { distanceKm: facility.distanceKm, kind: facility.facility.kind } : null,
        },
        {
          weatherLabel: weather.label,
          facilityReason: lookup.found ? undefined : lookup.reason,
          signals: arabic.signals,
          injuryKeyword: arabic.matches.find((m) => m.signal === "injury")?.keyword,
          locationReason: approximateLocationReason(input.locationAccuracyM ?? null),
          clusterReason: nearest?.usedTolerance ? groupedWithToleranceReason(nearest.toleranceM) : undefined,
        },
      );

      const [inserted] = await tx
        .insert(reportsTable)
        .values({
          id,
          localId: input.localId,
          hazardType: input.hazardType,
          latitude,
          longitude,
          locationAccuracyM: input.locationAccuracyM ?? null,
          locationSource: input.locationSource === "manual" ? "manual" : "gps",
          battery: input.battery,
          description: input.description || null,
          createdAt,
          receivedAt,
          queued: input.queued,
          status: "new",
          priority: scored.priority,
          systemPriority: scored.priority,
          score: scored.score,
          breakdown: scored.breakdown,
          explanation: scored.explanation,
          clusterId,
          clusterSize,
          weather: weather.label,
          weatherEscalation: weather.escalation,
          nearestFacility: facility?.facility.name ?? null,
          facilityDistanceKm: facility ? Number(facility.distanceKm.toFixed(2)) : null,
          arabicSignals: arabic.signals,
        })
        .returning();

      // The cluster grew: earlier members must be re-scored too (their cluster component changed).
      for (const member of existingMembers) {
        const breakdown = applyWeatherOnRescore(member.breakdown, member.weather, {
          escalation: weather.escalation,
          label: weather.label,
        });
        const re = rescoreForCluster(breakdown, clusterSize);
        await tx
          .update(reportsTable)
          .set({
            clusterSize,
            score: re.score,
            breakdown: re.breakdown,
            explanation: re.explanation,
            systemPriority: re.priority,
            // A responder's manual decision is never silently overwritten.
            ...(member.overridden ? {} : { priority: re.priority }),
            // Only a member skipped under the old rule takes the new weather. A real reading stays as stored.
            ...(breakdown !== member.breakdown
              ? { weather: weather.label, weatherEscalation: weather.escalation }
              : {}),
          })
          .where(eq(reportsTable.id, member.id));
      }

      await writeAudit(tx, {
        action: "report_created",
        reportId: id,
        actor: "citizen-device",
        detail: `${input.hazardType} report received${input.queued ? " (delayed, sent from offline queue)" : ""}: ${scored.priority}, score ${scored.score}`,
        metadata: { localId: input.localId, clusterSize, hasLocation: latitude !== null, weatherAvailable: weather.available },
      });

      return { report: inserted, duplicate: false };
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      // Two identical submissions raced: the other one won — treat as the duplicate it is.
      const [winner] = await db.select().from(reportsTable).where(eq(reportsTable.localId, input.localId));
      if (winner) return { report: winner, duplicate: true };
    }
    throw error;
  }
}

export async function getReportDetail(id: string): Promise<ReportDetail | null> {
  const [report] = await db.select().from(reportsTable).where(eq(reportsTable.id, id));
  if (!report) return null;
  const members = await db.select().from(reportsTable).where(eq(reportsTable.clusterId, report.clusterId));
  return {
    ...toApiReport(report),
    clusterMembers: members
      .filter((m) => m.id !== report.id)
      .map((m) => ({
        id: m.id,
        localId: m.localId,
        createdAt: m.createdAt.toISOString(),
        priority: m.priority as Priority,
        status: m.status as ReportDetail["clusterMembers"][number]["status"],
        distanceM:
          report.latitude !== null && m.latitude !== null
            ? Math.round(haversineM(report.latitude, report.longitude!, m.latitude, m.longitude!))
            : null,
      })),
  };
}
