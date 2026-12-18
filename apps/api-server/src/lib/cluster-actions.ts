import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import type { StatusActionResult } from "@sahm/api-zod";
import { db, reportsTable } from "@sahm/db";
import { writeAudit } from "./audit";
import { lockClusters } from "./reports";

export type ActionOutcome =
  | { kind: "ok"; result: StatusActionResult }
  | { kind: "not_found" }
  | { kind: "nothing_to_do"; skippedCount: number }
  | { kind: "count_mismatch"; currentCount: number };

type Mode = "resolve" | "reopen";
type Scope = { clusterId: string } | { reportId: string };

const TARGET: Record<Mode, { from: (status: string) => boolean; to: string }> = {
  resolve: { from: (s) => s !== "resolved", to: "resolved" },
  reopen: { from: (s) => s === "resolved", to: "new" },
};

/**
 * Resolve or reopen every matching report of a cluster (or one report) in ONE transaction:
 * if any update or audit write fails, nothing changes. One audit row per changed report,
 * all carrying the same batch id. Reports already in the target state are skipped, not touched.
 *
 * Takes the same per-hazard lock as report intake, so a new report cannot join the cluster
 * while it is being closed.
 */
export async function changeClusterStatus(
  scope: Scope,
  mode: Mode,
  actor: string,
  reason: string,
  expectedCount?: number,
): Promise<ActionOutcome> {
  const { from, to } = TARGET[mode];
  return db.transaction(async (tx): Promise<ActionOutcome> => {
    const probe =
      "clusterId" in scope
        ? await tx.select({ hazardType: reportsTable.hazardType, clusterId: reportsTable.clusterId }).from(reportsTable).where(eq(reportsTable.clusterId, scope.clusterId)).limit(1)
        : await tx.select({ hazardType: reportsTable.hazardType, clusterId: reportsTable.clusterId }).from(reportsTable).where(eq(reportsTable.id, scope.reportId)).limit(1);
    if (probe.length === 0) return { kind: "not_found" };
    const { hazardType, clusterId } = probe[0];

    await lockClusters(tx, hazardType);

    const members = await tx
      .select()
      .from(reportsTable)
      .where("clusterId" in scope ? eq(reportsTable.clusterId, clusterId) : eq(reportsTable.id, scope.reportId))
      .orderBy(asc(reportsTable.id))
      .for("update");
    if (members.length === 0) return { kind: "not_found" };

    const targets = members.filter((m) => from(m.status));
    const skippedCount = members.length - targets.length;
    if (targets.length === 0) return { kind: "nothing_to_do", skippedCount };
    if (expectedCount !== undefined && expectedCount !== targets.length) {
      return { kind: "count_mismatch", currentCount: targets.length };
    }

    const batchId = randomUUID();
    const label = "clusterId" in scope ? `cluster ${mode}` : `report ${mode}`;
    for (const report of targets) {
      await tx.update(reportsTable).set({ status: to }).where(eq(reportsTable.id, report.id));
      await writeAudit(tx, {
        action: "status_change",
        reportId: report.id,
        actor,
        detail: `Status ${report.status} → ${to} (${label}): ${reason}`,
        batchId,
        metadata: {
          from: report.status,
          to,
          reason,
          action: mode,
          scope: "clusterId" in scope ? "cluster" : "report",
          clusterId,
          batchSize: targets.length,
        },
      });
    }
    return {
      kind: "ok",
      result: { batchId, clusterId, action: mode, changedCount: targets.length, skippedCount, reportIds: targets.map((t) => t.id) },
    };
  });
}
