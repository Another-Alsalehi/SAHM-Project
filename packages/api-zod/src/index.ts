/**
 * Single source of truth for the SAHM HTTP contract.
 * Used by the API server (validation) and the responder dashboard (types).
 * The mobile app keeps a copy of the public subset in apps/mobile/src/api/types.ts.
 */
import { z } from "zod";

export const HAZARD_TYPES = ["flood", "storm", "landslide", "fire", "medical", "other"] as const;
export const PRIORITIES = ["critical", "high", "medium", "low"] as const;
export const STATUSES = ["new", "acknowledged", "dispatched", "resolved"] as const;
export const LOCATION_SOURCES = ["gps", "manual"] as const;

export const HazardType = z.enum(HAZARD_TYPES);
export const Priority = z.enum(PRIORITIES);
export const Status = z.enum(STATUSES);
export const LocationSource = z.enum(LOCATION_SOURCES);
export type HazardType = z.infer<typeof HazardType>;
export type Priority = z.infer<typeof Priority>;
export type Status = z.infer<typeof Status>;
export type LocationSource = z.infer<typeof LocationSource>;

export const MAX_DESCRIPTION_LENGTH = 240;
/**
 * Points added for the severe weather band: rain rate above 50 mm/h, or
 * instantaneous 10 m wind at or above 75 km/h. Strong weather is a smaller
 * addition, and an unavailable reading is a precaution, not this value.
 */
export const SEVERE_WEATHER_POINTS = 15;

/** Device-generated id: UUID v4 from the phone (`Crypto.randomUUID()`, 36 chars). Also accepts other url-safe ids 16-64 chars. */
export const LocalId = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/, "invalid report id");

const stripControlChars = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");

export const CreateReportBody = z
  .object({
    localId: LocalId,
    hazardType: HazardType,
    // null = no GPS fix. NEVER a fake default coordinate.
    latitude: z.number().min(-90).max(90).nullable(),
    longitude: z.number().min(-180).max(180).nullable(),
    locationAccuracyM: z.number().min(0).max(1_000_000).nullable().optional(),
    /** Old clients omit this; default gps so existing rows and payloads keep working. */
    locationSource: LocationSource.optional().default("gps"),
    // null = the device could not read the battery. NEVER 0.
    battery: z.number().int().min(0).max(100).nullable(),
    description: z
      .string()
      .max(MAX_DESCRIPTION_LENGTH)
      .transform((s) => stripControlChars(s).trim())
      .nullish(),
    createdAt: z.coerce.date(),
    queued: z.boolean(),
  })
  .refine((v) => (v.latitude === null) === (v.longitude === null), {
    message: "latitude and longitude must both be set or both be null",
  });
export type CreateReportBody = z.infer<typeof CreateReportBody>;

export const OverridePriorityBody = z.object({
  priority: Priority,
  reason: z.string().trim().min(3).max(500),
});
export type OverridePriorityBody = z.infer<typeof OverridePriorityBody>;

/** Reason for a resolve / reopen action: required, trimmed, bounded, and safe to store in Postgres text. */
const ActionReason = z
  .string()
  .trim()
  .min(3)
  .max(500)
  .refine((s) => !s.includes("\u0000"), "Invalid character");

/** Resolve or reopen a whole cluster. `expectedCount` is the number the responder confirmed on screen. */
export const ClusterActionBody = z.object({
  reason: ActionReason,
  expectedCount: z.number().int().min(1).max(10_000).optional(),
});
export type ClusterActionBody = z.infer<typeof ClusterActionBody>;

export const ReopenReportBody = z.object({ reason: ActionReason });
export type ReopenReportBody = z.infer<typeof ReopenReportBody>;

/** Cluster ids are server-generated UUIDs; anything else is rejected before it reaches the database. */
export const ClusterIdParam = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);

/** `GET /reports?resolved=<window>`: how far back (by resolve time) to return resolved reports. */
export const RESOLVED_WINDOWS = ["24h", "7d", "all"] as const;
export const ResolvedWindow = z.enum(RESOLVED_WINDOWS);
export type ResolvedWindow = z.infer<typeof ResolvedWindow>;

