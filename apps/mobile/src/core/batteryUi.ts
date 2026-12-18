/**
 * Battery UI thresholds for the home status card.
 * Must stay aligned with server `BATTERY_LOW` / `BATTERY_MID` in apps/api-server/src/config.ts
 * (scoring bands; dashboard already treats ≤15 as critical red).
 */
export const BATTERY_CRITICAL_PCT = 15;
export const BATTERY_WARN_PCT = 30;

export type BatteryTone = "critical" | "warn" | "ok" | "unknown";

export function batteryTone(level: number | null): BatteryTone {
  if (level === null || !Number.isFinite(level)) return "unknown";
  if (level <= BATTERY_CRITICAL_PCT) return "critical";
  if (level <= BATTERY_WARN_PCT) return "warn";
  return "ok";
}
