import { randomUUID } from "node:crypto";
import { auditEventsTable, type Tx } from "@sahm/db";
import { db } from "@sahm/db";

type Executor = Pick<typeof db, "insert"> | Tx;

export async function writeAudit(
  executor: Executor,
  event: {
    action: string;
    reportId?: string | null;
    actor: string;
    detail: string;
    metadata?: Record<string, unknown>;
    batchId?: string | null;
  },
) {
  const [row] = await executor
    .insert(auditEventsTable)
    .values({
      id: randomUUID(),
      action: event.action,
      reportId: event.reportId ?? null,
      actor: event.actor,
      detail: event.detail,
      metadata: event.metadata ?? {},
      batchId: event.batchId ?? null,
      createdAt: new Date(),
    })
    .returning();
  return row;
}
