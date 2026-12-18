import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { configureClient, login as apiLogin } from "@sahm/api-client-react";
import type { AuthUser } from "@sahm/api-zod";

interface Session { token: string; expiresAt: string; user: AuthUser }
interface Auth {
  user: AuthUser | null;
  expired: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => void;
}
const Ctx = createContext<Auth | null>(null);
const KEY = "sahm.session";

// The token lives in sessionStorage only: it disappears when the tab closes.
function load(): Session | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Session;
    return new Date(s.expiresAt).getTime() > Date.now() ? s : null;
  } catch {
    return null;
  }
}

let currentToken: string | null = null;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(() => {
    const s = load();
    currentToken = s?.token ?? null;
    return s;
  });
  const [expired, setExpired] = useState(false);

  const signOut = useCallback(() => {
    currentToken = null;
    try { sessionStorage.removeItem(KEY); } catch { /* ignore */ }
    setSession(null);
  }, []);

  useEffect(() => {
    configureClient({
      baseUrl: import.meta.env.VITE_API_BASE_URL ?? "",
      getToken: () => currentToken,
      onUnauthorized: () => { setExpired(true); signOut(); },
    });
  }, [signOut]);

  const signIn = useCallback(async (email: string, password: string) => {
    const res = await apiLogin({ email, password });
    currentToken = res.token;
    try { sessionStorage.setItem(KEY, JSON.stringify(res)); } catch { /* ignore */ }
    setExpired(false);
    setSession(res);
  }, []);

  const value = useMemo(() => ({ user: session?.user ?? null, expired, signIn, signOut }), [session, expired, signIn, signOut]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): Auth {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
