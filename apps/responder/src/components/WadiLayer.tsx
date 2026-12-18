import L from "leaflet";
import { useEffect, useState } from "react";
import { Polyline, useMap } from "react-leaflet";
import { ApiRequestError, useWadis } from "@sahm/api-client-react";

export type WadiStatus =
  | { state: "off" }
  | { state: "zoom" }
  | { state: "loading" }
  | { state: "error" }
  | { state: "ready"; count: number };

const MAX_SPAN = 1.8;

function rectangle(map: L.Map): { query: string | null; tooWide: boolean } {
  const box = map.getBounds();
  const south = box.getSouth();
  const north = box.getNorth();
  const west = box.getWest();
  const east = box.getEast();
  if (!(north > south) || !(east > west) || north - south > MAX_SPAN || east - west > MAX_SPAN) {
    return { query: null, tooWide: true };
  }
  const padLat = (north - south) * 0.08;
  const padLng = (east - west) * 0.08;
  const params = new URLSearchParams({
    south: (south - padLat).toFixed(3),
    west: (west - padLng).toFixed(3),
    north: (north + padLat).toFixed(3),
    east: (east + padLng).toFixed(3),
  });
  return { query: params.toString(), tooWide: false };
}

/** OpenStreetMap wadis and drains, drawn in glowing blue for the area on screen. */
export function WadiLayer({ dark, halo = false, onStatus }: { dark: boolean; halo?: boolean; onStatus?: (status: WadiStatus) => void }) {
  const map = useMap();
  const [query, setQuery] = useState<string | null>(null);
  const [tooWide, setTooWide] = useState(false);
  const channels = useWadis(query);

  useEffect(() => {
    if (!map.getPane("wadi")) {
      const pane = map.createPane("wadi");
      pane.style.zIndex = "450";
      pane.style.pointerEvents = "none";
    }
    let timer = 0;
    const update = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const next = rectangle(map);
        setTooWide(next.tooWide);
        setQuery(next.query);
      }, 400);
    };
    update();
    map.on("moveend", update);
    return () => {
      window.clearTimeout(timer);
      map.off("moveend", update);
      onStatus?.({ state: "off" });
    };
  }, [map, onStatus]);

  useEffect(() => {
    if (!onStatus) return;
    if (tooWide) onStatus({ state: "zoom" });
    else if (channels.isError) onStatus({ state: channels.error instanceof ApiRequestError && channels.error.status === 400 ? "zoom" : "error" });
    else if (!channels.data) onStatus({ state: "loading" });
    else onStatus({ state: "ready", count: channels.data.lines.length });
  }, [tooWide, channels.isError, channels.error, channels.data, onStatus]);

  const glow = halo ? "#7dd3fc" : dark ? "#38bdf8" : "#0284c7";
  const core = halo ? "#f0f9ff" : dark ? "#e0f2fe" : "#075985";
  if (!channels.data) return null;
  return (
    <>
      {halo
        ? channels.data.lines.map((line) => (
            <Polyline key={`${line.id}-halo`} positions={line.points} pathOptions={{ pane: "wadi", color: "#0f172a", weight: 10, opacity: 0.55, lineCap: "round", lineJoin: "round", interactive: false }} />
          ))
        : null}
      {channels.data.lines.map((line) => (
        <Polyline key={`${line.id}-glow`} positions={line.points} pathOptions={{ pane: "wadi", color: glow, weight: halo ? 9 : 8, opacity: halo ? 0.7 : 0.45, lineCap: "round", lineJoin: "round", interactive: false }} />
      ))}
      {channels.data.lines.map((line) => (
        <Polyline key={`${line.id}-core`} positions={line.points} pathOptions={{ pane: "wadi", color: core, weight: halo ? 3 : 2.5, opacity: 0.95, lineCap: "round", lineJoin: "round", interactive: false }} />
      ))}
    </>
  );
}
