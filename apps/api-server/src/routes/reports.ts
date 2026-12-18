import { Router, type IRouter } from "express";
import { desc, eq, inArray, ne } from "drizzle-orm";
import {
  CreateReportBody,
  OverridePriorityBody,
  ResolvedWindow,
  SetStatusBody,
  StatusQuery,
  type PublicReportStatus,
  type ReportAck,
} from "@sahm/api-zod";
import { db, reportsTable } from "@sahm/db";
import { writeAudit } from "../lib/audit";
import { requireResponder } from "../lib/auth";
import { FACILITIES } from "../lib/facilities";
import { reportIntakeLimiter, statusLookupLimiter } from "../lib/limits";
import { createReport, getReportDetail, sortReports, toApiReport } from "../lib/reports";
import { listResolvedReports } from "../lib/resolved";
import { listViewers, releaseViewer, touchViewer } from "../lib/viewers";

const router: IRouter = Router();

/* ---------------- public (citizen devices: no login) ---------------- */

router.post("/reports", reportIntakeLimiter, async (req, res) => {
  const parsed = CreateReportBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid report", details: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) });
    return;
  }
  try {
    const { report, duplicate } = await createReport(parsed.data);
    const ack: ReportAck = {
      id: report.id,
      localId: report.localId,
      status: report.status as ReportAck["status"],
      receivedAt: report.receivedAt.toISOString(),
      duplicate,
    };
    // 200 for an already-received report so the phone treats it as success and clears its queue.
    res.status(duplicate ? 200 : 201).json(ack);
  } catch (error) {
    console.error("create report failed", error);
    res.status(500).json({ error: "Unable to store the report. The app will retry." });
  }
});

/** A phone asks about its own reports by their device ids (16–64 url-safe chars). Returns status only. */
router.get("/reports/status", statusLookupLimiter, async (req, res) => {
  const parsed = StatusQuery.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Provide 1-50 report ids" });
    return;
  }
  try {
    const rows = await db
      .select({ localId: reportsTable.localId, status: reportsTable.status, receivedAt: reportsTable.receivedAt })
      .from(reportsTable)
      .where(inArray(reportsTable.localId, parsed.data.ids));
    const body: PublicReportStatus[] = rows.map((r) => ({
      localId: r.localId,
      status: r.status as PublicReportStatus["status"],
      receivedAt: r.receivedAt.toISOString(),
    }));
    res.json(body);
  } catch (error) {
    console.error("status lookup failed", error);
    res.status(500).json({ error: "Unable to look up report status" });
  }
});

/* ---------------- responders only ---------------- */

/**
 * Live list: open reports only, priority-ordered. Resolved reports are returned only when asked,
 * with `?resolved=24h|7d|all` (time filter on resolve time, applied in SQL); that response holds
 * resolved reports only, newest resolution first.
 */
router.get("/reports", requireResponder, async (req, res) => {
  if (req.query.resolved !== undefined) {
    const window = ResolvedWindow.safeParse(req.query.resolved);
    if (!window.success) {
      res.status(400).json({ error: "resolved must be 24h, 7d or all" });
      return;
    }
    try {
      res.json(await listResolvedReports(window.data));
    } catch (error) {
      console.error("list resolved reports failed", error);
      res.status(500).json({ error: "Unable to load resolved reports" });
    }
    return;
  }
  try {
    const rows = await db
      .select()
      .from(reportsTable)
      .where(ne(reportsTable.status, "resolved"))
      .orderBy(desc(reportsTable.createdAt))
      .limit(1000);
    res.json(sortReports(rows).map(toApiReport));
  } catch (error) {
    console.error("list reports failed", error);
    res.status(500).json({ error: "Unable to load reports" });
  }
});

router.get("/reports/:id", requireResponder, async (req, res) => {
  try {
    const detail = await getReportDetail(String(req.params.id));
    if (!detail) {
      res.status(404).json({ error: "Report not found" });
      return;
    }
    res.json(detail);
  } catch (error) {
    console.error("report detail failed", error);
    res.status(500).json({ error: "Unable to load the report" });
  }
});

