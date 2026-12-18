import { reloadAppAsync } from "expo";
import * as Updates from "expo-updates";
import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { DevSettings, I18nManager } from "react-native";
import { rtlFlagsFor } from "../state/preferencesLogic";
import { dictionaries, type Key, type Lang } from "./dictionary";

export type { Key, Lang };
export { rtlFlagsFor };
export { EMERGENCY_NUMBER } from "../services/config";

interface I18n {
  lang: Lang;
  isRTL: boolean;
  t: (key: Key, vars?: Record<string, string | number>) => string;
  formatTime: (iso: string) => string;
  formatDateTime: (iso: string) => string;
  formatDuration: (seconds: number) => string;
  formatAgo: (iso: string) => string;
}

const Ctx = createContext<I18n | null>(null);

/** Latin digits in both languages so coordinates, times and references read the same everywhere. */
const localeFor = (lang: Lang) => (lang === "ar" ? "ar-OM-u-nu-latn" : "en-GB");

export function makeI18n(lang: Lang): I18n {
  const t: I18n["t"] = (key, vars) =>
    (dictionaries[lang][key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? `{${name}}`));
  const formatDuration = (seconds: number) => {
    const s = Math.max(0, Math.round(seconds));
    if (s < 60) return lang === "ar" ? `${s} ثانية` : `${s} s`;
    const m = Math.round(s / 60);
    if (m < 60) return lang === "ar" ? `${m} دقيقة` : `${m} min`;
    const h = Math.floor(m / 60);
    const rest = m % 60;
    const hh = lang === "ar" ? `${h} ساعة` : `${h} h`;
    return rest ? `${hh} ${lang === "ar" ? `${rest} دقيقة` : `${rest} min`}` : hh;
  };
  return {
    lang,
    isRTL: lang === "ar",
    t,
    formatDuration,
    formatTime: (iso) => new Date(iso).toLocaleTimeString(localeFor(lang), { hour: "2-digit", minute: "2-digit" }),
    formatDateTime: (iso) =>
      new Date(iso).toLocaleString(localeFor(lang), {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }),
    formatAgo: (iso) => {
      const s = (Date.now() - new Date(iso).getTime()) / 1000;
      if (s < 45) return t("time.now");
      return lang === "ar" ? `منذ ${formatDuration(s)}` : `${formatDuration(s)} ago`;
    },
  };
}

export function I18nProvider({ lang, children }: { lang: Lang; children: ReactNode }) {
  const value = useMemo(() => makeI18n(lang), [lang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18n {
  const v = useContext(Ctx);
  if (!v) throw new Error("useI18n outside I18nProvider");
  return v;
}

/**
 * React Native fixes layout direction at app start. allowRTL stays true for
 * both languages — setting it false on English is what used to block Arabic
 * from flipping the layout back to RTL.
 */
export function applyDirection(lang: Lang): boolean {
  const { allowRTL, forceRTL } = rtlFlagsFor(lang);
  I18nManager.allowRTL(allowRTL);
  I18nManager.forceRTL(forceRTL);
  return I18nManager.isRTL !== forceRTL;
}

export async function restartApp(): Promise<void> {
  try {
    await Updates.reloadAsync();
    return;
  } catch {
    // Expo Go and some dev clients reject expo-updates reloads; fall through.
  }
  try {
    await reloadAppAsync("Layout direction changed");
  } catch {
    DevSettings.reload();
  }
}

export function useDirection() {
  return useCallback((lang: Lang) => applyDirection(lang), []);
}
