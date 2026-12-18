import type { LocalReport } from "./types";

/** Exclusive list filters for My reports. */
export const REPORT_FILTERS = ["waiting", "sent", "received", "resolved"] as const;
export type ReportFilter = (typeof REPORT_FILTERS)[number];

/** Which bucket a report belongs to for the filter bar. */
export function reportFilterBucket(report: LocalReport): ReportFilter {
  if (report.serverStatus === "resolved") return "resolved";
  if (report.serverStatus === "acknowledged" || report.serverStatus === "dispatched") return "received";
  if (report.delivery === "sent") return "sent";
  return "waiting";
}

export function reportMatchesFilter(report: LocalReport, filter: ReportFilter | null): boolean {
  if (filter == null) return true;
  return reportFilterBucket(report) === filter;
}

/**
 * Free-text match on report id, hazard key, optional note, and any extra
 * labels (translated hazard name, status chip, …). Empty query matches all.
 */
export function reportMatchesQuery(report: LocalReport, query: string, extraTerms: string[] = []): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const haystack = [report.id, report.hazardType, report.description ?? "", ...extraTerms]
    .join("\n")
    .toLowerCase();
  return q.split(/\s+/).every((token) => haystack.includes(token));
}