router.patch("/reports/:id/priority", requireResponder, async (req, res) => {
  const body = OverridePriorityBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Choose a priority and give a reason (at least 3 characters)" });
    return;
  }
  const id = String(req.params.id);
  const actor = req.user!.email;
  try {
    const updated = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(reportsTable).where(eq(reportsTable.id, id)).for("update");
      if (!current) return null;
      const [row] = await tx
        .update(reportsTable)
        .set({ priority: body.data.priority, overridden: true, overrideReason: body.data.reason, overriddenBy: actor })
        .where(eq(reportsTable.id, id))
        .returning();
      const confirmed = body.data.priority === current.systemPriority && !current.overridden;
      await writeAudit(tx, {
        action: confirmed ? "priority_confirmed" : "priority_override",
        reportId: id,
        actor,
        detail: confirmed
          ? `Confirmed system priority ${body.data.priority}: ${body.data.reason}`
          : `Priority ${current.priority} → ${body.data.priority} (system suggested ${current.systemPriority}): ${body.data.reason}`,
        metadata: { from: current.priority, to: body.data.priority, systemPriority: current.systemPriority, reason: body.data.reason },
      });
      return row;
    });
    if (!updated) {
      res.status(404).json({ error: "Report not found" });
      return;
    }
    res.json(toApiReport(updated));
  } catch (error) {
    console.error("override failed", error);
    res.status(500).json({ error: "Unable to save the override" });
  }
});

router.patch("/reports/:id/status", requireResponder, async (req, res) => {
  const body = SetStatusBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Invalid status" });
    return;
  }
  const id = String(req.params.id);
  const actor = req.user!.email;
  try {
    const updated = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(reportsTable).where(eq(reportsTable.id, id)).for("update");
      if (!current) return null;
      const [row] = await tx.update(reportsTable).set({ status: body.data.status }).where(eq(reportsTable.id, id)).returning();
      const reason = body.data.reason;
      await writeAudit(tx, {
        action: "status_change",
        reportId: id,
        actor,
        detail: reason
          ? `Status ${current.status} → ${body.data.status}: ${reason}`
          : `Status ${current.status} → ${body.data.status}`,
        metadata: reason
          ? { from: current.status, to: body.data.status, reason }
          : { from: current.status, to: body.data.status },
      });
      return row;
    });
    if (!updated) {
      res.status(404).json({ error: "Report not found" });
      return;
    }
    res.json(toApiReport(updated));
  } catch (error) {
    console.error("status change failed", error);
    res.status(500).json({ error: "Unable to update the status" });
  }
});

router.get("/facilities", requireResponder, (_req, res) => {
  res.json(FACILITIES);
});

/** Who is actively reviewing this report right now (ephemeral heartbeats). */
router.get("/reports/:id/viewers", requireResponder, async (req, res) => {
  const id = String(req.params.id);
  try {
    const detail = await getReportDetail(id);
    if (!detail) {
      res.status(404).json({ error: "Report not found" });
      return;
    }
    res.json({ viewers: listViewers(id) });
  } catch (error) {
    console.error("list viewers failed", error);
    res.status(500).json({ error: "Unable to load viewers" });
  }
});

/** Claim or refresh "I am reviewing this report". */
router.put("/reports/:id/viewers/me", requireResponder, async (req, res) => {
  const id = String(req.params.id);
  const user = req.user;
  if (!user) {
    res.status(401).json({ error: "Session expired. Sign in again." });
    return;
  }
  try {
    const detail = await getReportDetail(id);
    if (!detail) {
      res.status(404).json({ error: "Report not found" });
      return;
    }
    res.json({ viewers: touchViewer(id, { email: user.email, name: user.name }) });
  } catch (error) {
    console.error("touch viewer failed", error);
    res.status(500).json({ error: "Unable to mark as reviewing" });
  }
});

/** Release the caller's review claim. */
router.delete("/reports/:id/viewers/me", requireResponder, async (req, res) => {
  const id = String(req.params.id);
  const email = req.user?.email;
  if (!email) {
    res.status(401).json({ error: "Session expired. Sign in again." });
    return;
  }
  try {
    res.json({ viewers: releaseViewer(id, email) });
  } catch (error) {
    console.error("release viewer failed", error);
    res.status(500).json({ error: "Unable to clear the review mark" });
  }
});

export default router;
