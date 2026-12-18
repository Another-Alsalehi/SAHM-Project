import { Router, type IRouter } from "express";
import { RoadRouteQuery } from "@sahm/api-zod";
import { requireResponder } from "../lib/auth";
import { roadRouteLimiter } from "../lib/limits";
import { RoadRouteError, drivingRoute } from "../lib/road-route";

const router: IRouter = Router();

router.get("/road-route", requireResponder, roadRouteLimiter, async (req, res) => {
  const parsed = RoadRouteQuery.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Choose two points on the map." });
    return;
  }
  try {
    const route = await drivingRoute(
      { lat: parsed.data.fromLat, lng: parsed.data.fromLng },
      { lat: parsed.data.toLat, lng: parsed.data.toLng },
    );
    res.json(route);
  } catch (error) {
    if (error instanceof RoadRouteError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    console.error("road route failed", error);
    res.status(502).json({ error: "Road data is unavailable." });
  }
});

export default router;
