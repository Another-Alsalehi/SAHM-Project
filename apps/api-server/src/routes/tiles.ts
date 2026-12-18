import { Router, type IRouter } from "express";
import { osmTileLimiter } from "../lib/limits";
import { OsmTileError, TILE_UNAVAILABLE, fetchOsmTile, parseTileParams } from "../lib/osm-tiles";

const router: IRouter = Router();

/**
 * Public citizen map tiles. No login. z/x/y are the only inputs; the OSM host is fixed.
 * A failed upstream fetch answers a generic 502 and does not block picking on the phone.
 */
router.get("/tiles/:z/:x/:file", osmTileLimiter, async (req, res) => {
  const file = typeof req.params.file === "string" ? req.params.file : "";
  const name = /^([0-9]+)\.png$/.exec(file);
  const parsed = name ? parseTileParams(req.params.z ?? "", req.params.x ?? "", name[1] ?? "") : null;
  if (!parsed) {
    res.status(400).json({ error: "Invalid request" });
    return;
  }
  try {
    const bytes = await fetchOsmTile(parsed.z, parsed.x, parsed.y);
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "public, max-age=86400");
    // WebView <img> loads this from a different origin than the API.
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.status(200).end(bytes);
  } catch (error) {
    if (error instanceof OsmTileError) {
      res.status(error.status).json({ error: TILE_UNAVAILABLE });
      return;
    }
    console.error("osm tile failed");
    res.status(502).json({ error: TILE_UNAVAILABLE });
  }
});

export default router;
