import type { ResolvedWindow } from "@sahm/api-zod";

const RANK: Record<ResolvedWindow, number> = { "24h": 0, "7d": 1, all: 2 };
const DAY = 24 * 60 * 60 * 1000;

/** Hash route that opens the live map on one report. Refresh and Back keep it. */
export function mapFocusPath(id: string): string {
  return `/map/${encodeURIComponent(id)}`;
}

/** Opens the live map zoomed to a wilayat outline (no report selection). */
export function mapWilayatPath(wilayatEn: string): string {
  return `/map/wilayat/${encodeURIComponent(wilayatEn)}`;
}

/** Partial match on the device id, the server id, or the note. */
export function reportMatchesQuery(
  report: { id: string; localId: string; description: string | null },
  query: string,
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return false;
  return (
    report.localId.toLowerCase().includes(needle) ||
    report.id.toLowerCase().includes(needle) ||
    (report.description ?? "").toLowerCase().includes(needle)
  );
}

/**
 * The shortest resolved-period window that still includes this report,
 * never narrower than the window the responder already chose.
 * A missing timestamp widens to "all" so the pin is not left hidden.
 */
export function windowThatShows(current: ResolvedWindow, resolvedAt: string | null, now = Date.now()): ResolvedWindow {
  let needed: ResolvedWindow = "all";
  if (resolvedAt) {
    const age = now - new Date(resolvedAt).getTime();
    if (Number.isFinite(age) && age >= 0 && age <= DAY) needed = "24h";
    else if (Number.isFinite(age) && age >= 0 && age <= 7 * DAY) needed = "7d";
  }
  return RANK[needed] > RANK[current] ? needed : current;
}
