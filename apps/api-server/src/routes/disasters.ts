import { Router, type IRouter } from "express";
import { DisasterCompareQuery } from "@sahm/api-zod";
import { requireResponder } from "../lib/auth";
import { compareDisasterWindows } from "../lib/disaster-compare";

const router: IRouter = Router();

router.get("/disasters/compare", requireResponder, async (req, res) => {
  const parsed = DisasterCompareQuery.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Choose two to four valid day ranges." });
    return;
  }
  try {
    const body = await compareDisasterWindows(parsed.data.ranges);
    res.json(body);
  } catch (error) {
    console.error("disaster compare failed", error);
    res.status(500).json({ error: "Unable to compare the disaster windows" });
  }
});

export default router;
