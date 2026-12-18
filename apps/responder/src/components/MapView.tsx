import L from "leaflet";
import "leaflet.markercluster";
import "leaflet.heat";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Circle, MapContainer, Marker, Polygon, Polyline, Popup, TileLayer, useMap } from "react-leaflet";
import { RainTiles } from "./RainRadar";
import { Spotlight, nearbyFacilities } from "./Spotlight";
import { FuelLayer, type FuelStatus } from "./FuelLayer";
import { WadiLayer, type WadiStatus } from "./WadiLayer";
import type { Facility, MapNote, Priority, Report, ResolvedReport } from "@sahm/api-zod";
import { useI18n, type Key } from "../i18n";
import { hasLocation, hazardKey, isDelayed, priorityKey } from "../lib/meta";
import { priorityShapeClass } from "../lib/priorityShape";
import { AccuracyBadge, Button, PriorityBadge } from "./ui";

import { BASE_MAPS, baseMapNeedsHalo, type BaseMapStyle } from "../lib/baseMap";
function AttributionCurtain() {
  const map = useMap();
  const { t } = useI18n();
  useEffect(() => {
    const container = map.getContainer();
    const label = t("map.sources");
    const attach = () => {
      const bar = container.querySelector<HTMLElement>(".leaflet-control-attribution");
      if (!bar) return;
      const existing = bar.querySelector<HTMLButtonElement>(".attribution-curtain");
      if (existing) {
        if (!bar.classList.contains("attribution-open") && existing.textContent !== label) existing.textContent = label;
        return;
      }
      const body = document.createElement("span");
      body.className = "attribution-body";
      while (bar.firstChild) body.appendChild(bar.firstChild);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "attribution-curtain";
      button.textContent = label;
      button.setAttribute("aria-expanded", "false");
      L.DomEvent.disableClickPropagation(button);
      L.DomEvent.disableScrollPropagation(button);
      button.addEventListener("click", (event) => {
        event.preventDefault();
        const open = !bar.classList.contains("attribution-open");
        bar.classList.toggle("attribution-open", open);
        button.setAttribute("aria-expanded", open ? "true" : "false");
      });
      bar.append(button, body);
    };
    attach();
    const corner = container.querySelector(".leaflet-control-container") ?? container;
    const observer = new MutationObserver(() => attach());
    observer.observe(corner, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [map, t]);
  return null;
}

/** Popup kind labels are always Arabic, as specified for the facilities layer. */
const KIND_AR: Record<Facility["kind"], string> = {
  hospital: "مستشفى",
  police: "مركز شرطة",
  "civil-defence": "دفاع مدني",
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));
}

function useHtmlDark() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setDark(root.classList.contains("dark"));
    const obs = new MutationObserver(sync);
    obs.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
  }, []);
  return dark;
}

export interface Layers {
  reports: boolean;
  clusters: boolean;
  facilities: boolean;
  delayed: boolean;
  notes: boolean;
  heatmap: boolean;
  wadis: boolean;
  fuel: boolean;
  radar: boolean;
}

const HEAT_WEIGHT: Record<Priority, number> = { critical: 1, high: 0.72, medium: 0.42, low: 0.2 };

function ReportHeat({ points, dark, halo }: { points: Array<[number, number, number]>; dark: boolean; halo: boolean }) {
  const map = useMap();
  useEffect(() => {
    if (points.length === 0) return;
    const layer = L.heatLayer(points, {
      radius: 42,
      blur: 32,
      minOpacity: halo ? 0.55 : 0.45,
      max: 1,
      maxZoom: 6,
      // Brighter stops over imagery / topo so the heat stays readable.
      gradient: halo
        ? { 0.2: "#fde68a", 0.45: "#38bdf8", 0.7: "#fb923c", 1: "#fb7185" }
        : dark
          ? { 0.2: "#9aafc0", 0.45: "#3db8c9", 0.7: "#f08a3a", 1: "#ff5a7a" }
          : { 0.2: "#5b6b79", 0.45: "#1f6f80", 0.7: "#b84a0b", 1: "#c8325a" },
    });
    layer.addTo(map);
    return () => {
      map.removeLayer(layer);
    };
  }, [map, points, dark, halo]);
  return null;
}

const OMAN_CENTER: [number, number] = [21.5, 56.5];