export const SetStatusBody = z.object({
  status: Status,
  /** Optional; when present it is stored on the status_change audit row. */
  reason: ActionReason.optional(),
});
export type SetStatusBody = z.infer<typeof SetStatusBody>;

export const LoginBody = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(1).max(200),
});
export type LoginBody = z.infer<typeof LoginBody>;

export const StatusQuery = z.object({
  ids: z
    .string()
    .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(LocalId).min(1).max(50)),
});

// ---------- response shapes (plain TS types) ----------
export interface ScoreBreakdown {
  hazard: number;
  weather: number;
  battery: number;
  cluster: number;
  text: number;
  /** Injury text bonus. Missing on older stored rows — treat as 0. */
  injury?: number;
  /** Nearest-relevant-facility distance points. Missing on rows stored before this factor — treat as 0. */
  facility?: number;
  meta: {
    hazardType: string;
    weatherLabel: string;
    signals: string[];
    /** Km to the nearest relevant facility, when it could be computed. */
    facilityKm?: number;
    facilityKind?: string;
    /** Why no distance was used (safety net). Present only when facility distance was unavailable. */
    facilityReason?: string;
    /** Extra explanation line when GPS is low/unknown. Omitted otherwise. */
    locationReason?: string;
    /** Extra explanation line when clustering used GPS-accuracy tolerance. Omitted otherwise. */
    clusterReason?: string;
    injuryKeyword?: string;
  };
}

export interface Report {
  id: string;
  localId: string;
  hazardType: HazardType;
  latitude: number | null;
  longitude: number | null;
  locationAccuracyM: number | null;
  /** "gps" for a device fix; "manual" for a map pick. Default gps on old rows. */
  locationSource: LocationSource;
  battery: number | null;
  description: string | null;
  createdAt: string;
  receivedAt: string;
  /** Seconds between creation on the device and receipt by the server. */
  delaySeconds: number;
  queued: boolean;
  status: Status;
  priority: Priority;
  systemPriority: Priority;
  overridden: boolean;
  overrideReason: string | null;
  overriddenBy: string | null;
  score: number;
  breakdown: ScoreBreakdown;
  explanation: string;
  clusterId: string;
  clusterSize: number;
  weather: string;
  weatherEscalation: number;
  nearestFacility: string | null;
  facilityDistanceKm: number | null;
  arabicSignals: string[];
}

export interface ReportDetail extends Report {
  clusterMembers: Array<{
    id: string;
    localId: string;
    createdAt: string;
    priority: Priority;
    status: Status;
    distanceM: number | null;
  }>;
}

/** Result of a group or single resolve / reopen action. */
export interface StatusActionResult {
  batchId: string;
  clusterId: string;
  action: "resolve" | "reopen";
  changedCount: number;
  /** Reports in the cluster left alone because they were already in the target state. */
  skippedCount: number;
  reportIds: string[];
}

/** A resolved report plus the audit facts about its resolution. Null means the audit trail has no record. */
export interface ResolvedReport extends Report {
  resolvedAt: string | null;
  resolvedBy: string | null;
  resolveReason: string | null;
}

/** What a citizen device receives after POST /reports. Intentionally minimal. */
export interface ReportAck {
  id: string;
  localId: string;
  status: Status;
  receivedAt: string;
  duplicate: boolean;
}

export interface PublicReportStatus {
  localId: string;
  status: Status;
  receivedAt: string;
}

/** Read-only responder timing from the audit log. medianSeconds is null when sampleSize < 3. */
export interface ResponseTimeMetric {
  medianSeconds: number | null;
  sampleSize: number;
}

export interface DashboardSummary {
  total: number;
  open: number;
  critical: number;
  high: number;
  delayed: number;
  clusters: number;
  weatherEscalated: number;
  /** Median seconds from received_at to first acknowledge/dispatch (last 7 days). */
  timeToFirstAction: ResponseTimeMetric;
  /** Median seconds from received_at to latest resolve (last 7 days; cluster batches once). */
  timeToResolve: ResponseTimeMetric;
  serverTime: string;
}

