import { Router, type IRouter } from "express";
import { requireResponder } from "../lib/auth";
import { rainMapsLimiter } from "../lib/limits";
import { RainError, rainMaps } from "../lib/rain-maps";

const router: IRouter = Router();

router.get("/rain-maps", requireResponder, rainMapsLimiter, async (_req, res) => {
  try {
    res.json(await rainMaps());
  } catch (error) {
    if (error instanceof RainError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    console.error("rain maps failed", error);
    res.status(502).json({ error: "Rain radar is unavailable." });
  }
});

export default router;
