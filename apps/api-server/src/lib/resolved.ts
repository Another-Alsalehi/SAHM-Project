import { and, desc, eq, gte, sql } from "drizzle-orm";
import type { ResolvedReport, ResolvedWindow } from "@sahm/api-zod";
import { auditEventsTable, db, reportsTable } from "@sahm/db";
import { toApiReport } from "./reports";

export const RESOLVED_LIMIT = 1000;
const WINDOW_MS: Record<Exclude<ResolvedWindow, "all">, number> = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
};

/** Start of the window (inclusive: a report resolved exactly at this instant is inside). Null = no limit. */
export function resolvedSince(window: ResolvedWindow, now: Date = new Date()): Date | null {
  return window === "all" ? null : new Date(now.getTime() - WINDOW_MS[window]);
}

/**
 * Resolved reports only, newest resolution first. The window is applied on resolve time (from the
 * audit trail), in SQL. A resolved report with no resolve record in the audit log has unknown
 * resolve time: it appears for "all" with nulls, and never for a time-limited window.
 */
export async function listResolvedReports(window: ResolvedWindow, now: Date = new Date()): Promise<ResolvedReport[]> {
  const since = resolvedSince(window, now);
  const latest = db
    .selectDistinctOn([auditEventsTable.reportId], {
      reportId: auditEventsTable.reportId,
      actor: auditEventsTable.actor,
      at: auditEventsTable.createdAt,
      reason: sql<string | null>`${auditEventsTable.metadata}->>'reason'`.as("reason"),
    })
    .from(auditEventsTable)
    .where(and(eq(auditEventsTable.action, "status_change"), sql`${auditEventsTable.metadata}->>'to' = 'resolved'`))
    .orderBy(auditEventsTable.reportId, desc(auditEventsTable.createdAt))
    .as("latest_resolve");

  const rows = await db
    .select({ report: reportsTable, actor: latest.actor, at: latest.at, reason: latest.reason })
    .from(reportsTable)
    .leftJoin(latest, eq(latest.reportId, reportsTable.id))
    .where(and(eq(reportsTable.status, "resolved"), since ? gte(latest.at, since) : undefined))
    .orderBy(sql`${latest.at} DESC NULLS LAST`, desc(reportsTable.createdAt))
    .limit(RESOLVED_LIMIT);

  return rows.map((r) => ({
    ...toApiReport(r.report),
    resolvedAt: r.at ? r.at.toISOString() : null,
    resolvedBy: r.actor ?? null,
    resolveReason: r.reason ?? null,
  }));
}