const MapLatLng = z.tuple([z.number().gte(-90).lte(90), z.number().gte(-180).lte(180)]);

export const MapNoteBody = z.object({
  note: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .refine((s) => !s.includes("\u0000"), "Invalid character"),
  latitude: z.number().gte(-90).lte(90),
  longitude: z.number().gte(-180).lte(180),
  /** Optional measured polygon corners [lat, lng]. When set, this note is an area measure. */
  polygon: z.array(MapLatLng).min(3).max(64).optional(),
  /** Plan area in square metres for an area-measure note. */
  areaSqM: z.number().positive().finite().max(1e14).optional(),
}).refine((body) => (body.polygon == null) === (body.areaSqM == null), {
  message: "Area notes need both the polygon and the measured area",
});
export type MapNoteBody = z.infer<typeof MapNoteBody>;

/** A note pinned on the map. The audit log is the record; this is the shape the map reads back. */
export const RoadRouteQuery = z.object({
  fromLat: z.coerce.number().gte(-90).lte(90),
  fromLng: z.coerce.number().gte(-180).lte(180),
  toLat: z.coerce.number().gte(-90).lte(90),
  toLng: z.coerce.number().gte(-180).lte(180),
});
export type RoadRouteQuery = z.infer<typeof RoadRouteQuery>;

/** A driving route along the road network. Coordinates are [latitude, longitude]. */
export interface RoadRoute {
  distanceM: number;
  durationS: number;
  coordinates: [number, number][];
}

/** The visible map rectangle. Spans wider than this are refused so the channel query stays small. */
export const WadiQuery = z.object({
  south: z.coerce.number().gte(-90).lte(90),
  west: z.coerce.number().gte(-180).lte(180),
  north: z.coerce.number().gte(-90).lte(90),
  east: z.coerce.number().gte(-180).lte(180),
}).refine((box) => box.north > box.south && box.east > box.west && box.north - box.south <= 2.2 && box.east - box.west <= 2.2);
export type WadiQuery = z.infer<typeof WadiQuery>;

/** One mapped channel. Points are [latitude, longitude]. */
export interface WadiLine {
  id: number;
  name: string | null;
  kind: string;
  points: [number, number][];
}

export interface WadiLines {
  lines: WadiLine[];
}

/** Same rectangle limits as wadis — reused for the fuel-stations Overpass query. */
export const FuelStationQuery = WadiQuery;
export type FuelStationQuery = WadiQuery;

/** One OpenStreetMap fuel station for the live-map information layer. */
export interface FuelStation {
  id: number;
  name: string | null;
  lat: number;
  lng: number;
  /** Brand or operator tag when present. */
  brand: string | null;
}

export interface FuelStations {
  stations: FuelStation[];
}

/** One RainViewer frame. `past` is observed radar. `forecast` is a nowcast frame when the feed includes one. */
export interface RainFrame {
  time: number;
  path: string;
  kind: "past" | "forecast";
}

/** Radar timeline plus infrared cloud frames. Paths are tile ids, not full URLs. */
export interface RainMaps {
  generated: number;
  frames: RainFrame[];
  clouds: Array<{ time: number; path: string }>;
}

/** Location for the information-only weather outlook card. Coordinates are rounded to 2 decimals before use. */
export const WeatherOutlookQuery = z.object({
  lat: z.coerce.number().finite().gte(-90).lte(90),
  lng: z.coerce.number().finite().gte(-180).lte(180),
});
export type WeatherOutlookQuery = z.infer<typeof WeatherOutlookQuery>;

/** Current conditions. Null means the feed omitted or sent an invalid value — never coerced to 0. */
export interface WeatherOutlookCurrent {
  temperatureC: number | null;
  feelsLikeC: number | null;
  weatherCode: number | null;
  windKmh: number | null;
  humidityPct: number | null;
}

export interface WeatherOutlookHour {
  time: string;
  temperatureC: number | null;
  weatherCode: number | null;
  precipProbabilityPct: number | null;
}

