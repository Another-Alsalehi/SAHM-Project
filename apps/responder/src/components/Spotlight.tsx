import L from "leaflet";
import { useEffect } from "react";
import { useMap } from "react-leaflet";
import type { Facility } from "@sahm/api-zod";

/** Facilities farther than this stay in the dark. */
const NEAR_KM = 3.5;
const MAX_PLACES = 5;
const REPORT_METERS = 900;
const FACILITY_METERS = 480;

function kmBetween(a: [number, number], b: [number, number]): number {
  const earth = 6371;
  const dLat = ((b[0] - a[0]) * Math.PI) / 180;
  const dLon = ((b[1] - a[1]) * Math.PI) / 180;
  const lat1 = (a[0] * Math.PI) / 180;
  const lat2 = (b[0] * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * earth * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The nearest emergency facilities that still sit in the same neighbourhood as the report. */
export function nearbyFacilities(origin: [number, number], facilities: Facility[]): Facility[] {
  return facilities
    .map((facility) => ({ facility, km: kmBetween(origin, [facility.latitude, facility.longitude]) }))
    .filter((item) => Number.isFinite(item.km) && item.km <= NEAR_KM)
    .sort((a, b) => a.km - b.km)
    .slice(0, MAX_PLACES)
    .map((item) => item.facility);
}

function metersToPixels(map: L.Map, at: L.LatLng, meters: number): number {
  const shifted = map.latLngToContainerPoint([at.lat + meters / 111320, at.lng]);
  const origin = map.latLngToContainerPoint(at);
  return Math.max(1, Math.abs(shifted.y - origin.y));
}

/** Dims the map and leaves soft pools of light on the report and the nearby facilities. */
export function Spotlight({ origin, places, dark }: { origin: [number, number]; places: Array<[number, number]>; dark: boolean }) {
  const map = useMap();

  useEffect(() => {
    const canvas = document.createElement("canvas");
    canvas.className = "spotlight-veil";
    canvas.setAttribute("aria-hidden", "true");
    map.getContainer().appendChild(canvas);
    let frame = 0;
    const draw = () => {
      const size = map.getSize();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(size.x * dpr));
      canvas.height = Math.max(1, Math.round(size.y * dpr));
      canvas.style.width = `${size.x}px`;
      canvas.style.height = `${size.y}px`;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size.x, size.y);
      ctx.fillStyle = dark ? "rgba(2, 6, 12, 0.78)" : "rgba(15, 23, 32, 0.58)";
      ctx.fillRect(0, 0, size.x, size.y);
      ctx.globalCompositeOperation = "destination-out";
      const pools: Array<{ at: L.LatLng; meters: number; floor: number }> = [
        { at: L.latLng(origin[0], origin[1]), meters: REPORT_METERS, floor: 96 },
        ...places.map((place) => ({ at: L.latLng(place[0], place[1]), meters: FACILITY_METERS, floor: 58 })),
      ];
      for (const pool of pools) {
        const point = map.latLngToContainerPoint(pool.at);
        const radius = Math.max(pool.floor, metersToPixels(map, pool.at, pool.meters));
        const glow = ctx.createRadialGradient(point.x, point.y, radius * 0.42, point.x, point.y, radius * 1.75);
        glow.addColorStop(0, "rgba(0, 0, 0, 1)");
        glow.addColorStop(0.62, "rgba(0, 0, 0, 0.92)");
        glow.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(point.x, point.y, radius * 1.75, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over";
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    };
    schedule();
    map.on("move zoom resize viewreset", schedule);
    return () => {
      cancelAnimationFrame(frame);
      map.off("move zoom resize viewreset", schedule);
      canvas.remove();
    };
  }, [map, origin, places, dark]);

  return null;
}
