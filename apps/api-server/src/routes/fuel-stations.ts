import { Router, type IRouter } from "express";
import { FuelStationQuery } from "@sahm/api-zod";
import { requireResponder } from "../lib/auth";
import { fuelStationsLimiter } from "../lib/limits";
import { FuelStationError, fuelStations } from "../lib/fuel-stations";

const router: IRouter = Router();

router.get("/fuel-stations", requireResponder, fuelStationsLimiter, async (req, res) => {
  const parsed = FuelStationQuery.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Zoom in to load the fuel stations." });
    return;
  }
  try {
    res.json(await fuelStations(parsed.data));
  } catch (error) {
    if (error instanceof FuelStationError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    console.error("fuel-stations failed", error);
    res.status(502).json({ error: "Fuel station data is unavailable." });
  }
});

export default router;