const pinIcon = (r: Report, selected: boolean, markDelayed: boolean) =>
  L.divIcon({
    className: "pin-wrap",
    // Fixed class names only: priority colour + shape (no score number on the pin).
    html: `<div class="pin-shell${selected ? " pin-selected" : ""}${markDelayed && isDelayed(r) ? " pin-delayed" : ""}"><div class="pin pin-${r.priority} ${priorityShapeClass(r.priority)}"></div></div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  });

/** Fixed markup only: no report text is ever put into marker HTML. */
const resolvedIcon = (selected: boolean) =>
  L.divIcon({
    className: "pin-wrap",
    html: `<div class="pin-resolved${selected ? " pin-selected" : ""}" aria-hidden="true">✓</div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });

const FACILITY_LETTER = { hospital: "H", police: "P", "civil-defence": "C" } as const;
const rulerDot = (color: string) =>
  L.divIcon({
    className: "pin-wrap",
    html: `<div class="ruler-dot" style="background:${color}"></div>`,
    iconSize: [14, 14],
    iconAnchor: [7, 7],
  });

const noteIcon = L.divIcon({
  className: "pin-wrap",
  html: `<svg class="note-pin" width="22" height="28" viewBox="0 0 22 28" aria-hidden="true"><path d="M11 1.6a8.2 8.2 0 0 0-8.2 8.2c0 6.2 8.2 16.4 8.2 16.4s8.2-10.2 8.2-16.4A8.2 8.2 0 0 0 11 1.6z" fill="#b45309" stroke="#fff" stroke-width="1.6"/><circle cx="11" cy="9.8" r="2.7" fill="#fff"/></svg>`,
  iconSize: [22, 28],
  iconAnchor: [11, 27],
});

/** Area-measure notes: same pin shape, teal to match the measure polygon (readable on satellite). */
const areaNoteIcon = L.divIcon({
  className: "pin-wrap",
  html: `<svg class="note-pin" width="22" height="28" viewBox="0 0 22 28" aria-hidden="true"><path d="M11 1.6a8.2 8.2 0 0 0-8.2 8.2c0 6.2 8.2 16.4 8.2 16.4s8.2-10.2 8.2-16.4A8.2 8.2 0 0 0 11 1.6z" fill="#0f766e" stroke="#fff" stroke-width="1.6"/><circle cx="11" cy="9.8" r="2.7" fill="#fff"/></svg>`,
  iconSize: [22, 28],
  iconAnchor: [11, 27],
});

