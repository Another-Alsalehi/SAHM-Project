/**
 * Live-map base tile selection (display only).
 * Esri ArcGIS Online raster endpoints on server.arcgisonline.com — same host family
 * as the existing Street / Dark Gray tiles. Free use without an ArcGIS subscription
 * is not confirmed for this prototype; see docs/attribution.md.
 */

export type BaseMapChoice = "auto" | "street" | "dark" | "terrain" | "satellite";
export type BaseMapStyle = "street" | "dark" | "terrain" | "satellite";

export const BASE_MAP_STORAGE_KEY = "sahm.baseMap";
export const BASE_MAP_CHOICES: readonly BaseMapChoice[] = ["auto", "street", "dark", "terrain", "satellite"] as const;

/** Overlay credit shared across styles (OSM facilities/wadis + RainViewer when used). */
const SHARED_OVERLAY_ATTR =
  ' | &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors | Weather radar &copy; <a href="https://www.rainviewer.com/">RainViewer</a>';

export type BaseMapConfig = {
  id: BaseMapStyle;
  /** Leaflet tile URL template. */
  url: string;
  /** Leaflet attribution HTML (Esri + providers + shared overlay credits). */
  attribution: string;
  /** Highest zoom with real tiles; beyond this Leaflet scales the last tile. */
  maxNativeZoom: number;
  /** Cap for the map control so grey missing tiles never appear. */
  maxZoom: number;
};

/**
 * Per-style zoom caps from measured tile probes (2026-11-14). Esri service
 * metadata advertises LODs 0–23, but beyond these native levels the servers
 * still answer HTTP 200 with a pale NODATA placeholder JPEG (always 2521 bytes,
 * identical body) instead of map content. Probes covered Muscat (23.5880,
 * 58.3829), a desert point (20.5000, 55.2000), and Jebel Shams (23.2365,
 * 57.2640). Caps below are conservative nationwide values from those three
 * sites; maxZoom 20 overzooms by stretching the last real tile.
 */
export const BASE_MAPS: Record<BaseMapStyle, BaseMapConfig> = {
  street: {
    id: "street",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
    // Credits field / Esri KB citation for World Street Map (service copyrightText checked 2026-11-14).
    attribution:
      'Tiles &copy; <a href="https://www.esri.com/">Esri</a> &mdash; Sources: Esri, HERE, Garmin, USGS, Intermap, INCREMENT P, NRCan, Esri Japan, METI, Esri China (Hong Kong), Esri Korea, Esri (Thailand), NGCC, &copy; OpenStreetMap contributors, and the GIS User Community' +
      SHARED_OVERLAY_ATTR,
    maxNativeZoom: 17,
    maxZoom: 20,
  },
  dark: {
    id: "dark",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    attribution:
      'Tiles &copy; <a href="https://www.esri.com/">Esri</a> &mdash; Sources: Esri, HERE, Garmin, &copy; OpenStreetMap contributors, and the GIS User Community' +
      SHARED_OVERLAY_ATTR,
    maxNativeZoom: 16,
    maxZoom: 20,
  },
  terrain: {
    id: "terrain",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}",
    // World Topographic Map — service copyrightText (2026-11-14).
    attribution:
      'Tiles &copy; <a href="https://www.esri.com/">Esri</a> &mdash; Sources: Esri, HERE, Garmin, Intermap, increment P Corp., GEBCO, USGS, FAO, NPS, NRCAN, GeoBase, IGN, Kadaster NL, Ordnance Survey, Esri Japan, METI, Esri China (Hong Kong), &copy; OpenStreetMap contributors, and the GIS User Community' +
      SHARED_OVERLAY_ATTR,
    maxNativeZoom: 17,
    maxZoom: 20,
  },
  satellite: {
    id: "satellite",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    // World Imagery — service copyrightText includes imagery providers (2026-11-14).
    attribution:
      'Tiles &copy; <a href="https://www.esri.com/">Esri</a> &mdash; Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community' +
      SHARED_OVERLAY_ATTR,
    maxNativeZoom: 18,
    maxZoom: 20,
  },
};

export function isBaseMapChoice(value: unknown): value is BaseMapChoice {
  return typeof value === "string" && (BASE_MAP_CHOICES as readonly string[]).includes(value);
}

/** Read the stored preference. Returns Auto when storage is blocked or empty/invalid. */
export function readBaseMapChoice(storage: Pick<Storage, "getItem"> | null | undefined = defaultStorage()): BaseMapChoice {
  if (!storage) return "auto";
  try {
    const raw = storage.getItem(BASE_MAP_STORAGE_KEY);
    return isBaseMapChoice(raw) ? raw : "auto";
  } catch {
    return "auto";
  }
}

/** Persist the preference. No-op when storage is blocked. */
export function writeBaseMapChoice(choice: BaseMapChoice, storage: Pick<Storage, "setItem"> | null | undefined = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(BASE_MAP_STORAGE_KEY, choice);
    return true;
  } catch {
    return false;
  }
}

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * Resolve the tile style that should actually load.
 * Auto → Street in light mode, Dark in dark mode.
 * Field Focus never loads Satellite (heavier tiles); falls back to Street
 * while keeping the stored choice so it restores when Field Focus turns off.
 */
export function resolveBaseMapStyle(
  choice: BaseMapChoice,
  opts: { dark: boolean; fieldFocus: boolean },
): { style: BaseMapStyle; satelliteBlocked: boolean } {
  const preferred: BaseMapStyle =
    choice === "auto" ? (opts.dark ? "dark" : "street") : choice;
  if (opts.fieldFocus && preferred === "satellite") {
    return { style: "street", satelliteBlocked: true };
  }
  return { style: preferred, satelliteBlocked: false };
}

/** True when overlays need a light halo (imagery / busy topo). */
export function baseMapNeedsHalo(style: BaseMapStyle): boolean {
  return style === "satellite" || style === "terrain";
}
