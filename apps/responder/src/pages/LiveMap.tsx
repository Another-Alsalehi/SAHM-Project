import { PRIORITIES, RESOLVED_WINDOWS, type Facility, type Priority, type Report, type ResolvedWindow } from "@sahm/api-zod";
import { Building2, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Clock3, CloudRain, Flame, Focus, Fuel, Layers as LayersIcon, MapPin, Pause, Pentagon, Play, Redo2, Route, Ruler, Search, SquareDashed, StickyNote, Timer, Undo2, Users, Waves, Wrench, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useParams } from "wouter";
import { ApiRequestError, useCreateMapNote, useFacilities, useMapNotes, useRainMaps, useReports, useResolvedReports, useRoadRoute } from "@sahm/api-client-react";
import { DayPicker } from "../components/DayPicker";
import { MapView, type Layers } from "../components/MapView";
import { cloudPathAt, rainTileUrl } from "../components/RainRadar";
import type { FuelStatus } from "../components/FuelLayer";
import type { WadiStatus } from "../components/WadiLayer";
import { Button, Checkbox, ErrorBanner, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Spinner, Textarea } from "../components/ui";
import { useFieldFocus } from "../fieldFocus";
import { useI18n, type Key } from "../i18n";
import { reportMatchesQuery, windowThatShows } from "../lib/mapSearch";
import {
  BASE_MAP_CHOICES,
  readBaseMapChoice,
  resolveBaseMapStyle,
  writeBaseMapChoice,
  type BaseMapChoice,
} from "../lib/baseMap";
import { dayKey, hourFloor, stampsInDayRange, timelineHours, visibleAtHour } from "../lib/timeline";
import { hasLocation, hazardKey, isDelayed, isOpen, priorityKey } from "../lib/meta";
import { addZone, clearZones, removeZone, renameZone, useGeofence, zoneForPoint } from "../lib/geofence";
import { priorityShapeClass } from "../lib/priorityShape";
import { wilayatBounds } from "../lib/wilayat";
import { useUi } from "../state";

const LAYER_ROWS: Array<{ key: keyof Layers; label: Key; tone: string; icon: LucideIcon }> = [
  { key: "reports", label: "map.reports", tone: "bg-tile-navy", icon: MapPin },
  { key: "heatmap", label: "map.heatmap", tone: "bg-high", icon: Flame },
  { key: "wadis", label: "map.wadis", tone: "bg-[#0284c7]", icon: Waves },
  { key: "fuel", label: "map.fuel", tone: "bg-[#0f766e]", icon: Fuel },
  { key: "radar", label: "map.radar", tone: "bg-[#0369a1]", icon: CloudRain },
  { key: "clusters", label: "map.clusters", tone: "bg-tile-purple", icon: Users },
  { key: "facilities", label: "map.facilities", tone: "bg-tile-green", icon: Building2 },
  { key: "delayed", label: "map.delayed", tone: "bg-tile-crimson", icon: Timer },
  { key: "notes", label: "map.notesLayer", tone: "bg-[#b45309]", icon: StickyNote },
];

const KIND_FILTERS: Array<Facility["kind"]> = ["hospital", "police", "civil-defence"];

const ALL_KINDS: Record<Facility["kind"], boolean> = { hospital: true, police: true, "civil-defence": true };
const ALL_PRIORITIES: Record<Priority, boolean> = { critical: true, high: true, medium: true, low: true };
const NO_LAYERS: Layers = { reports: false, clusters: false, facilities: false, delayed: false, notes: false, heatmap: false, wadis: false, fuel: false, radar: false };
/** Core operational layers only — heat map, wadis, fuel and radar stay off until chosen. */
const SELECT_LAYERS: Layers = { reports: true, clusters: true, facilities: true, delayed: true, notes: true, heatmap: false, wadis: false, fuel: false, radar: false };
const KIND_MARK: Record<Facility["kind"], { letter: string; className: string }> = {
  hospital: { letter: "H", className: "border-[#5eead4] bg-[#0f766e]" },
  police: { letter: "P", className: "border-[#93c5fd] bg-[#1d4ed8]" },
  "civil-defence": { letter: "C", className: "border-[#fdba74] bg-[#c2410c]" },
};
const KIND_NAME: Record<Facility["kind"], Key> = {
  hospital: "facility.hospital",
  police: "facility.police",
  "civil-defence": "facility.civil-defence",
};
const KIND_LABEL: Record<Facility["kind"], Key> = {
  hospital: "map.facilityHospital",
  police: "map.facilityPolice",
  "civil-defence": "map.facilityCivil",
};

function formatDistance(meters: number, t: (key: Key, vars?: Record<string, string | number>) => string) {
  return meters < 1000
    ? t("common.meters", { n: Math.round(meters) })
    : t("common.km", { n: meters < 10_000 ? (meters / 1000).toFixed(2) : (meters / 1000).toFixed(1) });
}

function distanceMeters(a: [number, number], b: [number, number]) {
  const earth = 6_371_000;
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const lat1 = toRad(a[0]);
  const lat2 = toRad(b[0]);
  const dLat = lat2 - lat1;
  const dLon = toRad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * earth * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Plan area of a closed [lat, lng] ring in m² using an equirectangular projection
 * around the first corner — accurate enough for local map measures.
 */
function polygonAreaSqMeters(ring: ReadonlyArray<[number, number]>): number | null {
  if (ring.length < 3) return null;
  const earth = 6_371_000;
  const toRad = Math.PI / 180;
  const lat0 = ring[0][0] * toRad;
  let sum = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const [lat1, lng1] = ring[i];
    const [lat2, lng2] = ring[(i + 1) % ring.length];
    const x1 = lng1 * toRad * Math.cos(lat0) * earth;
    const y1 = lat1 * toRad * earth;
    const x2 = lng2 * toRad * Math.cos(lat0) * earth;
    const y2 = lat2 * toRad * earth;
    sum += x1 * y2 - x2 * y1;
  }
  const area = Math.abs(sum) / 2;
  return Number.isFinite(area) && area > 0 ? area : null;
}

function polygonCentroid(ring: ReadonlyArray<[number, number]>): [number, number] | null {
  if (ring.length === 0) return null;
  let lat = 0;
  let lng = 0;
  for (const [y, x] of ring) {
    lat += y;
    lng += x;
  }
  return [lat / ring.length, lng / ring.length];
}

function formatArea(sqMeters: number, t: (key: Key, vars?: Record<string, string | number>) => string) {
  if (sqMeters >= 1_000_000) {
    const km2 = sqMeters / 1_000_000;
    return t("map.areaKm", { n: km2 >= 10 ? km2.toFixed(1) : km2.toFixed(2) });
  }
  return t("map.areaM", { n: Math.round(sqMeters) });
}

type MapTool = "ruler" | "pin" | "route" | "zone" | "area";

function formatHour(ms: number, locale: string) {
  const at = new Date(ms);
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(at);
  const parts = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).formatToParts(at);
  const hour = parts.find((part) => part.type === "hour")?.value ?? "00";
  const minute = parts.find((part) => part.type === "minute")?.value ?? "00";
  const period = parts.find((part) => part.type === "dayPeriod")?.value ?? "";
  const time = `${hour}:${minute}`;
  return {
    date,
    time,
    period,
    label: period ? `${date} · ${time} ${period}` : `${date} · ${time}`,
  };
}

/** Hour-step interval at 1×. Faster speeds shorten this; slower lengths it. */
const TIMELINE_BASE_MS = 1100;
const TIMELINE_SPEEDS = [0.5, 1, 2] as const;
type TimelineSpeed = (typeof TIMELINE_SPEEDS)[number];