const facilityIcon = (f: Facility) =>
  L.divIcon({
    className: "pin-wrap",
    html: `<div class="facility-pin facility-${FACILITY_LETTER[f.kind]}">${FACILITY_LETTER[f.kind]}</div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });

function MapPick({ onPick }: { onPick?: (latitude: number, longitude: number) => void }) {
  const map = useMap();
  useEffect(() => {
    if (!onPick) return;
    const handler = (event: L.LeafletMouseEvent) => onPick(event.latlng.lat, event.latlng.lng);
    map.on("click", handler);
    return () => {
      map.off("click", handler);
    };
  }, [map, onPick]);
  return null;
}

/** Demo-only phone line for facility popups — never invent a real-looking number. */
function facilityPhoneRowHtml(phoneLabel: string): string {
  // Dataset has no verified phone field on Facility; always the labelled demo placeholder.
  return `<div class="facility-phone" dir="auto">${escapeHtml(phoneLabel)}</div>`;
}

function FacilityLayer({ facilities, phoneLabel }: { facilities: Facility[]; phoneLabel: string }) {
  const map = useMap();
  useEffect(() => {
    const group = L.markerClusterGroup({
      chunkedLoading: true,
      showCoverageOnHover: false,
      maxClusterRadius: 48,
      spiderfyOnMaxZoom: true,
      disableClusteringAtZoom: 15,
    });
    for (const f of facilities) {
      const marker = L.marker([f.latitude, f.longitude], { icon: facilityIcon(f) });
      marker.bindPopup(
        `<div class="facility-popup"><strong dir="auto">${escapeHtml(f.name)}</strong><div dir="rtl">${KIND_AR[f.kind]}</div>${facilityPhoneRowHtml(phoneLabel)}</div>`,
      );
      group.addLayer(marker);
    }
    map.addLayer(group);
    return () => {
      map.removeLayer(group);
    };
  }, [map, facilities, phoneLabel]);
  return null;
}

function FitAndFly({
  points,
  resolvedPoints,
  selected,
  regionBounds,
  regionNonce,
}: {
  points: Array<[number, number]>;
  resolvedPoints: Array<[number, number]>;
  selected: [number, number] | null;
  /** Wilayat (or other region) box to fit — zooms the map only, no report focus. */
  regionBounds?: [[number, number], [number, number]] | null;
  regionNonce?: number;
}) {
  const map = useMap();
  const hasPoints = points.length > 0;
  const hasResolved = resolvedPoints.length > 0;
  const seenRegion = useRef(0);
  useEffect(() => {
    if (!hasPoints) return;
    map.fitBounds(L.latLngBounds(points).pad(0.25), { maxZoom: 15, animate: false });
    // Fit once when data first appears, not on every poll (that would fight the user's panning).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasPoints, map]);
  useEffect(() => {
    // When the resolved layer is switched on (or its period changes and gives results), make sure they are in view.
    if (!hasResolved) return;
    const bounds = L.latLngBounds([...points, ...resolvedPoints]);
    if (!map.getBounds().contains(bounds)) map.fitBounds(bounds.pad(0.25), { maxZoom: 15, animate: false });
    // Only when resolved pins appear, not on every poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasResolved, resolvedPoints.length, map]);
  useEffect(() => {
    if (!selected) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const zoom = Math.max(map.getZoom(), 15);
    if (reduce) map.setView(selected, zoom, { animate: false });
    else map.flyTo(selected, zoom, { duration: 0.6 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.[0], selected?.[1], map]);
  useEffect(() => {
    if (!regionBounds || !regionNonce || seenRegion.current === regionNonce) return;
    seenRegion.current = regionNonce;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const bounds = L.latLngBounds(regionBounds[0], regionBounds[1]).pad(0.18);
    map.fitBounds(bounds, { maxZoom: 12, animate: !reduce, duration: reduce ? undefined : 0.7 });
  }, [regionBounds, regionNonce, map]);
  useEffect(() => {
    const timer = setTimeout(() => map.invalidateSize(), 50);
    return () => clearTimeout(timer);
  }, [map]);
  return null;
}

type ClusterParent = {
  zoomToShowLayer?: (marker: L.Marker, cb: () => void) => void;
  spiderfy?: () => void;
  getVisibleParent?: (marker: L.Marker) => L.Layer;
};

/** Pan to zoom 15 and open the popup. A marker hidden inside a cluster is zoomed out of it first. */
function useReveal(markerRef: RefObject<L.Marker | null>, active: boolean, nonce: number) {
  const map = useMap();
  const seen = useRef(0);
  useEffect(() => {
    const marker = markerRef.current;
    if (!active || !marker || !nonce || seen.current === nonce) return;
    seen.current = nonce;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const open = () => marker.openPopup();
    const parent = (marker as L.Marker & { __parent?: ClusterParent }).__parent;
    const hidden = !!parent?.getVisibleParent && parent.getVisibleParent(marker) !== marker;
    if (hidden && parent?.zoomToShowLayer && !reduce) {
      const backup = window.setTimeout(open, 1200);
      parent.zoomToShowLayer(marker, () => {
        window.clearTimeout(backup);
        open();
      });
      return () => window.clearTimeout(backup);
    }
    let opened = false;
    const finish = () => {
      if (opened) return;
      opened = true;
      if (hidden) parent?.spiderfy?.();
      open();
    };
    const target = marker.getLatLng();
    const there = Math.abs(map.getZoom() - 15) < 0.2 && map.getCenter().distanceTo(target) < 8;
    if (reduce || there) {
      if (!there) map.setView(target, 15, { animate: false });
      finish();
      return;
    }
    const backup = window.setTimeout(finish, 900);
    map.once("moveend", finish);
    map.flyTo(target, 15, { duration: 0.6 });
    return () => {
      window.clearTimeout(backup);
      map.off("moveend", finish);
      if (!opened) seen.current = 0;
    };
  }, [active, nonce, map, markerRef]);
}

function ReportMarker({
  report,
  selected,
  markDelayed,
  focusId,
  focus,
  onSelect,
  dir,
  label,
  clusterLabel,
  zoneLabel,
}: {
  report: Report & { latitude: number; longitude: number };
  selected: boolean;
  markDelayed: boolean;
  focusId: string | null;
  focus: number;
  onSelect: (id: string) => void;
  dir: "ltr" | "rtl";
  label: string;
  clusterLabel: string | null;
  zoneLabel: string | null;
}) {
  const { t } = useI18n();
  const markerRef = useRef<L.Marker | null>(null);
  useReveal(markerRef, focusId === report.id, focus);
  return (
    <Marker
      ref={markerRef}
      position={[report.latitude, report.longitude]}
      zIndexOffset={selected ? 1000 : 0}
      icon={pinIcon(report, selected || focusId === report.id, markDelayed)}
      eventHandlers={{ click: () => onSelect(report.id) }}
    >
      <Popup minWidth={176} maxWidth={260} autoPanPadding={[56, 56]}>
        <div dir={dir} className={`report-popup${zoneLabel ? " report-popup-zone" : ""}`}>
          <p className="text-[13px] font-semibold leading-snug text-ink">{label}</p>
          {zoneLabel ? (
            <p className="mt-1.5 inline-flex items-center rounded-full bg-tile-crimson px-2 py-0.5 text-[11px] font-bold text-white">
              {zoneLabel}
            </p>
          ) : null}
          <dl className="mt-2.5 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <dt className="shrink-0 text-[11px] font-medium text-ink-2">{t("col.priority")}</dt>
              <dd className="min-w-0">
                <PriorityBadge priority={report.priority} score={report.score} />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="shrink-0 text-[11px] font-medium text-ink-2">{t("map.accuracy")}</dt>
              <dd className="min-w-0">
                <AccuracyBadge accuracyM={report.locationAccuracyM} locationSource={report.locationSource} />
              </dd>
            </div>
          </dl>
          {clusterLabel ? <p className="mt-2.5 border-t border-line pt-2 text-[11px] leading-snug text-ink-2">{clusterLabel}</p> : null}
        </div>
      </Popup>
    </Marker>
  );
}

function ResolvedMarker({ report, focus, selected, title, children }: { report: ResolvedReport & { latitude: number; longitude: number }; focus: number; selected: boolean; title: string; children: ReactNode }) {
  const markerRef = useRef<L.Marker | null>(null);
  useReveal(markerRef, focus > 0, focus);
  return (
    <Marker ref={markerRef} position={[report.latitude, report.longitude]} icon={resolvedIcon(selected || focus > 0)} zIndexOffset={-1000} title={title} keyboard>
      {children}
    </Marker>
  );
}

interface ClusterShape { id: string; center: [number, number]; radius: number; size: number }
type Located = Report & { latitude: number; longitude: number };

function clusterShapes(reports: Located[]): ClusterShape[] {
  const groups = new Map<string, Located[]>();
  for (const r of reports) groups.set(r.clusterId, [...(groups.get(r.clusterId) ?? []), r]);
  const shapes: ClusterShape[] = [];
  for (const [id, members] of groups) {
    if (members.length < 2) continue;
    const lat = members.reduce((s, m) => s + m.latitude, 0) / members.length;
    const lon = members.reduce((s, m) => s + m.longitude, 0) / members.length;
    const far = Math.max(...members.map((m) => L.latLng(lat, lon).distanceTo([m.latitude, m.longitude])));
    shapes.push({ id, center: [lat, lon], radius: Math.max(250, far + 120), size: members.length });
  }
  return shapes;
}

export function MapView(props: {
  reports: Report[];
  /** Resolved reports (already time-filtered by the server). Drawn as grey ticked circles when given. */
  resolved?: ResolvedReport[];
  facilities: Facility[];
  /** Full facility list for the spotlight. Falls back to the pins currently on the map. */
  spotlightFacilities?: Facility[];
  /** When false, choosing a report does not dim the map. Omitted means the spotlight is on. */
  spotlight?: boolean;
  layers: Layers;
  selectedId: string | null;
  /** Multi-select highlight (cluster members). Falls back to selectedId alone. */
  selectedIds?: readonly string[];
  /** Bumps when a search result is chosen, so the map flies even if that report was already selected. */
  focusId?: string | null;
  focusNonce?: number;
  /** Fit the map to a wilayat/region box without selecting a report. */
  regionBounds?: [[number, number], [number, number]] | null;
  regionNonce?: number;
  onSelect: (id: string) => void;
  className?: string;
  /** When set, a click on empty map reports the point. Used by the ruler and the note pin. */
  onPick?: (latitude: number, longitude: number) => void;
  ruler?: { a: [number, number] | null; b: [number, number] | null; label: string | null };
  /** Driving route along roads. `path` is null until the road geometry arrives. */
  route?: { a: [number, number] | null; b: [number, number] | null; path: [number, number][] | null; label: string | null };
  notes?: MapNote[];
  draft?: { latitude: number; longitude: number } | null;
  /** Closed watched zones (browser-local). */
  zones?: Array<{ id: string; name: string; ring: Array<[number, number]> }>;
  /** @deprecated Prefer `zones`. Single ring still drawn when zones is empty. */
  zone?: Array<[number, number]>;
  zoneDraft?: Array<[number, number]>;
  /** Display-time zone tag (does not change score). */
  zoneLabelFor?: (report: Report) => string | null;
  /** Temporary polygon for measuring area (m² / km²). Not a watch zone. */
  areaMeasure?: {
    points: Array<[number, number]>;
    closed: boolean;
    label: string | null;
    centroid: [number, number] | null;
  };
  onWadiStatus?: (status: WadiStatus) => void;
  onFuelStatus?: (status: FuelStatus) => void;
  /** Current RainViewer frame. Null hides the radar and the clouds. */
  radarFrame?: { rain: string; clouds: string | null } | null;
  /**
   * Resolved base tile style. When omitted, follows the dashboard theme
   * (Street in light mode, Dark in dark mode) — the historical Auto behaviour.
   */
  baseStyle?: BaseMapStyle;
}) {
  const { t, dir, formatDateTime } = useI18n();
  const dark = useHtmlDark();
  const baseStyle: BaseMapStyle = props.baseStyle ?? (dark ? "dark" : "street");
  const tiles = BASE_MAPS[baseStyle];
  const halo = baseMapNeedsHalo(baseStyle);
  const located = useMemo(() => props.reports.filter(hasLocation) as Located[], [props.reports]);
  const reportPins = useMemo(() => {
    if (props.layers.reports) return located;
    if (props.layers.delayed) return located.filter(isDelayed);
    return [];
  }, [located, props.layers.reports, props.layers.delayed]);
  const points = useMemo(() => located.map((r) => [r.latitude, r.longitude] as [number, number]), [located]);
  const heatPoints = useMemo(() => located.map((r) => [r.latitude, r.longitude, HEAT_WEIGHT[r.priority]] as [number, number, number]), [located]);
  const clusters = useMemo(() => clusterShapes(located), [located]);
  const selectedIdSet = useMemo(() => {
    const ids = props.selectedIds && props.selectedIds.length > 0
      ? props.selectedIds
      : props.selectedId
        ? [props.selectedId]
        : [];
    return new Set(ids);
  }, [props.selectedIds, props.selectedId]);
  const watchZones = useMemo(() => {
    if (props.zones && props.zones.length > 0) return props.zones;
    if (props.zone && props.zone.length >= 3) return [{ id: "legacy", name: "A", ring: props.zone }];
    return [];
  }, [props.zones, props.zone]);
  const selected = located.find((r) => r.id === props.selectedId);
  const resolvedLocated = useMemo(() => (props.resolved ?? []).filter(hasLocation) as Array<ResolvedReport & { latitude: number; longitude: number }>, [props.resolved]);
  const resolvedPoints = useMemo(() => resolvedLocated.map((r) => [r.latitude, r.longitude] as [number, number]), [resolvedLocated]);
  const spotlightAt = useMemo<[number, number] | null>(() => {
    if (props.spotlight === false || !props.selectedId) return null;
    const open = located.find((report) => report.id === props.selectedId);
    if (open) return [open.latitude, open.longitude];
    const resolved = resolvedLocated.find((report) => report.id === props.selectedId);
    return resolved ? [resolved.latitude, resolved.longitude] : null;
  }, [props.spotlight, props.selectedId, located, resolvedLocated]);
  const spotlightPlaces = useMemo(() => {
    if (!spotlightAt) return [];
    return nearbyFacilities(spotlightAt, props.spotlightFacilities ?? props.facilities).map((facility) => [facility.latitude, facility.longitude] as [number, number]);
  }, [spotlightAt, props.spotlightFacilities, props.facilities]);
  const spotlightPins = useMemo(() => {
    if (!spotlightAt) return [];
    const shown = new Set(props.facilities.map((facility) => `${facility.kind}:${facility.latitude}:${facility.longitude}`));
    return nearbyFacilities(spotlightAt, props.spotlightFacilities ?? props.facilities).filter((facility) => !props.layers.facilities || !shown.has(`${facility.kind}:${facility.latitude}:${facility.longitude}`));
  }, [spotlightAt, props.spotlightFacilities, props.facilities, props.layers.facilities]);

  return (
    // The map itself is always LTR (Leaflet positions controls with left/right); popups follow the page direction.
    <div className={`${props.className ?? ""} ${props.onPick ? "tool-crosshair" : ""}`.trim()} style={{ direction: "ltr" }}>
      {spotlightAt ? <p className="sr-only" role="status">{t("map.spotlight")}</p> : null}
      <MapContainer
        center={OMAN_CENTER}
        zoom={6}
        maxZoom={tiles.maxZoom}
        className={`h-full w-full rounded-2xl map-base-${baseStyle}`}
        scrollWheelZoom
      >
        <TileLayer
          key={tiles.id}
          attribution={tiles.attribution}
          url={tiles.url}
          maxNativeZoom={tiles.maxNativeZoom}
          maxZoom={tiles.maxZoom}
        />
        <AttributionCurtain />
        <MapPick onPick={props.onPick} />
        <FitAndFly
          points={points}
          resolvedPoints={resolvedPoints}
          selected={selected ? [selected.latitude, selected.longitude] : null}
          regionBounds={props.regionBounds}
          regionNonce={props.regionNonce}
        />
        {props.layers.heatmap ? <ReportHeat points={heatPoints} dark={dark} halo={halo} /> : null}
        {props.layers.radar && props.radarFrame ? <RainTiles rain={props.radarFrame.rain} clouds={props.radarFrame.clouds} /> : null}
        {props.layers.wadis ? <WadiLayer dark={dark} halo={halo} onStatus={props.onWadiStatus} /> : null}
        {props.layers.fuel ? <FuelLayer onStatus={props.onFuelStatus} /> : null}
        {props.ruler?.a && <Marker position={props.ruler.a} icon={rulerDot("#21507e")} interactive={false} />}
        {props.ruler?.a && props.ruler.b && (
          <>
            <Marker position={props.ruler.b} icon={rulerDot("#c2410c")} interactive={false} />
            {halo ? <Polyline positions={[props.ruler.a, props.ruler.b]} pathOptions={{ color: "#ffffff", weight: 6, opacity: 0.9 }} interactive={false} /> : null}
            <Polyline positions={[props.ruler.a, props.ruler.b]} pathOptions={{ color: "#21507e", weight: 3, dashArray: "6 4" }} interactive={false} />
            {props.ruler.label && (
              <Marker
                position={[(props.ruler.a[0] + props.ruler.b[0]) / 2, (props.ruler.a[1] + props.ruler.b[1]) / 2]}
                icon={L.divIcon({
                  className: "pin-wrap",
                  html: `<div class="ruler-label">${escapeHtml(props.ruler.label)}</div>`,
                  iconSize: [96, 22],
                  iconAnchor: [48, 26],
                })}
                interactive={false}
              />
            )}
          </>
        )}
        {props.route?.a && <Marker position={props.route.a} icon={rulerDot("#1d4ed8")} interactive={false} />}
        {props.route?.a && props.route.b && (
          <>
            <Marker position={props.route.b} icon={rulerDot("#1d4ed8")} interactive={false} />
            {props.route.path && props.route.path.length > 1 && (
              <>
                <Polyline positions={props.route.path} pathOptions={{ color: "#ffffff", weight: halo ? 9 : 7, opacity: 0.9 }} interactive={false} />
                <Polyline positions={props.route.path} pathOptions={{ color: "#1d4ed8", weight: 4 }} interactive={false} />
              </>
            )}
            {props.route.label && (
              <Marker
                position={props.route.path && props.route.path.length > 1 ? props.route.path[Math.floor(props.route.path.length / 2)]! : [(props.route.a[0] + props.route.b[0]) / 2, (props.route.a[1] + props.route.b[1]) / 2]}
                icon={L.divIcon({
                  className: "pin-wrap",
                  html: `<div class="ruler-label">${escapeHtml(props.route.label)}</div>`,
                  iconSize: [96, 22],
                  iconAnchor: [48, 26],
                })}
                interactive={false}
              />
            )}
          </>
        )}
        {watchZones.map((zone) => (
          <Fragment key={zone.id}>
            <Polygon positions={zone.ring} pathOptions={{ color: "#c8325a", weight: halo ? 4 : 3, fillColor: "#c8325a", fillOpacity: halo ? 0.28 : 0.22 }} interactive={false} />
            {zone.ring[0] ? (
              <Marker
                position={zone.ring[0]}
                interactive={false}
                icon={L.divIcon({
                  className: "pin-wrap",
                  html: `<div class="ruler-label">${escapeHtml(zone.name)}</div>`,
                  iconSize: [48, 22],
                  iconAnchor: [24, 26],
                })}
              />
            ) : null}
          </Fragment>
        ))}
        {(props.zoneDraft ?? []).map((point, index) => (
          <Marker key={`zone-${index}`} position={point} icon={rulerDot(index === 0 ? "#c8325a" : "#9f1239")} interactive={false} />
        ))}
        {(props.zoneDraft?.length ?? 0) >= 2 && (
          <Polyline positions={props.zoneDraft ?? []} pathOptions={{ color: "#c8325a", weight: 2, dashArray: "5 4" }} interactive={false} />
        )}
        {props.areaMeasure && props.areaMeasure.points.length >= 3 && props.areaMeasure.closed && (
          <Polygon positions={props.areaMeasure.points} pathOptions={{ color: "#0f766e", weight: 3, fillColor: "#0f766e", fillOpacity: 0.2 }} interactive={false} />
        )}
        {(props.areaMeasure?.points ?? []).map((point, index) => (
          <Marker key={`area-${index}`} position={point} icon={rulerDot(index === 0 ? "#0f766e" : "#115e59")} interactive={false} />
        ))}
        {(props.areaMeasure?.points.length ?? 0) >= 2 && !props.areaMeasure?.closed && (
          <Polyline positions={props.areaMeasure?.points ?? []} pathOptions={{ color: "#0f766e", weight: 2, dashArray: "5 4" }} interactive={false} />
        )}
        {(props.areaMeasure?.points.length ?? 0) >= 3 && !props.areaMeasure?.closed && (
          <Polygon positions={props.areaMeasure?.points ?? []} pathOptions={{ color: "#0f766e", weight: 2, dashArray: "5 4", fillColor: "#0f766e", fillOpacity: 0.12 }} interactive={false} />
        )}
        {props.areaMeasure?.label && props.areaMeasure.centroid && (
          <Marker
            position={props.areaMeasure.centroid}
            icon={L.divIcon({
              className: "pin-wrap",
              html: `<div class="ruler-label">${escapeHtml(props.areaMeasure.label)}</div>`,
              iconSize: [110, 22],
              iconAnchor: [55, 11],
            })}
            interactive={false}
          />
        )}
        {props.layers.notes && (props.notes ?? []).map((note) => (
          <Fragment key={note.id}>
            {note.polygon && note.polygon.length >= 3 ? (
              <Polygon positions={note.polygon} pathOptions={{ color: "#0f766e", weight: 2, fillColor: "#0f766e", fillOpacity: 0.14 }} interactive={false} />
            ) : null}
            <Marker
              position={[note.latitude, note.longitude]}
              icon={note.polygon && note.polygon.length >= 3 ? areaNoteIcon : noteIcon}
              zIndexOffset={800}
            >
              <Popup>
                <div dir={dir} className="max-w-56 space-y-1 text-sm">
                  <p dir="auto" className="whitespace-pre-wrap">{note.note}</p>
                  {typeof note.areaSqM === "number" && note.areaSqM > 0 ? (
                    <p className="text-xs font-bold tabular-nums text-[#0f766e]">
                      {note.areaSqM >= 1_000_000
                        ? t("map.areaKm", { n: note.areaSqM / 1_000_000 >= 10 ? (note.areaSqM / 1_000_000).toFixed(1) : (note.areaSqM / 1_000_000).toFixed(2) })
                        : t("map.areaM", { n: Math.round(note.areaSqM) })}
                    </p>
                  ) : null}
                  <p dir="ltr" className="text-xs text-ink-2">{note.latitude.toFixed(5)}, {note.longitude.toFixed(5)}</p>
                  <p dir="ltr" className="text-xs text-ink-2">{note.actor}</p>
                </div>
              </Popup>
            </Marker>
          </Fragment>
        ))}
        {props.draft && <Marker position={[props.draft.latitude, props.draft.longitude]} icon={noteIcon} interactive={false} />}

        {props.layers.clusters &&
          clusters.map((c) => (
            <Circle key={c.id} center={c.center} radius={c.radius} pathOptions={{ color: "#5a139a", weight: 2, dashArray: "6 6", fillColor: "#5a139a", fillOpacity: 0.12 }} />
          ))}

        {props.layers.facilities && props.facilities.length > 0 ? (
          <FacilityLayer facilities={props.facilities} phoneLabel={t("map.facilityPhoneDemo")} />
        ) : null}
        {spotlightPins.map((facility) => (
          <Marker key={`spotlight-${facility.kind}-${facility.latitude}-${facility.longitude}`} position={[facility.latitude, facility.longitude]} icon={facilityIcon(facility)} zIndexOffset={900}>
            <Popup>
              <div dir={dir} className="space-y-1 text-sm">
                <strong dir="auto">{facility.name}</strong>
                <div>{KIND_AR[facility.kind]}</div>
                <div className="facility-phone" dir="auto">{t("map.facilityPhoneDemo")}</div>
              </div>
            </Popup>
          </Marker>
        ))}
        {spotlightAt ? <Spotlight origin={spotlightAt} places={spotlightPlaces} dark={dark} /> : null}

        {reportPins.map((r) => (
            <ReportMarker
              key={r.id}
              report={r}
              selected={selectedIdSet.has(r.id)}
              markDelayed={props.layers.delayed}
              focusId={props.focusId ?? null}
              focus={props.focusNonce ?? 0}
              onSelect={props.onSelect}
              dir={dir}
              label={t(hazardKey(r.hazardType))}
              clusterLabel={r.clusterSize > 1 ? `${t("col.cluster")}: ×${r.clusterSize}` : null}
              zoneLabel={props.zoneLabelFor?.(r) ?? null}
            />
          ))}
        {resolvedLocated.map((r) => (
          <ResolvedMarker key={`resolved-${r.id}`} report={r} selected={selectedIdSet.has(r.id)} focus={props.focusId === r.id ? (props.focusNonce ?? 0) : 0} title={`${t("status.resolved")}: ${t(hazardKey(r.hazardType))}`}>
            <Popup>
              <div dir={dir} className="space-y-1 text-sm">
                <strong>{t("status.resolved")} · {t(hazardKey(r.hazardType))}</strong>
                <dl className="space-y-0.5">
                  <div><dt className="inline text-ink-2">{t("map.rPriority")}: </dt><dd className="inline">{t(priorityKey(r.priority))} ({r.score})</dd></div>
                  <div><dt className="inline text-ink-2">{t("map.rReported")}: </dt><dd className="inline">{formatDateTime(r.createdAt)}</dd></div>
                  <div><dt className="inline text-ink-2">{t("map.rResolved")}: </dt><dd className="inline">{r.resolvedAt ? formatDateTime(r.resolvedAt) : t("map.rUnknown")}</dd></div>
                  <div><dt className="inline text-ink-2">{t("map.rBy")}: </dt><dd dir="ltr" className="inline">{r.resolvedBy ?? t("map.rUnknown")}</dd></div>
                  <div><dt className="inline text-ink-2">{t("map.rReason")}: </dt><dd dir="auto" className="inline whitespace-pre-wrap">{r.resolveReason ?? t("map.rNoReason")}</dd></div>
                  <div><dt className="inline text-ink-2">{t("map.rCluster")}: </dt><dd className="inline">{r.clusterSize > 1 ? <>{t("map.rClusterOf", { n: r.clusterSize })} <span dir="ltr" className="text-ink-2">({r.clusterId.slice(0, 8)})</span></> : t("map.rNoCluster")}</dd></div>
                </dl>
                <Button type="button" variant="outline" size="sm" className="mt-1" onClick={() => props.onSelect(r.id)}>{t("detail.openReport")}</Button>
              </div>
            </Popup>
          </ResolvedMarker>
        ))}
      </MapContainer>
    </div>
  );
}
