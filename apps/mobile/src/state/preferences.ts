import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  LANG_STORAGE_KEY,
  RTL_BOOT_ATTEMPT_KEY,
  THEME_STORAGE_KEY,
  parseLang,
  parseThemePreference,
  type Lang,
  type ThemePreference,
} from "./preferencesLogic";

export {
  LANG_STORAGE_KEY,
  RTL_BOOT_ATTEMPT_KEY,
  THEME_STORAGE_KEY,
  parseLang,
  parseThemePreference,
  resolveScheme,
  rtlFlagsFor,
  type Lang,
  type ThemePreference,
} from "./preferencesLogic";

export async function loadLang(): Promise<Lang | null> {
  return parseLang(await AsyncStorage.getItem(LANG_STORAGE_KEY));
}

export async function saveLang(lang: Lang): Promise<void> {
  await AsyncStorage.setItem(LANG_STORAGE_KEY, lang);
}

export async function loadThemePreference(): Promise<ThemePreference> {
  return parseThemePreference(await AsyncStorage.getItem(THEME_STORAGE_KEY)) ?? "system";
}

export async function saveThemePreference(preference: ThemePreference): Promise<void> {
  await AsyncStorage.setItem(THEME_STORAGE_KEY, preference);
}

export async function loadRtlBootAttempt(): Promise<string | null> {
  return AsyncStorage.getItem(RTL_BOOT_ATTEMPT_KEY);
}

export async function saveRtlBootAttempt(lang: Lang): Promise<void> {
  await AsyncStorage.setItem(RTL_BOOT_ATTEMPT_KEY, lang);
}

export async function clearRtlBootAttempt(): Promise<void> {
  await AsyncStorage.removeItem(RTL_BOOT_ATTEMPT_KEY);
}
