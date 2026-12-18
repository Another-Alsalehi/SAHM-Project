import { Router, type IRouter } from "express";
import { WeatherOutlookQuery } from "@sahm/api-zod";
import { requireResponder } from "../lib/auth";
import { weatherOutlookLimiter } from "../lib/limits";
import { WeatherOutlookError, fetchWeatherOutlook } from "../lib/weather-outlook";

const router: IRouter = Router();

const UNAVAILABLE = "Weather outlook is unavailable.";

/** Information-only forecast for Overview. Does not change any report score. */
router.get("/weather/outlook", requireResponder, weatherOutlookLimiter, async (req, res) => {
  const parsed = WeatherOutlookQuery.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Choose a valid location." });
    return;
  }
  try {
    res.json(await fetchWeatherOutlook(parsed.data));
  } catch (error) {
    if (error instanceof WeatherOutlookError) {
      // Always the same generic body — never forward upstream wording.
      res.status(error.status).json({ error: UNAVAILABLE });
      return;
    }
    console.error("weather outlook failed", error);
    res.status(502).json({ error: UNAVAILABLE });
  }
});

export default router;
