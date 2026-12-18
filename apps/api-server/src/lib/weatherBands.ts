/**
 * Rain-window constants and the hourly-rate conversion.
 * Defined here, and re-exported from config.ts, so the dashboard can format a
 * stored reading without importing config.ts (that module reads process.env).
 *
 * Open-Meteo `current.precipitation` is the preceding 15-minute sum. The
 * current interval is 900 seconds. Do not read `interval` from the API.
 * rainRate = rainMm * (SECONDS_PER_HOUR / RAIN_WINDOW_SECONDS).
 */
export const RAIN_WINDOW_SECONDS = 900;
export const SECONDS_PER_HOUR = 3600;

const THOUSANDTHS = 1000;

function thousandths(value: number): number {
  return Math.round(value * THOUSANDTHS);
}

/** Hourly rate in thousandths of mm/h. 1.9 mm over 900 s is 7600 (7.6 mm/h). */
export function rainRateThousandthsPerHour(rainMm: number): number {
  return Math.round((thousandths(rainMm) * SECONDS_PER_HOUR) / RAIN_WINDOW_SECONDS);
}

/** Whole number when the tenths are 0, otherwise one decimal. 7600 → "7.6", 50000 → "50". */
export function formatThousandths(milli: number): string {
  const sign = milli < 0 ? "-" : "";
  const tenths = Math.round(Math.abs(milli) / 100);
  const whole = Math.floor(tenths / 10);
  const frac = tenths % 10;
  return frac === 0 ? `${sign}${whole}` : `${sign}${whole}.${frac}`;
}

export function rainWindowMinutes(): string {
  const minutes = RAIN_WINDOW_SECONDS / 60;
  return Number.isInteger(minutes) ? String(minutes) : String(minutes);
}

export function formatWind(windKmh: number): string {
  return formatThousandths(thousandths(windKmh));
}
