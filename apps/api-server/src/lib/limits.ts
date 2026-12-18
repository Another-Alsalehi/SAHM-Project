import type { Request, Response, NextFunction } from "express";
import rateLimit, { MemoryStore } from "express-rate-limit";
import { env, LOGIN_MAX_ATTEMPTS, LOGIN_WINDOW_MS } from "../config";

const json = (message: string) => ({ error: message });

/** Trim + lower-case, matching LoginBody. Null when the body has no e-mail string. */
export function normalisedLoginEmail(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const email = (body as { email?: unknown }).email;
  if (typeof email !== "string") return null;
  const normalised = email.trim().toLowerCase();
  return normalised.length > 0 ? normalised : null;
}

/** Public intake: generous (shared mobile-carrier IPs) but bounded. */
export const reportIntakeStore = new MemoryStore();

export const reportIntakeLimiter = rateLimit({
  windowMs: 60_000,
  limit: 60,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  store: reportIntakeStore,
  message: json("Too many reports from this network. Try again in a minute."),
});

/** Test-only: clear the intake bucket so a long suite does not trip the 60/min limit. */
export async function resetReportIntakeLimiter() {
  await reportIntakeStore.resetAll();
}

export const statusLookupLimiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: json("Too many requests. Try again in a minute."),
});

export const loginLimiter = rateLimit({
  windowMs: LOGIN_WINDOW_MS,
  limit: LOGIN_MAX_ATTEMPTS,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: json("Too many sign-in attempts. Try again in 15 minutes."),
});

/**
 * Second lockout, keyed on the submitted e-mail, so rotating X-Forwarded-For
 * cannot bypass the budget when TRUST_PROXY=1 (F-02). Independent of client IP.
 */
export const loginEmailStore = new MemoryStore();

export const loginEmailLimiter = rateLimit({
  windowMs: LOGIN_WINDOW_MS,
  limit: LOGIN_MAX_ATTEMPTS,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  skip: (req) => !normalisedLoginEmail(req.body),
  keyGenerator: (req) => `email:${normalisedLoginEmail(req.body) ?? "unused"}`,
  // This limiter does not read the client address; X-Forwarded-For is irrelevant.
  validate: { xForwardedForHeader: false },
  store: loginEmailStore,
  message: json("Too many sign-in attempts. Try again in 15 minutes."),
});

export async function resetLoginEmailLimiter() {
  await loginEmailStore.resetAll();
}

/**
 * Outlook card only: 30 requests per responder per minute.
 * Keyed on the signed-in account so one user cannot burn the shared Open-Meteo quota.
 * Must run after requireResponder so req.user is set.
 */
export const weatherOutlookStore = new MemoryStore();

export const weatherOutlookLimiter = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: (req) => `weather-outlook:${req.user?.id ?? "anonymous"}`,
  // Account id only — client IP / X-Forwarded-For must not affect the budget.
  validate: { xForwardedForHeader: false },
  store: weatherOutlookStore,
  message: json("Too many weather outlook requests. Try again in a minute."),
});

export async function resetWeatherOutlookLimiter() {
  await weatherOutlookStore.resetAll();
}

/** Shared builder for authenticated proxy routes: keyed on the signed-in account only. */
function responderProxyLimiter(opts: { prefix: string; limit: number; message: string; store: MemoryStore }) {
  return rateLimit({
    windowMs: 60_000,
    limit: opts.limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: (req) => `${opts.prefix}:${req.user?.id ?? "anonymous"}`,
    validate: { xForwardedForHeader: false },
    store: opts.store,
    message: json(opts.message),
  });
}

export const roadRouteStore = new MemoryStore();
/** Driving route via OSRM — 30/min per responder (tool use, not pan-driven). */
export const roadRouteLimiter = responderProxyLimiter({
  prefix: "road-route",
  limit: 30,
  store: roadRouteStore,
  message: "Too many road route requests. Try again in a minute.",
});

export const wadisStore = new MemoryStore();
/** Overpass wadis — 60/min per responder (map pans create many bbox queries). */
export const wadisLimiter = responderProxyLimiter({
  prefix: "wadis",
  limit: 60,
  store: wadisStore,
  message: "Too many channel map requests. Try again in a minute.",
});

export const fuelStationsStore = new MemoryStore();
/** Overpass fuel stations — 60/min per responder (same pan pattern as wadis). */
export const fuelStationsLimiter = responderProxyLimiter({
  prefix: "fuel-stations",
  limit: 60,
  store: fuelStationsStore,
  message: "Too many fuel station map requests. Try again in a minute.",
});

export const rainMapsStore = new MemoryStore();
/** RainViewer catalog — 20/min per responder (client refreshes every 5–15 min). */
export const rainMapsLimiter = responderProxyLimiter({
  prefix: "rain-maps",
  limit: 20,
  store: rainMapsStore,
  message: "Too many rain radar requests. Try again in a minute.",
});

export async function resetProxyLimiters() {
  await Promise.all([
    roadRouteStore.resetAll(),
    wadisStore.resetAll(),
    fuelStationsStore.resetAll(),
    rainMapsStore.resetAll(),
  ]);
}

/**
 * Public OSM tile proxy for the citizen map picker.
 * Separate from report intake (60/min). A phone map view loads ~16–25 tiles and
 * pans add more; 300/min per IP covers a few pans without turning this into an open relay.
 */
export const OSM_TILE_LIMIT = 300;
export const osmTileStore = new MemoryStore();

export const osmTileLimiter = rateLimit({
  windowMs: 60_000,
  limit: OSM_TILE_LIMIT,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  store: osmTileStore,
  message: json("Too many map tile requests. Try again in a minute."),
});

export async function resetOsmTileLimiter() {
  await osmTileStore.resetAll();
}

/** Behind a TLS-terminating proxy: refuse anything that did not arrive over HTTPS. */
export function requireHttps(req: Request, res: Response, next: NextFunction) {
  if (!env.requireHttps || req.secure || req.path === "/api/healthz") return next();
  res.status(426).json({ error: "HTTPS is required" });
}
