/**
 * Typed client + React Query hooks for the responder dashboard.
 * Hand-written (the previous generated client had no auth support and no base-URL support).
 */
import { useMutation, useQuery, useQueryClient, type UseQueryOptions } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import type {
  ApiError,
  AuditEvent,
  DashboardSummary,
  DisasterCompareResult,
  MapNote,
  MapNoteBody,
  RoadRoute,
  RainMaps,
  FuelStations,
  WadiLines,
  Facility,
  LoginBody,
  LoginResponse,
  OverridePriorityBody,
  Report,
  ReportDetail,
  ReportViewers,
  ResolvedReport,
  ResolvedWindow,
  SetStatusBody,
  StatusActionResult,
  WeatherOutlook,
} from "@sahm/api-zod";

export type { ActiveViewer, AuditEvent, DashboardSummary, DisasterCompareResult, Facility, FuelStations, LoginResponse, MapNote, MapNoteBody, RainMaps, Report, ReportDetail, ReportViewers, ResolvedReport, ResolvedWindow, RoadRoute, StatusActionResult, WadiLines, WeatherOutlook } from "@sahm/api-zod";

export class ApiRequestError extends Error {
  constructor(message: string, public status: number, public data: unknown = null) {
    super(message);
  }
}

interface ClientConfig {
  baseUrl: string;
  getToken: () => string | null;
  onUnauthorized: () => void;
}
let config: ClientConfig = { baseUrl: "", getToken: () => null, onUnauthorized: () => {} };
export function configureClient(next: Partial<ClientConfig>) {
  config = { ...config, ...next };
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = config.getToken();
  let response: Response;
  try {
    response = await fetch(`${config.baseUrl}/api${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiRequestError("network", 0);
  }
  if (response.status === 401 && token) config.onUnauthorized();
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) throw new ApiRequestError((data as ApiError | null)?.error ?? `HTTP ${response.status}`, response.status, data);
  return data as T;
}

export const login = (body: LoginBody) => request<LoginResponse>("POST", "/auth/login", body);

export const queryKeys = {
  reports: ["reports"] as const,
  summary: ["summary"] as const,
  audit: ["audit"] as const,
  disasters: ["disasters"] as const,
  facilities: ["facilities"] as const,
  mapNotes: ["map-notes"] as const,
  detail: (id: string) => ["report", id] as const,
};

/** Default live dashboard poll. Field Focus switches this to FIELD_FOCUS_POLL_MS. */
export const LIVE_POLL_MS = 15_000;
/** Slower poll while Field Focus is on (less radio / battery under load). */
export const FIELD_FOCUS_POLL_MS = 60_000;

let livePollMs = LIVE_POLL_MS;
let livePollPaused = false;
const pollListeners = new Set<() => void>();

function notifyPollListeners() {
  pollListeners.forEach((listen) => listen());
}

export function setLivePollMs(ms: number) {
  if (livePollMs === ms) return;
  livePollMs = ms;
  notifyPollListeners();
}
export function getLivePollMs() {
  return livePollMs;
}

/** Pause live refetch intervals without changing the Field Focus / normal poll speed. */
export function setLivePollPaused(paused: boolean) {
  if (livePollPaused === paused) return;
  livePollPaused = paused;
  notifyPollListeners();
}
export function getLivePollPaused() {
  return livePollPaused;
}

function subscribePoll(onStoreChange: () => void) {
  pollListeners.add(onStoreChange);
  return () => {
    pollListeners.delete(onStoreChange);
  };
}

/** Subscribe React Query hooks to Field Focus poll changes without a React context here. */
function useLivePollMs(): number | false {
  const ms = useSyncExternalStore(subscribePoll, getLivePollMs, getLivePollMs);
  const paused = useSyncExternalStore(subscribePoll, getLivePollPaused, getLivePollPaused);
  return paused ? false : ms;
}

export function useLivePollPaused() {
  return useSyncExternalStore(subscribePoll, getLivePollPaused, getLivePollPaused);
}

type Opts<T> = Omit<UseQueryOptions<T>, "queryKey" | "queryFn">;

export const useReports = (options?: Opts<Report[]>) => {
  const pollMs = useLivePollMs();
  return useQuery({ queryKey: queryKeys.reports, queryFn: () => request<Report[]>("GET", "/reports"), refetchInterval: pollMs, ...options });
};

/** Resolved reports only (the live list never contains them). Fetched only when `enabled`. */
export const useResolvedReports = (window: ResolvedWindow, options?: Opts<ResolvedReport[]>) => {
  const pollMs = useLivePollMs();
  return useQuery({
    queryKey: [...queryKeys.reports, "resolved", window] as const,
    queryFn: () => request<ResolvedReport[]>("GET", `/reports?resolved=${window}`),
    refetchInterval: pollMs,
    ...options,
  });
};

export const useSummary = (options?: Opts<DashboardSummary>) => {
  const pollMs = useLivePollMs();
  return useQuery({ queryKey: queryKeys.summary, queryFn: () => request<DashboardSummary>("GET", "/dashboard/summary"), refetchInterval: pollMs, ...options });
};

/** Admin audit trail. Optional from/to are YYYY-MM-DD (inclusive UTC calendar days). */
export const useAuditLog = (from?: string | null, to?: string | null, options?: Opts<AuditEvent[]>) => {
  const pollMs = useLivePollMs();
  const params = new URLSearchParams();
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  const qs = params.toString();
  return useQuery({
    queryKey: [...queryKeys.audit, from ?? null, to ?? null],
    queryFn: () => request<AuditEvent[]>("GET", qs ? `/audit-log?${qs}` : "/audit-log"),
    refetchInterval: pollMs === false ? false : pollMs * 2,
    ...options,
  });
};

/** Historical disaster window compare (2–4 ranges). Days are YYYY-MM-DD (inclusive UTC). Fetched only when enabled. */
export function useDisasterCompare(
  ranges: Array<{ from: string; to: string }> | null,
  options?: Opts<DisasterCompareResult>,
) {
  const params =
    ranges && ranges.length >= 2 && ranges.length <= 4
      ? new URLSearchParams({ ranges: JSON.stringify(ranges) }).toString()
      : null;
  return useQuery({
    queryKey: [...queryKeys.disasters, "compare", params],
    queryFn: () => request<DisasterCompareResult>("GET", `/disasters/compare?${params}`),
    enabled: Boolean(params),
    staleTime: 60_000,
    ...options,
  });
}

export const useMapNotes = (options?: Opts<MapNote[]>) => {
  const pollMs = useLivePollMs();
  return useQuery({ queryKey: queryKeys.mapNotes, queryFn: () => request<MapNote[]>("GET", "/map-notes"), refetchInterval: pollMs, ...options });
};

/** Driving route along the road network between two points. Coordinates are [latitude, longitude]. */
export function useRoadRoute(a: [number, number] | null, b: [number, number] | null) {
  const key = a && b ? [a[0].toFixed(5), a[1].toFixed(5), b[0].toFixed(5), b[1].toFixed(5)] : null;
  return useQuery({
    queryKey: ["road-route", ...(key ?? [])],
    queryFn: () => request<RoadRoute>("GET", `/road-route?fromLat=${key![0]}&fromLng=${key![1]}&toLat=${key![2]}&toLng=${key![3]}`),
    enabled: !!key,
    staleTime: Infinity,
    retry: false,
  });
}

/** Wadis and flood channels from OpenStreetMap for one map rectangle. */
export function useWadis(query: string | null) {
  return useQuery({
    queryKey: ["wadis", query],
    queryFn: () => request<WadiLines>("GET", `/wadis?${query}`),
    enabled: Boolean(query),
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
}

/** Fuel stations from OpenStreetMap for one map rectangle. Information only. */
export function useFuelStations(query: string | null) {
  return useQuery({
    queryKey: ["fuel-stations", query],
    queryFn: () => request<FuelStations>("GET", `/fuel-stations?${query}`),
    enabled: Boolean(query),
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
}

/** Information-only Open-Meteo outlook for a wilayat centre. Does not affect scores. */
export function useWeatherOutlook(lat: number | null, lng: number | null) {
  const ready = lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng);
  return useQuery({
    queryKey: ["weather-outlook", ready ? lat!.toFixed(2) : null, ready ? lng!.toFixed(2) : null],
    queryFn: () => request<WeatherOutlook>("GET", `/weather/outlook?lat=${lat!.toFixed(2)}&lng=${lng!.toFixed(2)}`),
    enabled: ready,
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
}

/** RainViewer radar and infrared frames. The layer stays off until this is enabled. */
export function useRainMaps(enabled: boolean) {
  const pollMs = useLivePollMs();
  return useQuery({
    queryKey: ["rain-maps"],
    queryFn: () => request<RainMaps>("GET", "/rain-maps"),
    enabled,
    staleTime: 2 * 60 * 1000,
    // Field Focus slows radar catalog refresh to cut tile metadata traffic.
    refetchInterval:
      enabled && pollMs !== false ? (pollMs >= FIELD_FOCUS_POLL_MS ? 15 * 60 * 1000 : 5 * 60 * 1000) : false,
    retry: false,
  });
}

export function useCreateMapNote() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: MapNoteBody) => request<MapNote>("POST", "/map-notes", body),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.mapNotes });
      void client.invalidateQueries({ queryKey: queryKeys.audit });
    },
  });
}

export const useFacilities = () =>
  useQuery({ queryKey: queryKeys.facilities, queryFn: () => request<Facility[]>("GET", "/facilities"), staleTime: Infinity });

export const useReportDetail = (id: string | null) => {
  const pollMs = useLivePollMs();
  return useQuery({
    queryKey: queryKeys.detail(id ?? ""),
    queryFn: () => request<ReportDetail>("GET", `/reports/${id}`),
    enabled: !!id,
    refetchInterval: pollMs,
  });
};

export const viewersKey = (id: string) => ["report-viewers", id] as const;

/** Who is currently marked as reviewing this report. */
export function useReportViewers(id: string | null) {
  const pollMs = useLivePollMs();
  return useQuery({
    queryKey: viewersKey(id ?? ""),
    queryFn: () => request<ReportViewers>("GET", `/reports/${id}/viewers`),
    enabled: !!id,
    refetchInterval: pollMs === false ? false : Math.min(pollMs, 15_000),
  });
}

/** Soft lock: claim/refresh or release "I am reviewing this report". */
export function useReviewLock(id: string | null) {
  const client = useQueryClient();
  const claim = useMutation({
    mutationFn: () => request<ReportViewers>("PUT", `/reports/${id}/viewers/me`),
    onSuccess: (data) => {
      if (id) client.setQueryData(viewersKey(id), data);
    },
  });
  const release = useMutation({
    mutationFn: () => request<ReportViewers>("DELETE", `/reports/${id}/viewers/me`),
    onSuccess: (data) => {
      if (id) client.setQueryData(viewersKey(id), data);
    },
  });
  return { claim, release };
}

function useInvalidateAll() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: queryKeys.reports });
    void client.invalidateQueries({ queryKey: queryKeys.summary });
    void client.invalidateQueries({ queryKey: queryKeys.audit });
    void client.invalidateQueries({ queryKey: ["report"] });
  };
}

export function useOverridePriority() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & OverridePriorityBody) => request<Report>("PATCH", `/reports/${id}/priority`, body),
    onSuccess: invalidate,
  });
}

export function useSetStatus() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & SetStatusBody) => request<Report>("PATCH", `/reports/${id}/status`, body),
    onSuccess: invalidate,
  });
}

/** Resolve or reopen every matching report of a cluster in one all-or-nothing call. */
export function useClusterAction(mode: "resolve" | "reopen") {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: ({ clusterId, ...body }: { clusterId: string; reason: string; expectedCount?: number }) =>
      request<StatusActionResult>("POST", `/clusters/${encodeURIComponent(clusterId)}/${mode}`, body),
    onSuccess: invalidate,
  });
}

export function useReopenReport() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      request<StatusActionResult>("POST", `/reports/${encodeURIComponent(id)}/reopen`, { reason }),
    onSuccess: invalidate,
  });
}
