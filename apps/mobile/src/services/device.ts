import * as Battery from "expo-battery";
import * as Location from "expo-location";
import { Linking, Platform } from "react-native";
import {
  LAST_KNOWN_MAX_AGE_MS,
  isUsableLastKnown,
  type LastKnownReading,
} from "../core/location";
import { cleanBattery } from "../core/report";

/** Whole-percent battery level, or null when the phone cannot tell us. Never 0 as a stand-in. */
export async function readBattery(): Promise<number | null> {
  try {
    const level = await Battery.getBatteryLevelAsync(); // -1 when unavailable
    return cleanBattery(level < 0 ? null : level * 100);
  } catch {
    return null;
  }
}

export interface Fix {
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  /** "last_known" = quick, possibly a few minutes old; "gps" = fresh reading; "manual" = map pick. */
  source: "gps" | "last_known" | "manual";
}

export type PermissionState = "granted" | "denied" | "undetermined";

export async function locationPermission(): Promise<PermissionState> {
  try {
    const p = await Location.getForegroundPermissionsAsync();
    return p.granted ? "granted" : p.canAskAgain ? "undetermined" : "denied";
  } catch {
    return "undetermined";
  }
}

export async function requestLocationPermission(): Promise<PermissionState> {
  try {
    const p = await Location.requestForegroundPermissionsAsync();
    return p.granted ? "granted" : p.canAskAgain ? "undetermined" : "denied";
  } catch {
    return "denied";
  }
}

export async function locationServicesEnabled(): Promise<boolean> {
  try {
    return await Location.hasServicesEnabledAsync();
  } catch {
    // If the phone cannot answer, do not invent "off" — try for a fix and let timeout handle it.
    return true;
  }
}

/** Android: system dialog to turn location on. Elsewhere (or if that API is missing): open settings. */
export async function enableLocationServices(): Promise<void> {
  if (Platform.OS === "android" && typeof Location.enableNetworkProviderAsync === "function") {
    try {
      await Location.enableNetworkProviderAsync();
      return;
    } catch {
      // User declined the dialog, or Play services are unavailable.
    }
  }
  await Linking.openSettings();
}

function toReading(pos: Location.LocationObject): LastKnownReading {
  return {
    latitude: pos.coords.latitude,
    longitude: pos.coords.longitude,
    accuracyM: pos.coords.accuracy ?? null,
    timestampMs: pos.timestamp,
  };
}

/**
 * Raw last-known position, with no accuracy/age gate. Used to centre the map
 * even when the reading is not good enough to attach to a report.
 */
export async function readLastKnown(): Promise<LastKnownReading | null> {
  try {
    const last = await Location.getLastKnownPositionAsync({ maxAge: LAST_KNOWN_MAX_AGE_MS * 6 });
    return last ? toReading(last) : null;
  } catch {
    return null;
  }
}

/** Last-known only when age < 10 min and accuracy ≤ LAST_KNOWN_MAX_ACCURACY_M (100). */
export async function quickFix(): Promise<Fix | null> {
  try {
    const last = await Location.getLastKnownPositionAsync({
      maxAge: LAST_KNOWN_MAX_AGE_MS,
    });
    if (!last) return null;
    const reading = toReading(last);
    if (!isUsableLastKnown(reading, Date.now())) return null;
    return { latitude: reading.latitude, longitude: reading.longitude, accuracyM: reading.accuracyM, source: "last_known" };
  } catch {
    return null;
  }
}

/** Fresh GPS reading with a hard timeout. Any accuracy is accepted and stored as-is. */
export async function freshFix(timeoutMs = 12_000, accuracy: "high" | "balanced" = "high"): Promise<Fix | null> {
  try {
    const reading = await Promise.race([
      Location.getCurrentPositionAsync({
        accuracy: accuracy === "balanced" ? Location.Accuracy.Balanced : Location.Accuracy.High,
      }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
    return reading ? { latitude: reading.coords.latitude, longitude: reading.coords.longitude, accuracyM: reading.coords.accuracy ?? null, source: "gps" } : null;
  } catch {
    return null;
  }
}
