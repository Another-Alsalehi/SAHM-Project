import {
  IBMPlexSansArabic_400Regular,
  IBMPlexSansArabic_500Medium,
  IBMPlexSansArabic_600SemiBold,
  IBMPlexSansArabic_700Bold,
  useFonts,
} from "@expo-google-fonts/ibm-plex-sans-arabic";
import { useCallback, useEffect, useState } from "react";
import { I18nManager, Platform } from "react-native";
import { parseSpeakHazardSetting } from "../core/speech";
import { applyDirection, restartApp, type Lang } from "../i18n";
import { openDatabase, type Database } from "../data/db";
import { SettingsRepo } from "../data/reportsRepo";
import {
  clearRtlBootAttempt,
  loadLang,
  loadRtlBootAttempt,
  parseLang,
  saveLang,
  saveRtlBootAttempt,
} from "./preferences";

export interface Ready {
  status: "ready";
  database: Database;
  lang: Lang;
  oneTap: boolean;
  speakHazard: boolean;
}
export type Boot = { status: "loading" } | { status: "restarting" } | { status: "error"; retry: () => void } | Ready;

let restartRequested = false; // one restart per process: never loop if a restart is not possible

/** Opens the (encrypted) database, reads settings, and makes the layout direction match the language. */
export function useBootstrap(): Boot {
  const [fontsLoaded, fontError] = useFonts({
    IBMPlexSansArabic_400Regular,
    IBMPlexSansArabic_500Medium,
    IBMPlexSansArabic_600SemiBold,
    IBMPlexSansArabic_700Bold,
  });
  const [boot, setBoot] = useState<Boot>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setBoot({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const database = await openDatabase();
        const settings = new SettingsRepo(database.db);
        // AsyncStorage is the source of truth. A leftover SQLite value is copied across once.
        const fromAsync = await loadLang();
        const fromSqlite = parseLang(await settings.get("lang"));
        const lang: Lang = fromAsync ?? fromSqlite ?? "ar"; // Arabic first
        if (!fromAsync) await saveLang(lang);
        const oneTap = (await settings.get("oneTap")) === "1";
        const speakHazard = parseSpeakHazardSetting(await settings.get("speakHazard"));
        // Layout direction can only change after a native restart. Some environments (Expo Go) reload only the
        // JavaScript, so the direction may not flip. Try once per language per boot cycle; a user tap in
        // Settings clears the flag so they can retry. Never loop if a restart is not possible.
        const wantRTL = lang === "ar";
        const attempted = await loadRtlBootAttempt();
        // Web has no native RTL restart; apply direction in place for Annotate preview.
        if (Platform.OS === "web") {
          applyDirection(lang);
        } else if (I18nManager.isRTL === wantRTL) {
          if (attempted) await clearRtlBootAttempt();
        } else if (!restartRequested && attempted !== lang) {
          await saveRtlBootAttempt(lang);
          applyDirection(lang);
          restartRequested = true;
          if (!cancelled) setBoot({ status: "restarting" });
          await restartApp();
          return;
        }
        if (!cancelled) setBoot({ status: "ready", database, lang, oneTap, speakHazard });
      } catch {
        if (!cancelled) setBoot({ status: "error", retry });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt, retry]);

  // A missing font must not block an emergency app: fall back to the system font.
  if (!fontsLoaded && !fontError) return { status: "loading" };
  return boot;
}
