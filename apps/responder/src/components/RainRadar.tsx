import L from "leaflet";
import { useEffect, useRef } from "react";
import { useMap } from "react-leaflet";
import type { RainMaps } from "@sahm/api-zod";

const HOST = "https://tilecache.rainviewer.com";
const PATH = /^\/v2\/(?:radar|satellite)\/[A-Za-z0-9_-]{4,80}$/;

/** Tile URL for one RainViewer frame. A path that is not a tile id is refused. */
export function rainTileUrl(path: string, product: "rain" | "clouds"): string | null {
  if (!PATH.test(path)) return null;
  if (product === "rain" && !path.startsWith("/v2/radar/")) return null;
  if (product === "clouds" && !path.startsWith("/v2/satellite/")) return null;
  const style = product === "rain" ? "/256/{z}/{x}/{y}/2/1_1.png" : "/256/{z}/{x}/{y}/0/0_0.png";
  return `${HOST}${path}${style}`;
}

/** Infrared frame at or just before this radar time, so clouds move with the rain. */
export function cloudPathAt(clouds: RainMaps["clouds"], time: number): string | null {
  let chosen: string | null = null;
  for (const cloud of clouds) {
    if (cloud.time <= time) chosen = cloud.path;
  }
  return chosen ?? clouds[0]?.path ?? null;
}

function ensurePane(map: L.Map, name: string, zIndex: string) {
  if (map.getPane(name)) return;
  const pane = map.createPane(name);
  pane.style.zIndex = zIndex;
  pane.style.pointerEvents = "none";
}

/** Rain above the streets, clouds just under the rain. Both stay under the wadis and the pins. */
export function RainTiles({ rain, clouds }: { rain: string; clouds: string | null }) {
  const map = useMap();
  const rainLayer = useRef<L.TileLayer | null>(null);
  const cloudLayer = useRef<L.TileLayer | null>(null);

  useEffect(() => {
    ensurePane(map, "clouds", "410");
    ensurePane(map, "radar", "420");
    const rainTiles = L.tileLayer(rain, { pane: "radar", opacity: 0.8, maxNativeZoom: 7, maxZoom: 19 });
    rainTiles.addTo(map);
    rainLayer.current = rainTiles;
    return () => {
      map.removeLayer(rainTiles);
      rainLayer.current = null;
      if (cloudLayer.current) {
        map.removeLayer(cloudLayer.current);
        cloudLayer.current = null;
      }
    };
    // The layer is created once; later frames only change its URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]);

  useEffect(() => {
    rainLayer.current?.setUrl(rain);
  }, [rain]);

  useEffect(() => {
    if (!clouds) {
      if (cloudLayer.current) {
        map.removeLayer(cloudLayer.current);
        cloudLayer.current = null;
      }
      return;
    }
    if (!cloudLayer.current) {
      const tiles = L.tileLayer(clouds, { pane: "clouds", opacity: 0.45, maxNativeZoom: 7, maxZoom: 19 });
      tiles.addTo(map);
      cloudLayer.current = tiles;
      return;
    }
    cloudLayer.current.setUrl(clouds);
  }, [clouds, map]);

  return null;
}
