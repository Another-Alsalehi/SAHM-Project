import { Router, type IRouter } from "express";
import { WadiQuery } from "@sahm/api-zod";
import { requireResponder } from "../lib/auth";
import { wadisLimiter } from "../lib/limits";
import { WadiError, wadiLines } from "../lib/wadis";

const router: IRouter = Router();

router.get("/wadis", requireResponder, wadisLimiter, async (req, res) => {
  const parsed = WadiQuery.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Zoom in to load the channels." });
    return;
  }
  try {
    res.json(await wadiLines(parsed.data));
  } catch (error) {
    if (error instanceof WadiError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    console.error("wadis failed", error);
    res.status(502).json({ error: "Channel data is unavailable." });
  }
});

export default router;