function TimelineBar({
  hours,
  at,
  playing,
  speed,
  shown,
  total,
  locale,
  dir,
  dayFrom,
  dayTo,
  dayMin,
  dayMax,
  onDayFrom,
  onDayTo,
  onClearDays,
  onPlay,
  onSpeed,
  onStep,
  onScrub,
  onLatest,
}: {
  hours: number[];
  at: number;
  playing: boolean;
  speed: TimelineSpeed;
  shown: number;
  total: number;
  locale: string;
  dir: "rtl" | "ltr";
  dayFrom: string;
  dayTo: string;
  dayMin: string;
  dayMax: string;
  onDayFrom: (ymd: string) => void;
  onDayTo: (ymd: string) => void;
  onClearDays: () => void;
  onPlay: () => void;
  onSpeed: (speed: TimelineSpeed) => void;
  onStep: (delta: number) => void;
  onScrub: (index: number) => void;
  onLatest: () => void;
}) {
  const { t } = useI18n();
  const hour = hours[at] ?? hours[0] ?? 0;
  const live = at >= hours.length - 1;
  const Earlier = dir === "rtl" ? ChevronRight : ChevronLeft;
  const Later = dir === "rtl" ? ChevronLeft : ChevronRight;
  const clock = formatHour(hour, locale);
  const max = Math.max(0, hours.length - 1);
  const pct = max === 0 ? 100 : (at / max) * 100;
  const daysActive = Boolean(dayFrom || dayTo);
  const [open, setOpen] = useState(true);
  if (!open) {
    return (
      <div className="timeline-bar timeline-bar-collapsed shrink-0" data-dir={dir}>
        <button
          type="button"
          className="timeline-show"
          aria-expanded={false}
          onClick={() => setOpen(true)}
        >
          <Clock3 size={14} aria-hidden />
          <span>{t("map.timelineShow")}</span>
          <ChevronUp size={14} aria-hidden />
        </button>
      </div>
    );
  }
  return (
    <div
      className="timeline-bar shrink-0"
      data-dir={dir}
      data-playing={playing ? "true" : undefined}
      style={{ ["--timeline-pct" as string]: `${pct}%` }}
    >
      <div className="flex items-stretch gap-3">
        <button
          type="button"
          aria-pressed={playing}
          aria-label={playing ? t("map.timelinePause") : t("map.timelinePlay")}
          disabled={hours.length < 2}
          onClick={onPlay}
          className="timeline-play pressable pressable-scarlet grid h-11 w-11 shrink-0 place-items-center self-center rounded-2xl text-white disabled:opacity-40"
        >
          {playing ? <Pause size={16} aria-hidden /> : <Play size={16} className="translate-x-px" aria-hidden />}
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-end gap-2">
            <p className="flex min-w-0 flex-1 items-center gap-1.5 self-center truncate text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-2">
              <Clock3 size={13} className="shrink-0 text-tile-navy dark:text-[var(--focus)]" aria-hidden />
              <span className="truncate normal-case tracking-normal text-xs font-bold text-ink">{t("map.timeline")}</span>
            </p>
            <button
              type="button"
              className="mb-0.5 inline-flex h-9 shrink-0 items-center gap-1 rounded-md border border-line px-2 text-[11px] font-bold text-ink-2 hover:bg-surface-2 hover:text-ink"
              aria-expanded={true}
              aria-label={t("map.timelineHide")}
              onClick={() => setOpen(false)}
            >
              <ChevronDown size={14} aria-hidden />
              <span>{t("map.timelineHide")}</span>
            </button>
            <DayPicker
              id="timeline-from"
              label={t("map.timelineFrom")}
              value={dayFrom}
              min={dayMin || undefined}
              max={dayTo || dayMax || undefined}
              placement="up"
              onChange={onDayFrom}
            />
            <DayPicker
              id="timeline-to"
              label={t("map.timelineTo")}
              value={dayTo}
              min={dayFrom || dayMin || undefined}
              max={dayMax || undefined}
              placement="up"
              onChange={onDayTo}
            />
            {daysActive ? (
              <button
                type="button"
                onClick={onClearDays}
                className="mb-0.5 h-9 shrink-0 rounded-md border border-line px-2.5 text-[11px] font-bold text-ink-2 hover:bg-surface-2 hover:text-ink"
              >
                {t("map.timelineClearDays")}
              </button>
            ) : null}
            <p className="timeline-clock" aria-live="polite">
              <span className="timeline-clock-date">{clock.date}</span>
              <span className="timeline-clock-sep" aria-hidden />
              <time className="timeline-clock-time" dateTime={new Date(hour).toISOString()} dir="ltr">
                <span className="timeline-clock-digits">{clock.time}</span>
                {clock.period ? <span className="timeline-clock-period">{clock.period}</span> : null}
              </time>
            </p>
            <p className="timeline-count mb-1.5 shrink-0 self-end tabular-nums">{t("map.timelineCount", { shown, total })}</p>
            {!live ? (
              <button type="button" onClick={onLatest} className="mb-0.5 shrink-0 rounded-full bg-tile-navy px-2.5 py-1 text-[10px] font-bold text-white shadow-sm">
                {t("map.timelineLatest")}
              </button>
            ) : null}
          </div>
          <div className="mt-2 flex items-center gap-1">
            <button
              type="button"
              aria-label={t("map.timelineEarlier")}
              disabled={at <= 0}
              onClick={() => onStep(-1)}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink transition-colors hover:bg-surface-2 disabled:opacity-40"
            >
              <Earlier size={16} aria-hidden />
            </button>
            <input
              type="range"
              className="timeline-scrub"
              min={0}
              max={max}
              step={1}
              value={at}
              aria-label={t("map.timeline")}
              aria-valuetext={`${clock.label} ${t("map.timelineCount", { shown, total })}`}
              onChange={(event) => onScrub(Number(event.target.value))}
            />
            <button
              type="button"
              aria-label={t("map.timelineLater")}
              disabled={live}
              onClick={() => onStep(1)}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink transition-colors hover:bg-surface-2 disabled:opacity-40"
            >
              <Later size={16} aria-hidden />
            </button>
            <div
              role="group"
              aria-label={t("map.timelineSpeed")}
              className="timeline-speed ms-1 inline-flex shrink-0 items-center rounded-full border border-line bg-surface-2/70 p-0.5"
            >
              {TIMELINE_SPEEDS.map((option) => {
                const active = option === speed;
                const label = option === 0.5 ? "0.5×" : `${option}×`;
                return (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={active}
                    aria-label={t("map.timelineSpeedOption", { n: label })}
                    onClick={() => onSpeed(option)}
                    className={`h-7 min-w-9 rounded-full px-1.5 text-[10px] font-bold tabular-nums transition-colors ${
                      active
                        ? "bg-tile-navy text-white shadow-sm dark:bg-[var(--focus)] dark:text-[#0b1c2c]"
                        : "text-ink-2 hover:bg-surface hover:text-ink"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function MapStat({ n, label, mark }: { n: number; label: string; mark: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="shrink-0" aria-hidden>{mark}</span>
      <span className="text-sm font-bold tabular-nums leading-none text-ink">{n}</span>
      <span className="text-ink-2">{label}</span>
    </span>
  );
}

function StatGlyph({ icon: Icon, className }: { icon: LucideIcon; className: string }) {
  return (
    <span className={`grid h-5 w-5 place-items-center rounded-md text-white shadow-sm ${className}`}>
      <Icon size={12} strokeWidth={2.5} />
    </span>
  );
}

function FacilityMark({ kind }: { kind: Facility["kind"] }) {
  const mark = KIND_MARK[kind];
  return (
    <span dir="ltr" className={`grid h-5 w-5 place-items-center rounded-[5px] border-2 text-[10px] font-bold leading-none text-white shadow-sm ${mark.className}`}>
      {mark.letter}
    </span>
  );
}

function LayerSwitch({ on, label, tone, icon: Icon, onClick }: { on: boolean; label: string; tone: string; icon: LucideIcon; onClick: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onClick}
      className="pressable-row flex w-full items-center gap-2.5 px-3 py-2.5 text-start text-sm hover:bg-surface-2"
    >
      <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg text-white shadow-sm ${tone}`} aria-hidden>
        <Icon size={14} strokeWidth={2.25} />
      </span>
      <span className={`min-w-0 flex-1 leading-snug ${on ? "font-semibold text-ink" : "text-ink-2"}`}>{label}</span>
      <span className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 ${on ? tone : "bg-line"}`} aria-hidden>
        <span className={`h-4 w-4 rounded-full bg-white shadow-sm ${on ? "ms-auto" : ""}`} />
      </span>
    </button>
  );
}

/** Pixels to keep clear above the bottom of the map: the attribution bar plus a gap.
 *  The empty `.leaflet-bottom.leaflet-left` corner has no height, so measure the attribution control itself. */
function useAttributionOffset(root: HTMLDivElement | null) {
  const [bottom, setBottom] = useState(48);
  useEffect(() => {
    if (!root) return;
    let bar: Element | null = null;
    const ro = new ResizeObserver(() => measure());
    const measure = () => {
      const nextBar = root.querySelector(".leaflet-control-attribution");
      if (nextBar && nextBar !== bar) {
        if (bar) ro.unobserve(bar);
        bar = nextBar;
        ro.observe(bar);
      }
      const height = nextBar instanceof HTMLElement ? nextBar.getBoundingClientRect().height : 28;
      const next = Math.ceil(height) + 8;
      setBottom((prev) => (prev === next ? prev : next));
    };
    measure();
    ro.observe(root);
    const retry = window.setTimeout(measure, 300);
    return () => {
      window.clearTimeout(retry);
      ro.disconnect();
    };
  }, [root]);
  return bottom;
}

export function LiveMap() {
  const { t, lang, dir } = useI18n();
  const { fieldFocus } = useFieldFocus();
  const { selectedId, selectedIds, select, selectReport } = useUi();
  const [zoneOverlapError, setZoneOverlapError] = useState(false);
  const params = useParams<{ focusId?: string; wilayatName?: string }>();
  const focusId = params.focusId ? decodeURIComponent(params.focusId) : null;
  const wilayatName = params.wilayatName ? decodeURIComponent(params.wilayatName) : null;
  const reports = useReports();
  const facilities = useFacilities();
  const [baseChoice, setBaseChoice] = useState<BaseMapChoice>(() => readBaseMapChoice());
  const [htmlDark, setHtmlDark] = useState(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setHtmlDark(root.classList.contains("dark"));
    const obs = new MutationObserver(sync);
    obs.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
  }, []);
  const baseResolved = useMemo(
    () => resolveBaseMapStyle(baseChoice, { dark: htmlDark, fieldFocus }),
    [baseChoice, htmlDark, fieldFocus],
  );
  const chooseBaseMap = useCallback((next: BaseMapChoice) => {
    setBaseChoice(next);
    writeBaseMapChoice(next);
  }, []);
  const [layers, setLayers] = useState<Layers>({ reports: true, clusters: true, facilities: true, delayed: true, notes: true, heatmap: false, wadis: false, fuel: false, radar: false });
  const [wadiStatus, setWadiStatus] = useState<WadiStatus>({ state: "off" });
  const onWadiStatus = useCallback((status: WadiStatus) => setWadiStatus(status), []);
  const [fuelStatus, setFuelStatus] = useState<FuelStatus>({ state: "off" });
  const onFuelStatus = useCallback((status: FuelStatus) => setFuelStatus(status), []);
  const [kindOn, setKindOn] = useState(ALL_KINDS);
  const [priorityOn, setPriorityOn] = useState(ALL_PRIORITIES);
  const [q, setQ] = useState("");
  const [listOpen, setListOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ id: string; nonce: number } | null>(null);
  const [regionFocus, setRegionFocus] = useState<{ bounds: [[number, number], [number, number]]; nonce: number } | null>(null);
  const appliedWilayat = useRef<string | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [resolvedWindow, setResolvedWindow] = useState<ResolvedWindow>("24h");
  const [layersOpen, setLayersOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [spotlightOn, setSpotlightOn] = useState(false);
  const [timeIndex, setTimeIndex] = useState(Number.MAX_SAFE_INTEGER);
  const [timeFollow, setTimeFollow] = useState(true);
  const [timePlaying, setTimePlaying] = useState(false);
  const [timeSpeed, setTimeSpeed] = useState<TimelineSpeed>(1);
  const [dayFrom, setDayFrom] = useState("");
  const [dayTo, setDayTo] = useState("");
  const [keyOpen, setKeyOpen] = useState(false);
  const [baseMapOpen, setBaseMapOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);
  const [tool, setTool] = useState<MapTool | null>(null);
  const [zoneDraft, setZoneDraft] = useState<Array<[number, number]>>([]);
  const [zoneRedo, setZoneRedo] = useState<Array<[number, number]>>([]);
  const [areaDraft, setAreaDraft] = useState<Array<[number, number]>>([]);
  const [areaRedo, setAreaRedo] = useState<Array<[number, number]>>([]);
  const [areaClosed, setAreaClosed] = useState(false);
  const [areaClosedRedo, setAreaClosedRedo] = useState(false);
  const geofence = useGeofence();
  const [ruler, setRuler] = useState<{ a: [number, number] | null; b: [number, number] | null }>({ a: null, b: null });
  const [routePts, setRoutePts] = useState<{ a: [number, number] | null; b: [number, number] | null }>({ a: null, b: null });
  const [draft, setDraft] = useState<{ latitude: number; longitude: number } | null>(null);
  const [noteText, setNoteText] = useState("");
  const [areaNoteText, setAreaNoteText] = useState("");
  const mapNotes = useMapNotes();
  const createNote = useCreateMapNote();
  const layersSelected = layers.reports || layers.clusters || layers.facilities || layers.delayed || layers.notes || layers.heatmap || layers.wadis || layers.fuel || layers.radar;
  const rain = useRainMaps(layers.radar);
  const rainFrames = rain.data?.frames ?? [];
  const [rainIndex, setRainIndex] = useState(0);
  const [rainPlaying, setRainPlaying] = useState(true);
  const rainGenerated = rain.data?.generated ?? 0;
  useEffect(() => {
    setRainIndex(0);
    const reduceMotion = fieldFocus || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setRainPlaying(!reduceMotion);
  }, [rainGenerated, fieldFocus]);
  useEffect(() => {
    if (!fieldFocus) return;
    setRainPlaying(false);
    setTimePlaying(false);
  }, [fieldFocus]);
  useEffect(() => {
    if (!layers.radar || !rainPlaying || rainFrames.length < 2) return;
    const id = window.setInterval(() => setRainIndex((current) => (current + 1) % rainFrames.length), 800);
    return () => window.clearInterval(id);
  }, [layers.radar, rainPlaying, rainFrames.length]);
  const rainFrame = rainFrames[Math.min(rainIndex, Math.max(0, rainFrames.length - 1))] ?? null;
  const rainClock = (time: number) => new Date(time * 1000).toLocaleTimeString(lang === "ar" ? "ar-OM-u-nu-latn" : "en-GB", { hour: "2-digit", minute: "2-digit" });
  const radarTiles = layers.radar && rainFrame
    ? {
        rain: rainTileUrl(rainFrame.path, "rain"),
        // Field Focus skips the infrared cloud layer to cut tile traffic.
        clouds: fieldFocus ? null : rainTileUrl(cloudPathAt(rain.data?.clouds ?? [], rainFrame.time) ?? "", "clouds"),
      }
    : null;
  const radarFrame = radarTiles?.rain ? { rain: radarTiles.rain, clouds: radarTiles.clouds } : null;
  const forecastUntil = rainFrames.filter((frame) => frame.kind === "forecast").at(-1)?.time;
  const radarSummary = rain.isError
    ? t("map.radarError")
    : !rain.data
      ? t("map.radarLoading")
      : rainFrames.length === 0
        ? t("map.radarEmpty")
        : `${forecastUntil ? t("map.radarForecast", { time: rainClock(forecastUntil) }) : t("map.radarPast")}${rain.data.clouds.length > 0 ? ` ${t("map.radarClouds")}` : ""}`;
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const attributionOffset = useAttributionOffset(frame);
  const needle = q.trim();
  const openMatch = useMemo(
    () => (focusId ? (reports.data ?? []).find((r) => r.id === focusId) ?? null : null),
    [focusId, reports.data],
  );
  const resolvedReports = useResolvedReports(resolvedWindow, { enabled: showResolved });
  const searchResolved = useResolvedReports("all", { enabled: needle.length > 0 || (!!focusId && !openMatch) });
  const appliedFocus = useRef<string | null>(null);

  const visibleFacilities = useMemo(() => {
    if (!layers.facilities) return [];
    return (facilities.data ?? []).filter((f) => kindOn[f.kind]);
  }, [layers.facilities, facilities.data, kindOn]);

  const visible = useMemo(() => (reports.data ?? []).filter(isOpen), [reports.data]);
  const mapped = useMemo(
    () => (layers.reports ? visible.filter((report) => priorityOn[report.priority]) : visible),
    [visible, layers.reports, priorityOn],
  );
  const resolvedVisible = useMemo(() => (showResolved ? (resolvedReports.data ?? []) : []), [showResolved, resolvedReports.data]);
  const allTimelineStamps = useMemo(() => {
    const stamps = mapped.map((report) => Date.parse(report.createdAt));
    for (const report of resolvedVisible) stamps.push(Date.parse(report.createdAt));
    return stamps;
  }, [mapped, resolvedVisible]);
  const dayBounds = useMemo(() => {
    const finite = allTimelineStamps.filter((stamp): stamp is number => Number.isFinite(stamp));
    if (finite.length === 0) return { min: "", max: "" };
    return { min: dayKey(Math.min(...finite)), max: dayKey(Math.max(...finite)) };
  }, [allTimelineStamps]);
  const hours = useMemo(
    () => timelineHours(stampsInDayRange(allTimelineStamps, dayFrom || null, dayTo || null)),
    [allTimelineStamps, dayFrom, dayTo],
  );
  const hoursRef = useRef(hours);
  hoursRef.current = hours;
  const at = hours.length === 0 ? 0 : Math.min(timeIndex, hours.length - 1);
  const atRef = useRef(at);
  atRef.current = at;
  const timed = useMemo(() => (hours.length === 0 ? mapped : visibleAtHour(mapped, hours[at]!)), [mapped, hours, at]);
  const timedResolved = useMemo(
    () => (hours.length === 0 ? resolvedVisible : visibleAtHour(resolvedVisible, hours[at]!)),
    [resolvedVisible, hours, at],
  );
  useEffect(() => {
    const last = Math.max(0, hours.length - 1);
    setTimeIndex((current) => (timeFollow ? last : Math.min(current, last)));
  }, [hours.length, timeFollow]);
  useEffect(() => {
    if (!timePlaying) return;
    if (hours.length < 2 || at >= hours.length - 1) {
      setTimePlaying(false);
      setTimeFollow(true);
      return;
    }
    const delay = Math.max(200, Math.round(TIMELINE_BASE_MS / timeSpeed));
    const id = window.setTimeout(() => setTimeIndex(at + 1), delay);
    return () => window.clearTimeout(id);
  }, [timePlaying, at, hours.length, timeSpeed]);
  useEffect(() => {
    if (!focus) return;
    const report = (reports.data ?? []).find((row) => row.id === focus.id)
      ?? (searchResolved.data ?? []).find((row) => row.id === focus.id);
    if (!report) return;
    const stamp = Date.parse(report.createdAt);
    if (!Number.isFinite(stamp)) return;
    const slot = hoursRef.current.indexOf(hourFloor(stamp));
    if (slot < 0 || atRef.current >= slot) return;
    setTimePlaying(false);
    setTimeFollow(slot >= hoursRef.current.length - 1);
    setTimeIndex(slot);
  }, [focus, reports.data, searchResolved.data]);
  const matches = useMemo(() => {
    if (!needle) return [];
    const openHits = (reports.data ?? []).filter((r) => reportMatchesQuery(r, needle));
    const seen = new Set(openHits.map((r) => r.id));
    const resolvedHits = (searchResolved.data ?? []).filter((r) => !seen.has(r.id) && reportMatchesQuery(r, needle));
    return [...openHits, ...resolvedHits].slice(0, 8);
  }, [needle, reports.data, searchResolved.data]);
  const facilityCounts = useMemo(() => {
    const counts: Record<Facility["kind"], number> = { hospital: 0, police: 0, "civil-defence": 0 };
    for (const facility of visibleFacilities) counts[facility.kind] += 1;
    return counts;
  }, [visibleFacilities]);
  const mapFacts = useMemo(() => {
    const located = timed.filter(hasLocation);
    const clusters = new Set(located.filter((report) => report.clusterSize > 1).map((report) => report.clusterId));
    return {
      reports: layers.reports ? located.length : 0,
      delayed: layers.delayed ? located.filter(isDelayed).length : 0,
      clusters: layers.clusters ? clusters.size : 0,
    };
  }, [timed, layers.reports, layers.delayed, layers.clusters]);

  useEffect(() => {
    if (!wilayatName) {
      appliedWilayat.current = null;
      return;
    }
    if (appliedWilayat.current === wilayatName) return;
    const bounds = wilayatBounds(wilayatName);
    appliedWilayat.current = wilayatName;
    if (!bounds) {
      setNotice(t("map.noResults"));
      return;
    }
    setNotice(null);
    select(null);
    setFocus(null);
    setRegionFocus({ bounds, nonce: Date.now() });
  }, [wilayatName, select, t]);

  useEffect(() => {
    if (!focusId) {
      appliedFocus.current = null;
      return;
    }
    if (appliedFocus.current === focusId) return;
    const resolvedHit = (searchResolved.data ?? []).find((r) => r.id === focusId) ?? null;
    const report = openMatch ?? resolvedHit;
    if (!report) {
      if (reports.isLoading || (!openMatch && searchResolved.isLoading)) return;
      if (!openMatch && searchResolved.fetchStatus === "fetching") return;
      appliedFocus.current = focusId;
      setNotice(t("map.noResults"));
      return;
    }
    appliedFocus.current = focusId;
    if (!hasLocation(report)) {
      setNotice(t("map.searchNoLocation"));
      return;
    }
    setNotice(null);
    if (report.status === "resolved") {
      const resolvedAt = (report as { resolvedAt?: string | null }).resolvedAt ?? null;
      setShowResolved(true);
      setResolvedWindow((current) => windowThatShows(current, resolvedAt));
    }
    setLayers((l) => (l.reports ? l : { ...l, reports: true }));
    setPriorityOn((current) => (current[report.priority] ? current : { ...current, [report.priority]: true }));
    setFocus({ id: report.id, nonce: Date.now() });
  }, [focusId, openMatch, reports.isLoading, searchResolved.data, searchResolved.isLoading, searchResolved.fetchStatus, t]);

  function pickReport(r: Report) {
    const members =
      r.clusterSize > 1
        ? (reports.data ?? []).filter((row) => row.clusterId === r.clusterId).map((row) => row.id)
        : [r.id];
    selectReport(
      { id: r.id, clusterId: r.clusterId, clusterSize: r.clusterSize },
      members.length > 0 ? members : [r.id],
    );
  }

  function choose(r: Report & { resolvedAt?: string | null }) {
    setListOpen(false);
    const resolvedAt = r.resolvedAt ?? null;
    if (!hasLocation(r)) {
      setNotice(t("map.searchNoLocation"));
      pickReport(r);
      return;
    }
    setNotice(null);
    if (r.status === "resolved") {
      setShowResolved(true);
      setResolvedWindow((current) => windowThatShows(current, resolvedAt));
    }
    setLayers((l) => (l.reports ? l : { ...l, reports: true }));
    setPriorityOn((current) => (current[r.priority] ? current : { ...current, [r.priority]: true }));
    pickReport(r);
    setFocus({ id: r.id, nonce: Date.now() });
  }

  function tryCloseZone(ring: Array<[number, number]>) {
    const result = addZone(ring);
    if (!result.ok) {
      setZoneOverlapError(true);
      return;
    }
    setZoneOverlapError(false);
    setZoneDraft([]);
    setZoneRedo([]);
  }

  const straightMeters = ruler.a && ruler.b ? distanceMeters(ruler.a, ruler.b) : null;
  const distanceLabel = straightMeters === null ? null : t("map.rulerDistance", { distance: formatDistance(straightMeters, t) });
  const road = useRoadRoute(routePts.a, routePts.b);
  const routeFailed = !road.isSuccess && !road.isPending && routePts.a && routePts.b;
  const routeLabel = !routePts.a || !routePts.b
    ? null
    : road.isPending
      ? t("map.routeLoading")
      : road.isSuccess
        ? t("map.routeSummary", { distance: formatDistance(road.data.distanceM, t), minutes: Math.max(1, Math.round(road.data.durationS / 60)) })
        : routeFailed && road.error instanceof ApiRequestError && road.error.status === 404
          ? t("map.routeNone")
          : t("map.routeUnavailable");
  const routePath = road.isSuccess && routePts.a && routePts.b ? road.data.coordinates : null;

  function clearAreaMeasure() {
    setAreaDraft([]);
    setAreaRedo([]);
    setAreaClosed(false);
    setAreaClosedRedo(false);
    setAreaNoteText("");
  }

  function finishAreaMeasure(points?: Array<[number, number]>) {
    const ring = points ?? areaDraft;
    if (ring.length < 3) return;
    setAreaDraft(ring);
    setAreaClosed(true);
    setAreaRedo([]);
    setAreaClosedRedo(false);
  }

  function undoZoneCorner() {
    setZoneDraft((current) => {
      if (current.length === 0) return current;
      const last = current[current.length - 1]!;
      setZoneRedo((stack) => [...stack, last]);
      return current.slice(0, -1);
    });
  }

  function redoZoneCorner() {
    setZoneRedo((stack) => {
      if (stack.length === 0) return stack;
      const next = stack[stack.length - 1]!;
      setZoneDraft((current) => [...current, next]);
      return stack.slice(0, -1);
    });
  }

  function undoAreaCorner() {
    if (areaClosed) {
      setAreaClosed(false);
      setAreaClosedRedo(true);
      return;
    }
    setAreaDraft((current) => {
      if (current.length === 0) return current;
      const last = current[current.length - 1]!;
      setAreaRedo((stack) => [...stack, last]);
      setAreaClosedRedo(false);
      return current.slice(0, -1);
    });
  }

  function redoAreaCorner() {
    if (areaClosedRedo && areaDraft.length >= 3) {
      setAreaClosed(true);
      setAreaClosedRedo(false);
      return;
    }
    setAreaRedo((stack) => {
      if (stack.length === 0) return stack;
      const next = stack[stack.length - 1]!;
      setAreaDraft((current) => [...current, next]);
      setAreaClosedRedo(false);
      return stack.slice(0, -1);
    });
  }

  function pick(latitude: number, longitude: number) {
    const place = (current: { a: [number, number] | null; b: [number, number] | null }) =>
      !current.a || current.b ? { a: [latitude, longitude] as [number, number], b: null } : { a: current.a, b: [latitude, longitude] as [number, number] };
    if (tool === "ruler") setRuler(place);
    else if (tool === "route") setRoutePts(place);
    else if (tool === "pin") setDraft({ latitude, longitude });
    else if (tool === "zone") {
      const next: [number, number] = [latitude, longitude];
      if (zoneDraft.length >= 3 && distanceMeters(zoneDraft[0]!, next) < 80) {
        tryCloseZone(zoneDraft);
        return;
      }
      setZoneOverlapError(false);
      setZoneRedo([]);
      setZoneDraft((current) => [...current, next]);
    } else if (tool === "area") {
      if (areaClosed) {
        setAreaDraft([[latitude, longitude]]);
        setAreaClosed(false);
        setAreaRedo([]);
        setAreaClosedRedo(false);
        return;
      }
      const next: [number, number] = [latitude, longitude];
      if (areaDraft.length >= 3 && distanceMeters(areaDraft[0], next) < 80) {
        finishAreaMeasure(areaDraft);
        return;
      }
      setAreaRedo([]);
      setAreaClosedRedo(false);
      setAreaDraft((current) => [...current, next]);
    }
  }

  function chooseTool(next: MapTool) {
    setTool((current) => (current === next ? null : next));
    if (next !== "pin") setDraft(null);
    if (next !== "ruler") setRuler({ a: null, b: null });
    if (next !== "route") setRoutePts({ a: null, b: null });
    if (next !== "area") clearAreaMeasure();
    if (next !== "zone") {
      setZoneDraft([]);
      setZoneRedo([]);
      setZoneOverlapError(false);
    }
  }

  async function saveNote() {
    if (!draft || noteText.trim().length === 0 || createNote.isPending) return;
    try {
      await createNote.mutateAsync({ note: noteText.trim(), latitude: draft.latitude, longitude: draft.longitude });
      setNoteText("");
      setDraft(null);
    } catch {
      // The button stays, and the error line below explains it.
    }
  }

  async function saveAreaNote() {
    const measured = polygonAreaSqMeters(areaDraft);
    const centre = polygonCentroid(areaDraft);
    if (areaDraft.length < 3 || measured == null || centre == null || areaNoteText.trim().length === 0 || createNote.isPending) return;
    try {
      await createNote.mutateAsync({
        note: areaNoteText.trim(),
        latitude: centre[0],
        longitude: centre[1],
        polygon: areaDraft,
        areaSqM: measured,
      });
      clearAreaMeasure();
    } catch {
      // The button stays, and the error line below explains it.
    }
  }

  if (reports.isLoading) return <Spinner label={t("common.loading")} />;
  if (reports.isError && !reports.data) return <ErrorBanner message={t("conn.noData")} onRetry={() => reports.refetch()} />;

  const routeDistance = road.isSuccess ? formatDistance(road.data.distanceM, t) : null;
  const areaSqM = polygonAreaSqMeters(areaDraft);
  const areaValue = areaSqM == null ? null : formatArea(areaSqM, t);
  const areaLabel = areaValue == null ? null : t("map.areaResult", { area: areaValue });
  const areaHint = areaClosed
    ? t("map.areaLocked")
    : areaDraft.length === 0
      ? t("map.areaStart")
      : areaDraft.length < 3
        ? t("map.areaNext")
        : t("map.areaReady");
  const activeToolLabel =
    tool === "ruler" ? (distanceLabel ?? t("map.ruler"))
    : tool === "route" ? (routeDistance ?? t("map.route"))
    : tool === "pin" ? t("map.notePin")
    : tool === "zone" ? t("map.zone")
    : tool === "area" ? (areaLabel ?? t("map.area"))
    : null;
  const zoneHint = zoneDraft.length === 0
    ? (geofence.zones.length > 0 ? t("map.zoneSaved", { n: geofence.zones.length }) : t("map.zoneStart"))
    : zoneDraft.length < 3
      ? t("map.zoneNext")
      : t("map.zoneReady");
  const zoneLabelFor = (report: Report) => {
    if (report.latitude == null || report.longitude == null) return null;
    const hit = zoneForPoint(report.latitude, report.longitude, geofence.zones);
    return hit ? t("map.zoneTag", { name: hit.name }) : null;
  };
  const onMapSelect = (id: string) => {
    const report = (reports.data ?? []).find((row) => row.id === id)
      ?? timed.find((row) => row.id === id)
      ?? timedResolved.find((row) => row.id === id);
    if (!report) {
      select(id);
      return;
    }
    pickReport(report);
  };
  const areaCentroid = areaDraft.length >= 3 ? polygonCentroid(areaDraft) : null;
  const drawHistory =
    tool === "zone"
      ? {
          canUndo: zoneDraft.length > 0,
          canRedo: zoneRedo.length > 0,
          onUndo: undoZoneCorner,
          onRedo: redoZoneCorner,
        }
      : tool === "area"
        ? {
            canUndo: areaDraft.length > 0 || areaClosed,
            canRedo: areaRedo.length > 0 || areaClosedRedo,
            onUndo: undoAreaCorner,
            onRedo: redoAreaCorner,
          }
        : null;

  return (
    <div className="flex h-[calc(100svh-12.5rem)] min-h-[520px] flex-col gap-2">
    {toolsOpen ? (
      <div id="map-tools-window" role="dialog" aria-labelledby="map-tools-title" className="mx-auto w-[min(28rem,100%)] shrink-0 overflow-hidden rounded-xl border border-line bg-surface shadow-lg">
        <div className="flex items-center gap-1.5 bg-tile-navy px-2.5 py-2 text-white">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-white/15" aria-hidden>
            <Wrench size={14} />
          </span>
          <p id="map-tools-title" className="min-w-0 flex-1 truncate text-sm font-bold leading-none">{t("map.tools")}</p>
          <button
            type="button"
            aria-expanded
            aria-controls="map-tools-window"
            onClick={() => setToolsOpen(false)}
            className="inline-flex h-6 shrink-0 items-center gap-0.5 rounded-md bg-[var(--accent-scarlet)] px-1.5 text-[11px] font-semibold text-white hover:brightness-110"
          >
            <ChevronUp size={13} aria-hidden />
            {t("map.toolsHide")}
          </button>
        </div>
        <div className="px-2 pt-2 pb-3" role="toolbar" aria-label={t("map.tools")}>
          {/*
            Primary (draw/mark, most used first): zone → pin → area.
            Secondary (measure/focus): ruler → route → spotlight.
          */}
          <p className="mb-1 px-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-2">{t("map.toolsPrimary")}</p>
          <div className="grid grid-cols-3 gap-1">
            {([
              { id: "zone" as const, label: t("map.zone"), tip: t("map.toolTip.zone"), icon: Pentagon, well: "bg-tile-crimson", outline: "outline-tile-crimson", tint: "bg-tile-crimson/10" },
              { id: "pin" as const, label: t("map.notePin"), tip: t("map.toolTip.pin"), icon: MapPin, well: "bg-[#b45309]", outline: "outline-[#b45309]", tint: "bg-[#b45309]/10" },
              { id: "area" as const, label: t("map.area"), tip: t("map.toolTip.area"), icon: SquareDashed, well: "bg-[#0f766e]", outline: "outline-[#0f766e]", tint: "bg-[#0f766e]/10" },
            ]).map(({ id, label, tip, icon: Icon, well, outline, tint }) => {
              const on = tool === id;
              return (
                <button key={id} type="button" aria-pressed={on} aria-label={tip} title={tip} onClick={() => chooseTool(id)} className={`pressable flex flex-col items-center gap-1 rounded-xl px-0.5 py-1.5 text-[10px] font-bold leading-tight ${on ? `${tint} text-ink outline outline-2 -outline-offset-2 ${outline}` : "text-ink-2"}`}>
                  <span className={`grid h-8 w-8 place-items-center rounded-lg text-white shadow-sm ${well}`} aria-hidden>
                    <Icon size={16} />
                  </span>
                  {label}
                </button>
              );
            })}
          </div>
          <div className="my-2 h-px bg-line" role="separator" aria-hidden />
          <p className="mb-1 px-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-2">{t("map.toolsSecondary")}</p>
          <div className="grid grid-cols-3 gap-1">
            {([
              { id: "ruler" as const, label: t("map.ruler"), tip: t("map.toolTip.ruler"), icon: Ruler, well: "bg-tile-navy", outline: "outline-tile-navy", tint: "bg-tile-navy/10" },
              { id: "route" as const, label: t("map.route"), tip: t("map.toolTip.route"), icon: Route, well: "bg-[#1d4ed8]", outline: "outline-[#1d4ed8]", tint: "bg-[#1d4ed8]/10" },
            ]).map(({ id, label, tip, icon: Icon, well, outline, tint }) => {
              const on = tool === id;
              return (
                <button key={id} type="button" aria-pressed={on} aria-label={tip} title={tip} onClick={() => chooseTool(id)} className={`pressable flex flex-col items-center gap-1 rounded-xl px-0.5 py-1.5 text-[10px] font-bold leading-tight ${on ? `${tint} text-ink outline outline-2 -outline-offset-2 ${outline}` : "text-ink-2"}`}>
                  <span className={`grid h-8 w-8 place-items-center rounded-lg text-white shadow-sm ${well}`} aria-hidden>
                    <Icon size={16} />
                  </span>
                  {label}
                </button>
              );
            })}
            <button
              type="button"
              role="switch"
              aria-checked={spotlightOn}
              aria-label={t("map.toolTip.spotlight")}
              title={t("map.toolTip.spotlight")}
              onClick={() => setSpotlightOn((on) => !on)}
              className={`pressable flex flex-col items-center gap-1 rounded-xl px-0.5 py-1.5 text-[10px] font-bold leading-tight ${spotlightOn ? "bg-[#5b21b6]/10 text-ink outline outline-2 -outline-offset-2 outline-[#5b21b6]" : "text-ink-2"}`}
            >
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#5b21b6] text-white shadow-sm" aria-hidden>
                <Focus size={16} />
              </span>
              {t("map.spotlightShort")}
            </button>
          </div>
          {spotlightOn && (
            <div className="mt-1.5 flex items-start gap-1.5 rounded-lg bg-[#5b21b6]/10 px-2 py-1.5 text-[11px] leading-snug" role="status">
              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[#5b21b6]" aria-hidden />
              <span className="min-w-0 flex-1 font-semibold text-ink">{t("map.spotlightHint")}</span>
            </div>
          )}
          {tool && tool !== "zone" && tool !== "area" && !(tool === "pin" && draft) && (
            <div className={`mt-1.5 flex items-start gap-1.5 rounded-lg px-2 py-1.5 text-[11px] leading-snug ${tool === "pin" ? "bg-[#b45309]/10" : tool === "route" ? "bg-[#1d4ed8]/10" : "bg-tile-navy/10"}`}>
              <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${tool === "pin" ? "bg-[#b45309]" : tool === "route" ? "bg-[#1d4ed8]" : "bg-tile-navy"}`} aria-hidden />
              <span className="min-w-0 flex-1 font-semibold text-ink">
                {tool === "ruler" ? (distanceLabel ?? (ruler.a ? t("map.rulerNext") : t("map.rulerStart"))) : tool === "route" ? (routeLabel ?? (routePts.a ? t("map.rulerNext") : t("map.rulerStart"))) : t("map.notePrompt")}
              </span>
              {(tool === "ruler" ? ruler.a : tool === "route" ? routePts.a : null) && (
                <button type="button" className="shrink-0 font-bold text-ink-2 hover:text-ink" onClick={() => tool === "ruler" ? setRuler({ a: null, b: null }) : setRoutePts({ a: null, b: null })}>{t("map.rulerClear")}</button>
              )}
            </div>
          )}
          {tool === "zone" && (
            <div className="mt-1.5 space-y-1.5 rounded-lg bg-tile-crimson/10 px-2 py-1.5">
              <p className="text-[11px] font-semibold leading-snug text-ink">{zoneHint}</p>
              {zoneOverlapError ? <p role="alert" className="text-[11px] font-semibold text-tile-crimson">{t("map.zoneOverlap")}</p> : null}
              <div className="flex gap-1">
                <Button type="button" size="sm" className="flex-1" disabled={zoneDraft.length < 3} onClick={() => tryCloseZone(zoneDraft)}>{t("map.zoneClose")}</Button>
                <Button type="button" size="sm" variant="outline" disabled={zoneDraft.length === 0 && geofence.zones.length === 0} onClick={() => { setZoneDraft([]); setZoneRedo([]); setZoneOverlapError(false); clearZones(); }}>{t("map.zoneClear")}</Button>
              </div>
              {geofence.zones.length > 0 ? (
                <ul className="space-y-1 border-t border-tile-crimson/20 pt-1.5" aria-label={t("map.zoneList")}>
                  {geofence.zones.map((zone) => (
                    <li key={zone.id} className="flex items-center gap-1">
                      <label className="sr-only" htmlFor={`zone-name-${zone.id}`}>{t("map.zoneRename")}</label>
                      <Input
                        id={`zone-name-${zone.id}`}
                        className="h-7 flex-1 text-xs"
                        value={zone.name}
                        maxLength={40}
                        onChange={(event) => renameZone(zone.id, event.target.value)}
                      />
                      <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-[10px]" onClick={() => removeZone(zone.id)}>{t("map.zoneClearOne")}</Button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          )}
          {tool === "area" && (
            <div className="mt-1.5 space-y-1.5 rounded-lg bg-[#0f766e]/10 px-2 py-1.5">
              <p className="text-[11px] font-semibold leading-snug text-ink">{areaHint}</p>
              {areaLabel ? (
                <p className="text-[12px] font-bold tabular-nums text-[#0f766e] dark:text-[#5eead4]" role="status">
                  {areaLabel}
                </p>
              ) : areaDraft.length >= 2 ? (
                <p className="text-[11px] font-semibold text-ink-2">{t("map.areaNeed")}</p>
              ) : null}
              <div className="flex gap-1">
                <Button type="button" size="sm" className="flex-1" disabled={areaDraft.length < 3 || areaClosed} onClick={() => finishAreaMeasure()}>{t("map.areaDone")}</Button>
                <Button type="button" size="sm" variant="outline" disabled={areaDraft.length === 0 && areaNoteText.length === 0} onClick={clearAreaMeasure}>{t("map.areaClear")}</Button>
              </div>
              {areaDraft.length >= 3 && (
                <div className="space-y-1.5 border-t border-[#0f766e]/20 pt-1.5">
                  <p className="text-[11px] font-semibold text-ink-2">{t("map.areaNotePrompt")}</p>
                  <Textarea
                    value={areaNoteText}
                    maxLength={500}
                    rows={2}
                    className="min-h-14 bg-surface"
                    placeholder={t("map.areaNotePlaceholder")}
                    onChange={(event) => setAreaNoteText(event.target.value)}
                  />
                  <Button
                    type="button"
                    size="sm"
                    className="w-full"
                    disabled={areaNoteText.trim().length === 0 || createNote.isPending}
                    onClick={() => void saveAreaNote()}
                  >
                    {createNote.isPending ? t("map.noteSaving") : t("map.areaNoteSave")}
                  </Button>
                  {createNote.isError && tool === "area" && (
                    <p role="alert" className="text-xs text-tile-crimson">{t("map.noteError")}</p>
                  )}
                </div>
              )}
            </div>
          )}
          {tool === "pin" && draft && (
            <div className="mt-1.5 space-y-1.5">
              <p dir="ltr" className="text-center text-xs font-semibold tabular-nums text-ink-2">{draft.latitude.toFixed(5)}, {draft.longitude.toFixed(5)}</p>
              <Textarea value={noteText} maxLength={500} rows={2} className="min-h-14" placeholder={t("map.notePlaceholder")} onChange={(event) => setNoteText(event.target.value)} />
              <div className="flex gap-1">
                <Button type="button" size="sm" className="flex-1" disabled={noteText.trim().length === 0 || createNote.isPending} onClick={() => void saveNote()}>
                  {createNote.isPending ? t("map.noteSaving") : t("map.noteSave")}
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => { setDraft(null); setNoteText(""); }}>{t("common.cancel")}</Button>
              </div>
              {createNote.isError && <p role="alert" className="text-xs text-tile-crimson">{t("map.noteError")}</p>}
            </div>
          )}
        </div>
      </div>
    ) : (
      <button
        type="button"
        aria-expanded={false}
        aria-controls="map-tools-window"
        onClick={() => setToolsOpen(true)}
        className="pressable pressable-scarlet mx-auto inline-flex h-10 max-w-full shrink-0 items-center gap-2 rounded-full border border-white/25 ps-1.5 pe-1.5 text-xs font-bold text-white"
      >
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/15" aria-hidden>
          <Wrench size={14} />
        </span>
        <span className="truncate">{t("map.tools")}</span>
        {spotlightOn && (
          <span className="max-w-28 truncate rounded-full bg-[#5b21b6] px-2 py-1 text-[10px] font-semibold text-white">{t("map.spotlightTool")}</span>
        )}
        {activeToolLabel && (
          <span className={`max-w-36 truncate rounded-full px-2 py-1 text-[10px] font-semibold text-white ${tool === "pin" ? "bg-[#b45309]" : tool === "route" ? "bg-[#1d4ed8]" : tool === "zone" ? "bg-tile-crimson" : tool === "area" ? "bg-[#0f766e]" : "bg-white/20"}`}>
            {activeToolLabel}
          </span>
        )}
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/12" aria-hidden>
          <ChevronDown size={14} />
        </span>
      </button>
    )}
    <div className="flex min-h-0 flex-1 gap-2">
    <div ref={setFrame} className="map-frame relative min-h-0 min-w-0 flex-1">
      <h1 className="sr-only">{t("nav.map")}</h1>
      {layers.radar && rainFrame ? (
        <div className="pointer-events-none absolute left-1/2 z-[1100] -translate-x-1/2 rounded-full border border-line bg-surface/95 px-3 py-1 text-[11px] font-bold text-ink shadow" style={{ bottom: attributionOffset }}>
          <span dir="ltr">{rainClock(rainFrame.time)}</span>
          <span className="ms-1.5 text-ink-2">{rainFrame.kind === "forecast" ? t("map.radarNowcast") : t("map.radarObserved")}</span>
        </div>
      ) : null}
      {drawHistory && (drawHistory.canUndo || drawHistory.canRedo) ? (
        <div
          className="map-draw-history absolute left-1/2 z-[1110] -translate-x-1/2"
          style={{ bottom: attributionOffset + (layers.radar && rainFrame ? 36 : 0) }}
          role="group"
          aria-label={t("map.drawHistory")}
        >
          <button
            type="button"
            disabled={!drawHistory.canUndo}
            onClick={drawHistory.onUndo}
            className="map-draw-history__btn"
          >
            <Undo2 size={14} aria-hidden />
            {t("map.undoCorner")}
          </button>
          <button
            type="button"
            disabled={!drawHistory.canRedo}
            onClick={drawHistory.onRedo}
            className="map-draw-history__btn"
          >
            <Redo2 size={14} aria-hidden />
            {t("map.redoCorner")}
          </button>
        </div>
      ) : null}
      <MapView className="map-surface h-full" reports={timed} resolved={timedResolved} facilities={visibleFacilities} spotlightFacilities={facilities.data ?? []} spotlight={spotlightOn} layers={layers} selectedId={selectedId} selectedIds={selectedIds} focusId={focus?.id ?? null} focusNonce={focus?.nonce ?? 0} regionBounds={regionFocus?.bounds ?? null} regionNonce={regionFocus?.nonce ?? 0} onSelect={onMapSelect} onPick={tool ? pick : undefined} ruler={{ ...ruler, label: distanceLabel }} route={{ ...routePts, path: routePath, label: routeDistance }} notes={mapNotes.data ?? []} draft={draft} zones={geofence.zones} zoneDraft={zoneDraft} zoneLabelFor={zoneLabelFor} areaMeasure={{ points: areaDraft, closed: areaClosed, label: areaValue, centroid: areaCentroid }} onWadiStatus={onWadiStatus} onFuelStatus={onFuelStatus} radarFrame={radarFrame} baseStyle={baseResolved.style} />

      <div
        className={`map-key-curtain absolute start-3 z-[1100] ${keyOpen ? "map-key-curtain-open" : ""}`}
        style={{ bottom: attributionOffset }}
      >
        <button
          type="button"
          className="map-key-toggle"
          aria-expanded={keyOpen}
          aria-controls="map-key-body"
          onClick={() => setKeyOpen((open) => !open)}
        >
          {t("map.key")}
        </button>
        <div id="map-key-body" className="map-key-body" role="note" aria-label={t("map.pinHelp")}>
          {PRIORITIES.map((priority) => (
            <div key={priority} className="flex items-center gap-2">
              <span dir="ltr" aria-hidden className="pin-shell pin-key"><span className={`pin pin-${priority} ${priorityShapeClass(priority)}`} /></span>
              <span className="text-xs font-semibold text-ink">{t(priorityKey(priority))}</span>
            </div>
          ))}
          <div className="flex items-center gap-2">
            <span dir="ltr" aria-hidden className="pin-shell pin-key pin-delayed"><span className={`pin pin-medium ${priorityShapeClass("medium")}`} /></span>
            <span className="text-xs font-semibold text-ink">{t("map.pinDelayed")}</span>
          </div>
        </div>
      </div>

      <div
        className={`map-basemap-curtain absolute start-3 top-3 z-[1110] ${baseMapOpen ? "map-basemap-curtain-open" : ""}`}
      >
        <button
          type="button"
          className="map-basemap-toggle"
          aria-expanded={baseMapOpen}
          aria-controls="map-basemap-body"
          onClick={() => setBaseMapOpen((open) => !open)}
        >
          {t("map.baseMap")}
        </button>
        <div id="map-basemap-body" className="map-basemap-body" role="group" aria-label={t("map.baseMap")}>
          <div className="map-basemap-chips">
            {BASE_MAP_CHOICES.map((choice) => {
              const active = baseChoice === choice;
              return (
                <button
                  key={choice}
                  type="button"
                  aria-pressed={active}
                  onClick={() => chooseBaseMap(choice)}
                  className={`map-basemap-chip ${active ? "map-basemap-chip-on" : ""}`}
                >
                  {t(`map.baseMap.${choice}` as Key)}
                </button>
              );
            })}
          </div>
          {baseResolved.satelliteBlocked ? (
            <p role="status" className="map-basemap-note">
              {t("map.baseMap.satelliteBlocked")}
            </p>
          ) : null}
        </div>
      </div>

      <div className={`absolute top-3 z-[1110] ${searchOpen || needle.length > 0 ? "end-3 w-64" : "end-0 w-auto"}`}>
        <div className={`relative z-20 shrink-0 ${searchOpen || needle.length > 0 ? "px-1 pt-2" : "pe-3 pt-2"}`}>
          {searchOpen || needle.length > 0 ? (
            <label className="relative block">
              <span className="sr-only">{t("map.search")}</span>
              <Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-2" aria-hidden />
              <Input
                ref={searchRef}
                role="combobox"
                aria-expanded={listOpen && needle.length > 0}
                aria-controls="map-search-results"
                aria-autocomplete="list"
                className="ps-9 shadow"
                value={q}
                onChange={(e) => { setQ(e.target.value); setListOpen(true); setNotice(null); }}
                onFocus={() => { setSearchOpen(true); setListOpen(true); }}
                onBlur={() => {
                  window.setTimeout(() => {
                    setListOpen(false);
                    if (q.trim().length === 0) setSearchOpen(false);
                  }, 0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && matches[0]) {
                    e.preventDefault();
                    choose(matches[0]);
                  } else if (e.key === "Escape") {
                    setListOpen(false);
                    if (q.trim().length === 0) {
                      setSearchOpen(false);
                      searchRef.current?.blur();
                    } else {
                      setQ("");
                      setNotice(null);
                    }
                  }
                }}
                placeholder={t("map.search")}
              />
            </label>
          ) : (
            <button
              type="button"
              aria-label={t("map.search")}
              aria-expanded={false}
              onClick={() => setSearchOpen(true)}
              className="map-search-tab"
            >
              <Search size={14} aria-hidden />
              <span>{t("map.searchTab")}</span>
            </button>
          )}
          {listOpen && needle.length > 0 && (
            <div id="map-search-results" role="listbox" className="absolute inset-x-1 top-full z-20 mt-1 max-h-60 overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-lg">
              {matches.length === 0 ? (
                <p role="status" className="px-2 py-2 text-xs text-ink-2">{searchResolved.isLoading ? t("common.loading") : t("map.noResults")}</p>
              ) : matches.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  role="option"
                  onMouseDown={(e) => { e.preventDefault(); choose(r); }}
                  className="flex w-full flex-col rounded-lg px-2 py-1.5 text-start hover:bg-surface-2"
                >
                  <span dir="ltr" className="text-sm font-semibold">{r.localId}</span>
                  <span className="truncate text-xs text-ink-2">{t(hazardKey(r.hazardType))}{r.status === "resolved" ? ` · ${t("status.resolved")}` : ""}</span>
                </button>
              ))}
            </div>
          )}
          {notice && <p role="status" className="mt-1 rounded-lg bg-surface p-2 text-xs shadow">{notice}</p>}
        </div>
      </div>
    </div>
      <aside
        className="layers-side-panel"
        data-open={layersOpen ? "true" : "false"}
        aria-label={t("map.layers")}
      >
        {layersOpen ? (
        <div id="map-layer-panel" className="layer-drawer h-full rounded-xl border border-line bg-surface shadow-lg">
          <div className="sticky top-0 z-10 rounded-t-xl border-b border-line bg-surface">
            <div className="flex items-center gap-1.5 rounded-t-xl bg-tile-navy px-2.5 py-2 text-white">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-white/15" aria-hidden>
                <LayersIcon size={14} />
              </span>
              <p className="min-w-0 flex-1 truncate text-sm font-bold leading-none">{t("map.layers")}</p>
              <button
                type="button"
                aria-expanded={layersOpen}
                aria-controls="map-layer-panel"
                onClick={() => setLayersOpen(false)}
                className="inline-flex h-6 shrink-0 items-center gap-0.5 rounded-md bg-[var(--accent-scarlet)] px-1.5 text-[11px] font-semibold text-white hover:brightness-110"
              >
                {dir === "rtl" ? <ChevronLeft size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />}
                {t("map.layersHide")}
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setKindOn(ALL_KINDS);
                setPriorityOn(ALL_PRIORITIES);
                setShowResolved(false);
                setLayers(layersSelected ? NO_LAYERS : SELECT_LAYERS);
              }}
              className="pressable m-2 w-[calc(100%-1rem)] rounded-lg border border-line bg-surface-2 px-2 py-1.5 text-xs font-semibold text-ink"
            >
              {t(layersSelected ? "map.clearLayers" : "map.selectLayers")}
            </button>
          </div>
          <div className="layer-scroll flex min-h-0 flex-1 flex-col gap-2 overflow-y-scroll overscroll-contain pb-1">
          <div role="group" aria-label={t("map.layers")} className="divide-y divide-line">
            {LAYER_ROWS.map(({ key, label, tone, icon }) => (
              <div key={key}>
                <div className={key === "reports" ? "relative z-10 bg-surface" : undefined}>
                  <LayerSwitch on={layers[key]} label={t(label)} tone={tone} icon={icon} onClick={() => setLayers((l) => ({ ...l, [key]: !l[key] }))} />
                </div>
                {key === "reports" ? (
                  <div className="layer-fold" data-open={layers.reports ? "true" : "false"}>
                    <div className="layer-fold-clip">
                      <div className="layer-fold-panel divide-y divide-line border-t border-line bg-surface-2/70" role="group" aria-label={t("reports.priority")} aria-hidden={layers.reports ? undefined : true}>
                        {PRIORITIES.map((priority) => (
                          <div key={priority} className="flex items-center gap-2 px-3 py-1.5">
                            <Checkbox
                              id={`priority-${priority}`}
                              checked={priorityOn[priority]}
                              disabled={!layers.reports}
                              onCheckedChange={() => setPriorityOn((current) => ({ ...current, [priority]: !current[priority] }))}
                            />
                            <span dir="ltr" aria-hidden className={`pin-swatch pin-${priority} ${priorityShapeClass(priority)}`} />
                            <Label htmlFor={`priority-${priority}`} className="text-xs font-medium">{t(priorityKey(priority))}</Label>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : null}
                {key === "radar" && layers.radar ? (
                  <div className="border-t border-line bg-surface-2/70 px-3 py-2">
                    <p className={`text-[11px] font-semibold leading-snug ${rain.isError ? "text-tile-crimson" : "text-ink-2"}`} role="status">{radarSummary}</p>
                    {rainFrame ? (
                      <>
                        <div className="mt-1.5 flex items-center gap-2">
                          <button
                            type="button"
                            aria-pressed={rainPlaying}
                            aria-label={rainPlaying ? t("map.radarPause") : t("map.radarPlay")}
                            disabled={rainFrames.length < 2}
                            onClick={() => setRainPlaying((playing) => !playing)}
                            className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#0369a1] text-white disabled:opacity-40"
                          >
                            {rainPlaying ? <Pause size={13} aria-hidden /> : <Play size={13} aria-hidden />}
                          </button>
                          <span dir="ltr" className="text-xs font-bold tabular-nums text-ink">{rainClock(rainFrame.time)}</span>
                          <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${rainFrame.kind === "forecast" ? "bg-[#0369a1] text-white" : "bg-surface text-ink-2"}`}>{rainFrame.kind === "forecast" ? t("map.radarNowcast") : t("map.radarObserved")}</span>
                        </div>
                        <input
                          type="range"
                          className="mt-1.5 h-2 w-full accent-[#0369a1]"
                          min={0}
                          max={Math.max(0, rainFrames.length - 1)}
                          value={Math.min(rainIndex, Math.max(0, rainFrames.length - 1))}
                          aria-label={t("map.radar")}
                          aria-valuetext={`${rainClock(rainFrame.time)} ${rainFrame.kind === "forecast" ? t("map.radarNowcast") : t("map.radarObserved")}`}
                          onChange={(event) => {
                            setRainPlaying(false);
                            setRainIndex(Number(event.target.value));
                          }}
                        />
                      </>
                    ) : null}
                  </div>
                ) : null}
                {key === "wadis" && layers.wadis ? (
                  <p className={`border-t border-line bg-surface-2/70 px-3 py-1.5 text-[11px] font-semibold leading-snug ${wadiStatus.state === "error" ? "text-tile-crimson" : "text-ink-2"}`} role="status">
                    {wadiStatus.state === "zoom" ? t("map.wadisZoom") : wadiStatus.state === "error" ? t("map.wadisError") : wadiStatus.state === "ready" ? (wadiStatus.count > 0 ? t("map.wadisCount", { n: wadiStatus.count }) : t("map.wadisEmpty")) : t("map.wadisLoading")}
                  </p>
                ) : null}
                {key === "fuel" && layers.fuel ? (
                  <p className={`border-t border-line bg-surface-2/70 px-3 py-1.5 text-[11px] font-semibold leading-snug ${fuelStatus.state === "error" ? "text-tile-crimson" : "text-ink-2"}`} role="status">
                    {fuelStatus.state === "zoom" ? t("map.fuelZoom") : fuelStatus.state === "error" ? t("map.fuelError") : fuelStatus.state === "ready" ? (fuelStatus.count > 0 ? t("map.fuelCount", { n: fuelStatus.count }) : t("map.fuelEmpty")) : t("map.fuelLoading")}
                  </p>
                ) : null}
                {key === "facilities" && layers.facilities ? (
                  <div className="divide-y divide-line border-t border-line bg-surface-2/70" role="group" aria-label={t("map.facilities")}>
                    {KIND_FILTERS.map((kind) => (
                      <div key={kind} className="flex items-center gap-2 px-3 py-1.5">
                        <Checkbox
                          id={`facility-${kind}`}
                          checked={kindOn[kind]}
                          onCheckedChange={() => setKindOn((k) => ({ ...k, [kind]: !k[kind] }))}
                        />
                        <span dir="ltr" aria-hidden className={`grid h-5 w-5 shrink-0 place-items-center rounded-[5px] border-2 text-[10px] font-bold leading-none text-white shadow-sm ${KIND_MARK[kind].className}`}>
                          {KIND_MARK[kind].letter}
                        </span>
                        <Label htmlFor={`facility-${kind}`} className="text-xs font-medium">{t(KIND_LABEL[kind])}</Label>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        <div className="shrink-0 space-y-2">
        <div className="rounded-xl border border-line bg-surface shadow-lg" role="group" aria-label={t("map.showResolved")}>
          <LayerSwitch on={showResolved} label={t("map.showResolved")} tone="bg-ink-2" icon={CheckCircle2} onClick={() => setShowResolved((v) => !v)} />
          <label className="block border-t border-line px-3 py-2 text-xs font-semibold">
            <span className="mb-1 block">{t("map.resolvedRange")}</span>
            <Select value={resolvedWindow} disabled={!showResolved} onValueChange={(value) => setResolvedWindow(value as ResolvedWindow)}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {RESOLVED_WINDOWS.map((w) => (
                  <SelectItem key={w} value={w}>{t(w === "24h" ? "map.resolved24h" : w === "7d" ? "map.resolved7d" : "map.resolvedAll")}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          {showResolved && <p className="px-1 text-xs text-ink-2">{t("map.resolvedHelp")}</p>}
          {showResolved && resolvedReports.isError && <p role="alert" className="px-1 text-xs text-tile-crimson">{t("map.resolvedError")}</p>}
          {showResolved && resolvedReports.isSuccess && (
            <p role="status" className="px-1 text-xs text-ink-2">
              {resolvedVisible.length > 0 ? t("map.resolvedCount", { n: resolvedVisible.filter(hasLocation).length }) : t("map.resolvedNone")}
            </p>
          )}
        </div>
        {visible.filter(hasLocation).length === 0 && <p role="status" className="rounded-lg bg-surface p-2 text-xs shadow">{t("map.empty")}</p>}
        </div>
          </div>
        </div>
        ) : (
          <button
            type="button"
            aria-expanded={false}
            aria-controls="map-layer-panel"
            onClick={() => setLayersOpen(true)}
            className="layer-side-tab layers-side-panel-tab"
          >
            <LayersIcon size={15} aria-hidden />
            <span className="layers-side-panel-tab-label">{t("map.layersShow")}</span>
            {dir === "rtl" ? <ChevronRight size={15} aria-hidden /> : <ChevronLeft size={15} aria-hidden />}
          </button>
        )}
      </aside>
    </div>
      {dayBounds.min || dayFrom || dayTo ? (
        <TimelineBar
          hours={hours}
          at={at}
          playing={timePlaying}
          speed={timeSpeed}
          shown={timed.filter(hasLocation).length}
          total={mapped.filter(hasLocation).length}
          locale={lang === "ar" ? "ar-OM-u-nu-latn" : "en-GB"}
          dir={dir}
          dayFrom={dayFrom}
          dayTo={dayTo}
          dayMin={dayBounds.min}
          dayMax={dayBounds.max}
          onDayFrom={(ymd) => {
            setTimePlaying(false);
            setTimeFollow(true);
            setDayFrom(ymd);
            if (dayTo && ymd && ymd > dayTo) setDayTo(ymd);
          }}
          onDayTo={(ymd) => {
            setTimePlaying(false);
            setTimeFollow(true);
            setDayTo(ymd);
            if (dayFrom && ymd && ymd < dayFrom) setDayFrom(ymd);
          }}
          onClearDays={() => {
            setTimePlaying(false);
            setTimeFollow(true);
            setDayFrom("");
            setDayTo("");
          }}
          onPlay={() => {
            if (timePlaying) {
              setTimePlaying(false);
              return;
            }
            if (hours.length < 2) return;
            if (at >= hours.length - 1) {
              setTimeFollow(false);
              setTimeIndex(0);
            }
            setTimePlaying(true);
          }}
          onSpeed={setTimeSpeed}
          onStep={(delta) => {
            const next = Math.min(hours.length - 1, Math.max(0, at + delta));
            setTimePlaying(false);
            setTimeFollow(next >= hours.length - 1);
            setTimeIndex(next);
          }}
          onScrub={(next) => {
            setTimePlaying(false);
            setTimeFollow(next >= hours.length - 1);
            setTimeIndex(next);
          }}
          onLatest={() => {
            setTimePlaying(false);
            setTimeFollow(true);
            setTimeIndex(hours.length - 1);
          }}
        />
      ) : null}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 rounded-xl border border-line bg-surface px-3 py-2 text-xs" role="status" aria-label={t("map.facts")}>
          <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <MapStat n={visibleFacilities.length} label={t("map.statFacilities")} mark={<StatGlyph icon={Building2} className="bg-tile-green" />} />
            {KIND_FILTERS.map((kind) => (
              <MapStat key={kind} n={facilityCounts[kind]} label={t(KIND_NAME[kind])} mark={<FacilityMark kind={kind} />} />
            ))}
          </span>
          <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <MapStat n={mapFacts.reports} label={t("map.statReports")} mark={<StatGlyph icon={MapPin} className="bg-tile-navy" />} />
            <MapStat n={mapFacts.clusters} label={t("map.statClusters")} mark={<StatGlyph icon={Users} className="bg-tile-purple" />} />
            <MapStat n={mapFacts.delayed} label={t("map.statDelayed")} mark={<StatGlyph icon={Timer} className="bg-tile-crimson" />} />
          </span>
      </div>
    </div>
  );
}