export interface WeatherOutlookDay {
  date: string;
  weatherCode: number | null;
  tempMaxC: number | null;
  tempMinC: number | null;
  precipProbabilityPct: number | null;
}

/** Information-only forecast for Overview. Does not affect scores. */
export interface WeatherOutlook {
  lat: number;
  lng: number;
  current: WeatherOutlookCurrent;
  hours: WeatherOutlookHour[];
  days: WeatherOutlookDay[];
}

export interface MapNote {
  id: string;
  note: string;
  latitude: number;
  longitude: number;
  actor: string;
  createdAt: string;
  /** Present when the note was saved from the area-measure tool. */
  polygon?: [number, number][];
  areaSqM?: number;
}

export interface AuditEvent {
  id: string;
  action: string;
  reportId: string | null;
  actor: string;
  detail: string;
  metadata: Record<string, unknown>;
  /** Shared by all rows of one group action; null for ordinary events. */
  batchId: string | null;
  createdAt: string;
}

/** Optional inclusive calendar-day filter for GET /audit-log (YYYY-MM-DD, UTC day bounds). */
const AuditDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const AuditLogQuery = z
  .object({
    from: AuditDay.optional(),
    to: AuditDay.optional(),
  })
  .refine((value) => !(value.from && value.to) || value.from <= value.to, {
    message: "from must be on or before to",
  });
export type AuditLogQuery = z.infer<typeof AuditLogQuery>;

/** One inclusive UTC day window. */
export const DisasterDayWindow = z
  .object({
    from: AuditDay,
    to: AuditDay,
  })
  .refine((value) => value.from <= value.to, {
    message: "from must be on or before to",
  });
export type DisasterDayWindow = z.infer<typeof DisasterDayWindow>;

/**
 * 2–4 day windows for GET /disasters/compare.
 * Pass `ranges` as a JSON array string: [{"from":"YYYY-MM-DD","to":"YYYY-MM-DD"}, ...]
 */
export const DisasterCompareQuery = z.object({
  ranges: z
    .string()
    .transform((raw, ctx) => {
      try {
        return JSON.parse(raw) as unknown;
      } catch {
        ctx.addIssue({ code: "custom", message: "ranges must be JSON" });
        return z.NEVER;
      }
    })
    .pipe(z.array(DisasterDayWindow).min(2).max(4)),
});
export type DisasterCompareQuery = z.infer<typeof DisasterCompareQuery>;

export interface DisasterHotspot {
  latitude: number;
  longitude: number;
  reportCount: number;
  /** Priority-weighted load (critical 4 … low 1); separate from raw count. */
  severityLoad: number;
}

export interface DisasterHazardSlice {
  hazardType: string;
  count: number;
}

export interface DisasterWindowStats {
  from: string;
  to: string;
  totalReports: number;
  /** Median seconds from report created_at to first acknowledge/dispatch; null if fewer than 3 samples. */
  medianResponseSeconds: number | null;
  responseSampleSize: number;
  hazards: DisasterHazardSlice[];
  /** Top cells by report density (count). */
  densityHotspots: DisasterHotspot[];
  /** Top cells by severity load (not the same ranking as density). */
  severityHotspots: DisasterHotspot[];
  /** Sample points for the comparison map (capped). */
  mapPoints: Array<{ latitude: number; longitude: number; priority: string }>;
}

export interface DisasterCompareResult {
  /** Two to four windows, in the same order as the request. */
  windows: DisasterWindowStats[];
}

export interface Facility {
  name: string;
  kind: "hospital" | "police" | "civil-defence";
  latitude: number;
  longitude: number;
}

/** Soft lock: a responder who pressed "reviewing" on a report and is still heartbeating. */
export interface ActiveViewer {
  email: string;
  name: string;
  since: string;
  seenAt: string;
}

export interface ReportViewers {
  viewers: ActiveViewer[];
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: "responder" | "admin";
}
export interface LoginResponse {
  token: string;
  expiresAt: string;
  user: AuthUser;
}
export interface ApiError {
  error: string;
}
