import { Router, type IRouter } from "express";
import { and, desc, gte, lt, sql, type SQL } from "drizzle-orm";
import { AuditLogQuery, type AuditEvent, type DashboardSummary } from "@sahm/api-zod";
import { auditEventsTable, db } from "@sahm/db";
import { WEATHER_STRONG_POINTS } from "../config";
import { requireAdmin, requireResponder } from "../lib/auth";
import { loadResponseTimeMetrics } from "../lib/response-times";

/** Start of a YYYY-MM-DD calendar day in UTC. */
function dayStartUtc(ymd: string): Date {
  return new Date(`${ymd}T00:00:00.000Z`);
}

/** Exclusive end bound: start of the day after YYYY-MM-DD in UTC. */
function dayAfterUtc(ymd: string): Date {
  const start = dayStartUtc(ymd);
  return new Date(start.getTime() + 24 * 60 * 60 * 1000);
}

const router: IRouter = Router();
router.get("/dashboard/summary", requireResponder, async (_req, res) => {
  try {
    const [row] = (
      await db.execute(sql`
        SELECT
          count(*)::int                                                              AS total,
          count(*) FILTER (WHERE status <> 'resolved')::int                          AS open,
          count(*) FILTER (WHERE status <> 'resolved' AND priority = 'critical')::int AS critical,
          count(*) FILTER (WHERE status <> 'resolved' AND priority = 'high')::int     AS high,
          count(*) FILTER (WHERE status <> 'resolved' AND received_at - created_at > interval '60 seconds')::int AS delayed,
          count(*) FILTER (WHERE status <> 'resolved' AND weather_escalation >= ${WEATHER_STRONG_POINTS})::int AS weather_escalated
        FROM sahm_reports`)
    ).rows as Array<Record<string, number>>;
    const [clusters] = (
      await db.execute(sql`
        SELECT count(*)::int AS n FROM (
          SELECT cluster_id FROM sahm_reports WHERE status <> 'resolved'
          GROUP BY cluster_id HAVING count(*) > 1
        ) c`)
    ).rows as Array<{ n: number }>;
    const responseTimes = await loadResponseTimeMetrics();
    const body: DashboardSummary = {
      total: row.total,
      open: row.open,
      critical: row.critical,
      high: row.high,
      delayed: row.delayed,
      clusters: clusters.n,
      weatherEscalated: row.weather_escalated,
      timeToFirstAction: responseTimes.timeToFirstAction,
      timeToResolve: responseTimes.timeToResolve,
      serverTime: new Date().toISOString(),
    };
    res.json(body);
  } catch (error) {
    console.error("summary failed", error);
    res.status(500).json({ error: "Unable to load the summary" });
  }
});

router.get("/audit-log", requireResponder, requireAdmin, async (req, res) => {
  const parsed = AuditLogQuery.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Choose a valid date range." });
    return;
  }
  try {
    const filters: SQL[] = [];
    if (parsed.data.from) filters.push(gte(auditEventsTable.createdAt, dayStartUtc(parsed.data.from)));
    if (parsed.data.to) filters.push(lt(auditEventsTable.createdAt, dayAfterUtc(parsed.data.to)));
    const rows = await db
      .select()
      .from(auditEventsTable)
      .where(filters.length ? and(...filters) : undefined)
      .orderBy(desc(auditEventsTable.createdAt))
      .limit(200);
    const body: AuditEvent[] = rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
    res.json(body);
  } catch (error) {
    console.error("audit log failed", error);
    res.status(500).json({ error: "Unable to load the audit log" });
  }
});

export default router;
