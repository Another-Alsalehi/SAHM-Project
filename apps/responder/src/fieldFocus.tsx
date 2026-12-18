import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FIELD_FOCUS_POLL_MS, LIVE_POLL_MS, setLivePollMs } from "@sahm/api-client-react";

const STORAGE_KEY = "sahm.fieldFocus";

function readStored(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

interface FieldFocusApi {
  fieldFocus: boolean;
  setFieldFocus: (on: boolean) => void;
  pollMs: number;
}

const Ctx = createContext<FieldFocusApi | null>(null);

/** Persists Field Focus (low-bandwidth / high-contrast) and applies poll + document class side effects. */
export function FieldFocusProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const [fieldFocus, setFieldFocusState] = useState(() => {
    const on = readStored();
    // Apply before child queries mount so the first poll interval is already slow.
    if (typeof document !== "undefined") {
      document.documentElement.classList.toggle("field-focus", on);
      setLivePollMs(on ? FIELD_FOCUS_POLL_MS : LIVE_POLL_MS);
    }
    return on;
  });

  const setFieldFocus = useCallback((on: boolean) => {
    setFieldFocusState(on);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("field-focus", fieldFocus);
    try {
      localStorage.setItem(STORAGE_KEY, fieldFocus ? "1" : "0");
    } catch { /* ignore */ }
    setLivePollMs(fieldFocus ? FIELD_FOCUS_POLL_MS : LIVE_POLL_MS);
    client.setDefaultOptions({
      queries: {
        retry: 1,
        staleTime: fieldFocus ? 30_000 : 5_000,
        refetchOnWindowFocus: !fieldFocus,
      },
    });
  }, [fieldFocus, client]);

  const value = useMemo<FieldFocusApi>(
    () => ({
      fieldFocus,
      setFieldFocus,
      pollMs: fieldFocus ? FIELD_FOCUS_POLL_MS : LIVE_POLL_MS,
    }),
    [fieldFocus, setFieldFocus],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useFieldFocus(): FieldFocusApi {
  const v = useContext(Ctx);
  if (!v) throw new Error("useFieldFocus outside FieldFocusProvider");
  return v;
}
