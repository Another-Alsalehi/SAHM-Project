/** One hour, the step of the report timeline. */
export const HOUR_MS = 60 * 60 * 1000;

/** Keep the slider on the recent incident if timestamps span longer than this. */
const MAX_HOURS = 72;

/** Start of the hour that contains `ms`, in epoch milliseconds. */
export function hourFloor(ms: number): number {
  return Math.floor(ms / HOUR_MS) * HOUR_MS;
}

/** Local calendar day `YYYY-MM-DD` for an epoch millisecond. */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Local midnight for a `YYYY-MM-DD` day key. */
export function dayStart(ymd: string): number {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y!, m! - 1, d!).getTime();
}

/** Local end of day (23:59:59.999) for a `YYYY-MM-DD` day key. */
export function dayEnd(ymd: string): number {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y!, m! - 1, d!, 23, 59, 59, 999).getTime();
}

/**
 * Keep stamps that fall inside an optional inclusive local day range.
 * Empty `fromYmd` / `toYmd` means no bound on that side.
 */
export function stampsInDayRange(
  stamps: Array<number | null | undefined>,
  fromYmd?: string | null,
  toYmd?: string | null,
): number[] {
  const finite = stamps.filter((stamp): stamp is number => typeof stamp === "number" && Number.isFinite(stamp));
  if (!fromYmd && !toYmd) return finite;
  const from = fromYmd ? dayStart(fromYmd) : -Infinity;
  const to = toYmd ? dayEnd(toYmd) : Infinity;
  return finite.filter((stamp) => stamp >= from && stamp <= to);
}

/**
 * One entry per hour from the earliest stamp to the latest, inclusive.
 * A span longer than three days keeps the latest 72 hours.
 */
export function timelineHours(stamps: Array<number | null | undefined>): number[] {
  const finite = stamps.filter((stamp): stamp is number => typeof stamp === "number" && Number.isFinite(stamp));
  if (finite.length === 0) return [];
  const end = hourFloor(Math.max(...finite));
  let start = hourFloor(Math.min(...finite));
  const cap = end - (MAX_HOURS - 1) * HOUR_MS;
  if (start < cap) start = cap;
  const hours: number[] = [];
  for (let hour = start; hour <= end; hour += HOUR_MS) hours.push(hour);
  return hours;
}

/**
 * Reports that existed by the end of `hourStart`.
 * A row with no usable timestamp stays visible so the slider cannot hide it.
 */
export function visibleAtHour<T extends { createdAt: string }>(rows: T[], hourStart: number): T[] {
  const end = hourStart + HOUR_MS;
  return rows.filter((row) => {
    const stamp = Date.parse(row.createdAt);
    return !Number.isFinite(stamp) || stamp < end;
  });
}
