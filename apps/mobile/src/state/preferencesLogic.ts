import type { Lang } from "../i18n/dictionary";

export type { Lang };
export type ThemePreference = "light" | "dark" | "system";

export const LANG_STORAGE_KEY = "sahm.lang";
export const THEME_STORAGE_KEY = "sahm.theme";
export const RTL_BOOT_ATTEMPT_KEY = "sahm.rtlBootAttempt";

export function parseLang(value: string | null | undefined): Lang | null {
  return value === "ar" || value === "en" ? value : null;
}

export function parseThemePreference(value: string | null | undefined): ThemePreference | null {
  return value === "light" || value === "dark" || value === "system" ? value : null;
}

export function resolveScheme(preference: ThemePreference, system: "light" | "dark"): "light" | "dark" {
  return preference === "system" ? system : preference;
}

/** Native RTL flags for a language. allowRTL stays true so English → Arabic can flip back. */
export function rtlFlagsFor(lang: Lang): { allowRTL: true; forceRTL: boolean } {
  return { allowRTL: true, forceRTL: lang === "ar" };
}
