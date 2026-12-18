import * as Location from "expo-location";
import { useCallback, useEffect, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";
import { useFocusEffect } from "expo-router";
import { batteryTone } from "../core/batteryUi";
import { locationPermission, locationServicesEnabled, readBattery } from "../services/device";

export type HomeLocationReading = {
  source: "gps" | "none";
  accuracyM: number | null;
  timestampMs: number | null;
};

const WATCH_INTERVAL_MS = 15_000;
const WATCH_DISTANCE_M = 25;

/**
 * Light GPS accuracy for the home status row only.
 * Before: home did not watch location (one-shot High fix only when sending / on confirm).
 * After: Balanced watch while the home tab is focused and the app is active; stopped on blur / background.
 * Does not feed send, queue, or sync.
 */
export function useHomeLocationAccuracy(): HomeLocationReading {
  const [reading, setReading] = useState<HomeLocationReading>({
    source: "none",
    accuracyM: null,
    timestampMs: null,
  });

  const stopRef = useCallback((sub: Location.LocationSubscription | null) => {
    try {
      sub?.remove();
    } catch {
      /* ignore */
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      let sub: Location.LocationSubscription | null = null;
      let cancelled = false;
      let appState: AppStateStatus = (AppState.currentState ?? "active") as AppStateStatus;

      const clear = () => {
        stopRef(sub);
        sub = null;
      };

      const start = async () => {
        clear();
        if (cancelled || appState !== "active") return;
        // Existing critical-battery UI band: skip the watch to avoid extra radio use.
        const battery = await readBattery();
        if (batteryTone(battery) === "critical") {
          if (!cancelled) setReading({ source: "none", accuracyM: null, timestampMs: null });
          return;
        }
        const permission = await locationPermission();
        if (permission !== "granted") {
          if (!cancelled) setReading({ source: "none", accuracyM: null, timestampMs: null });
          return;
        }
        const services = await locationServicesEnabled();
        if (!services) {
          if (!cancelled) setReading({ source: "none", accuracyM: null, timestampMs: null });
          return;
        }
        try {
          sub = await Location.watchPositionAsync(
            {
              accuracy: Location.Accuracy.Balanced,
              timeInterval: WATCH_INTERVAL_MS,
              distanceInterval: WATCH_DISTANCE_M,
              mayShowUserSettingsDialog: false,
            },
            (pos) => {
              if (cancelled) return;
              setReading({
                source: "gps",
                accuracyM: pos.coords.accuracy ?? null,
                timestampMs: pos.timestamp,
              });
            },
            () => {
              if (!cancelled) setReading({ source: "none", accuracyM: null, timestampMs: null });
            },
          );
        } catch {
          if (!cancelled) setReading({ source: "none", accuracyM: null, timestampMs: null });
        }
      };

      void start();

      const onApp = (next: AppStateStatus) => {
        appState = next;
        if (next !== "active") {
          clear();
        } else {
          void start();
        }
      };
      const appSub = AppState.addEventListener("change", onApp);

      return () => {
        cancelled = true;
        clear();
        appSub.remove();
        setReading({ source: "none", accuracyM: null, timestampMs: null });
      };
    }, [stopRef]),
  );

  // Re-check when the component stays mounted but battery tick may have changed — hook is focus-scoped.
  useEffect(() => () => stopRef(null), [stopRef]);

  return reading;
}
