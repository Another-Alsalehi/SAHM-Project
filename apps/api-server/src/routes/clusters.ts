import { Router, type IRouter, type Response } from "express";
import { ClusterActionBody, ClusterIdParam, ReopenReportBody } from "@sahm/api-zod";
import { requireResponder } from "../lib/auth";
import { changeClusterStatus, type ActionOutcome } from "../lib/cluster-actions";

const router: IRouter = Router();

function respond(res: Response, outcome: ActionOutcome, subject: "cluster" | "report", mode: "resolve" | "reopen") {
  switch (outcome.kind) {
    case "ok":
      res.json(outcome.result);
      return;
    case "not_found":
      res.status(404).json({ error: `${subject === "cluster" ? "Cluster" : "Report"} not found` });
      return;
    case "nothing_to_do":
      res.status(409).json({
        error:
          subject === "report"
            ? "Report is not resolved"
            : mode === "resolve"
              ? "No open reports in this cluster"
              : "No resolved reports in this cluster",
      });
      return;
    case "count_mismatch":
      res.status(409).json({ error: "The cluster changed since you confirmed. Review the new count and confirm again.", currentCount: outcome.currentCount });
      return;
  }
}

async function handle(
  res: Response,
  run: () => Promise<ActionOutcome>,
  subject: "cluster" | "report",
  mode: "resolve" | "reopen",
) {
  try {
    respond(res, await run(), subject, mode);
  } catch (error) {
    console.error(`${subject} ${mode} failed`, error);
    res.status(500).json({ error: "Nothing was changed. Try again." });
  }
}

router.post("/clusters/:clusterId/resolve", requireResponder, async (req, res) => {
  const id = ClusterIdParam.safeParse(req.params.clusterId);
  const body = ClusterActionBody.safeParse(req.body);
  if (!id.success || !body.success) {
    res.status(400).json({ error: "Give a reason (3 to 500 characters)" });
    return;
  }
  await handle(res, () => changeClusterStatus({ clusterId: id.data }, "resolve", req.user!.email, body.data.reason, body.data.expectedCount), "cluster", "resolve");
});

router.post("/clusters/:clusterId/reopen", requireResponder, async (req, res) => {
  const id = ClusterIdParam.safeParse(req.params.clusterId);
  const body = ClusterActionBody.safeParse(req.body);
  if (!id.success || !body.success) {
    res.status(400).json({ error: "Give a reason (3 to 500 characters)" });
    return;
  }
  await handle(res, () => changeClusterStatus({ clusterId: id.data }, "reopen", req.user!.email, body.data.reason, body.data.expectedCount), "cluster", "reopen");
});

router.post("/reports/:id/reopen", requireResponder, async (req, res) => {
  const id = ClusterIdParam.safeParse(req.params.id);
  const body = ReopenReportBody.safeParse(req.body);
  if (!id.success || !body.success) {
    res.status(400).json({ error: "Give a reason (3 to 500 characters)" });
    return;
  }
  await handle(res, () => changeClusterStatus({ reportId: id.data }, "reopen", req.user!.email, body.data.reason), "report", "reopen");
});

export default router;
