/** Local calendar day key YYYY-MM-DD from an ISO timestamp. */
export function localDayKey(iso: string | number | Date): string {
  const d = iso instanceof Date ? iso : new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Count reports per local day from receivedAt (falls back to createdAt). */
export function countReportsByDay(
  rows: ReadonlyArray<{ receivedAt?: string | null; createdAt?: string | null }>,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const stamp = row.receivedAt || row.createdAt;
    if (!stamp) continue;
    const key = localDayKey(stamp);
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function monthLabel(year: number, monthIndex: number, locale: string): string {
  return new Date(year, monthIndex, 1).toLocaleDateString(locale, { month: "long", year: "numeric" });
}

export function formatDayLabel(dayKey: string, locale: string): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  if (!y || !m || !d) return dayKey;
  return new Date(y, m - 1, d).toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}
