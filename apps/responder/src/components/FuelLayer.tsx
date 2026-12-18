import L from "leaflet";
import { useEffect, useState } from "react";
import { Marker, Popup, useMap } from "react-leaflet";
import { ApiRequestError, useFuelStations } from "@sahm/api-client-react";
import { useI18n } from "../i18n";

export type FuelStatus =
  | { state: "off" }
  | { state: "zoom" }
  | { state: "loading" }
  | { state: "error" }
  | { state: "ready"; count: number };

const MAX_SPAN = 1.8;

const fuelIcon = L.divIcon({
  className: "pin-wrap",
  html: `<svg class="fuel-pin" width="22" height="28" viewBox="0 0 22 28" aria-hidden="true"><path d="M11 1.6a8.2 8.2 0 0 0-8.2 8.2c0 6.2 8.2 16.4 8.2 16.4s8.2-10.2 8.2-16.4A8.2 8.2 0 0 0 11 1.6z" fill="#0f766e" stroke="#fff" stroke-width="1.6"/><path d="M8.1 6.4h4.2c.7 0 1.2.5 1.2 1.2v4.1c0 .4-.2.7-.5.9l.9 1.1v1.6h-1.1v-1.2l-1.1-1.3H9.4v2.5H8.1V7.6c0-.7.5-1.2 1.2-1.2zm1.2 1.2v2.8h2.4V7.6H9.3z" fill="#fff"/></svg>`,
  iconSize: [22, 28],
  iconAnchor: [11, 27],
  popupAnchor: [0, -24],
});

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

/** OpenStreetMap fuel stations for the area on screen. Information only — not a score factor. */
export function FuelLayer({ onStatus }: { onStatus?: (status: FuelStatus) => void }) {
  const map = useMap();
  const { t, dir } = useI18n();
  const [query, setQuery] = useState<string | null>(null);
  const [tooWide, setTooWide] = useState(false);
  const stations = useFuelStations(query);

  useEffect(() => {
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
    else if (stations.isError) onStatus({ state: stations.error instanceof ApiRequestError && stations.error.status === 400 ? "zoom" : "error" });
    else if (!stations.data) onStatus({ state: "loading" });
    else onStatus({ state: "ready", count: stations.data.stations.length });
  }, [tooWide, stations.isError, stations.error, stations.data, onStatus]);

  if (!stations.data) return null;
  return (
    <>
      {stations.data.stations.map((station) => (
        <Marker key={`fuel-${station.id}-${station.lat}-${station.lng}`} position={[station.lat, station.lng]} icon={fuelIcon} zIndexOffset={700}>
          <Popup>
            <div dir={dir} className="max-w-56 space-y-1 text-sm">
              <p dir="auto" className="font-semibold">{station.name?.trim() || t("map.fuelUnnamed")}</p>
              {station.brand ? <p dir="auto" className="text-xs text-ink-2">{station.brand}</p> : null}
              <p className="text-xs text-ink-2">{t("map.fuelDisclaimer")}</p>
            </div>
          </Popup>
        </Marker>
      ))}
    </>
  );
}
