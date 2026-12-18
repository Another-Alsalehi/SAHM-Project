import type { LocalReport, ServerStatus } from "./types";

export interface Ack {
  status: ServerStatus;
  receivedAt: string;
  duplicate: boolean;
}

export type SendResult =
  | { kind: "ok"; ack: Ack }
  /** The server understood the request and refuses it: retrying the same payload cannot help. */
  | { kind: "rejected"; message: string }
  /** Network problem, timeout, overload, or a server/config problem: keep the report and try again. */
  | { kind: "retry"; message: string; retryAfterMs?: number };

export interface Sender {
  send(report: LocalReport, ctx: { queued: boolean }): Promise<SendResult>;
}

/** Only 400/413/422 mean "this payload is bad". Everything else keeps the report queued. */
export function classifyResponse(status: number, body: unknown, retryAfterHeader?: string | null): SendResult {
  if (status === 200 || status === 201) {
    const b = body as Partial<Ack> | null;
    if (b && typeof b.receivedAt === "string" && typeof b.status === "string") {
      return { kind: "ok", ack: { status: b.status as ServerStatus, receivedAt: b.receivedAt, duplicate: !!b.duplicate } };
    }
    return { kind: "retry", message: "Unexpected server reply" };
  }
  if (status === 400 || status === 413 || status === 422) {
    const message = (body as { error?: string } | null)?.error ?? `Rejected (${status})`;
    return { kind: "rejected", message };
  }
  const seconds = retryAfterHeader ? Number(retryAfterHeader) : NaN;
  return { kind: "retry", message: `Server replied ${status}`, retryAfterMs: Number.isFinite(seconds) ? seconds * 1000 : undefined };
}

export function toWireBody(report: LocalReport, queued: boolean) {
  return {
    localId: report.id,
    hazardType: report.hazardType,
    latitude: report.latitude,
    longitude: report.longitude,
    locationAccuracyM: report.accuracyM,
    locationSource: report.locationSource ?? "gps",
    battery: report.battery,
    description: report.description,
    createdAt: report.createdAt,
    queued,
  };
}

export function createHttpSender(baseUrl: string, options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Sender {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  return {
    async send(report, ctx) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(`${baseUrl.replace(/\/+$/, "")}/api/reports`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(toWireBody(report, ctx.queued)),
          signal: controller.signal,
        });
        let body: unknown = null;
        try {
          body = await response.json();
        } catch {
          /* non-JSON reply (captive portal, proxy error page) */
        }
        return classifyResponse(response.status, body, response.headers.get("retry-after"));
      } catch (error) {
        const aborted = (error as { name?: string })?.name === "AbortError";
        return { kind: "retry", message: aborted ? "Timed out" : "No connection" };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
