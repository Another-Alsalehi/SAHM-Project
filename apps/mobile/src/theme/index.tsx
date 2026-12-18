import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useColorScheme } from "react-native";
import { loadThemePreference, saveThemePreference } from "../state/preferences";
import { resolveScheme, type ThemePreference } from "../state/preferencesLogic";
import { dark, light, paletteFor, radius, space, type Theme } from "./palette";

export type { Theme, ThemePreference };
export { dark, light, paletteFor, radius, space };

export interface ThemeContextValue extends Theme {
  scheme: "light" | "dark";
  preference: ThemePreference;
  setThemePreference: (preference: ThemePreference) => Promise<void>;
}

const Ctx = createContext<ThemeContextValue | null>(null);

function fallbackTheme(system: "light" | "dark"): ThemeContextValue {
  return {
    ...paletteFor(system),
    scheme: system,
    preference: "system",
    setThemePreference: async () => {},
  };
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme() === "dark" ? "dark" : "light";
  const [preference, setPreference] = useState<ThemePreference>("system");

  useEffect(() => {
    void loadThemePreference().then(setPreference);
  }, []);

  const setThemePreference = useCallback(async (next: ThemePreference) => {
    setPreference(next);
    await saveThemePreference(next);
  }, []);

  const scheme = resolveScheme(preference, system);
  const value = useMemo<ThemeContextValue>(
    () => ({ ...paletteFor(scheme), scheme, preference, setThemePreference }),
    [scheme, preference, setThemePreference],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(Ctx);
  const system = useColorScheme() === "dark" ? "dark" : "light";
  return ctx ?? fallbackTheme(system);
}
