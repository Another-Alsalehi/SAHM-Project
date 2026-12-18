import * as Crypto from "expo-crypto";
import NetInfo from "@react-native-community/netinfo";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { requireCoordinates } from "../core/location";
import { buildReport } from "../core/report";
import { createHttpSender } from "../core/sender";
import { SyncCoordinator } from "../core/sync";
import type { LocalReport, ReportDraft } from "../core/types";
import type { Database } from "../data/db";
import type { EncryptionEvidence } from "../data/encryption";
import { SettingsRepo, SqliteReportStore } from "../data/reportsRepo";
import { applyDirection, restartApp, type Lang } from "../i18n";
import { clearRtlBootAttempt, saveLang } from "./preferences";
import { API_URL } from "../services/config";
import { readBattery } from "../services/device";
import { fetchStatuses } from "../services/statusApi";

interface SyncState {
  loaded: boolean;
  reports: LocalReport[];
  online: boolean;
  syncing: boolean;
  queuedCount: number;
  battery: number | null;
  encrypted: boolean;
  /** Why `encrypted` is what it is, so Settings can state the evidence rather than just a tick. */
  encryption: EncryptionEvidence;
  statusError: boolean;
  oneTap: boolean;
  speakHazard: boolean;
  lang: Lang;
  submit: (draft: ReportDraft) => Promise<string>;
  retryRejected: (id: string) => Promise<void>;
  /** Pull-to-refresh: push anything waiting, then ask the server for status changes. */
  refresh: () => Promise<void>;
  setOneTap: (value: boolean) => Promise<void>;
  setSpeakHazard: (value: boolean) => Promise<void>;
  setLanguage: (lang: Lang) => Promise<void>;
}

const Ctx = createContext<SyncState | null>(null);
const TICK_MS = 30_000;

/**
 * Home "online" = the phone has a network path (Wi‑Fi/cellular), matching the
 * "Connected to the internet" copy. Do NOT probe the API health URL here:
 * EXPO_PUBLIC_API_URL often points at localhost in Expo Go, so a health check
 * would always fail on a real device even when the phone is online. Sync still
 * talks to API_URL on its own and queues when the server is unreachable.
 */
function networkLooksOnline(state: { isConnected: boolean | null; isInternetReachable: boolean | null }): boolean {
  return state.isConnected === true && state.isInternetReachable !== false;
}

export function SyncProvider(props: { database: Database; lang: Lang; oneTap: boolean; speakHazard: boolean; onLangChange: (l: Lang) => void; children: ReactNode }) {
  const { database } = props;
  const store = useMemo(() => new SqliteReportStore(database.db), [database]);
  const settings = useMemo(() => new SettingsRepo(database.db), [database]);

  const [reports, setReports] = useState<LocalReport[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [online, setOnline] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [battery, setBattery] = useState<number | null>(null);
  const [statusError, setStatusError] = useState(false);
  const [oneTap, setOneTapState] = useState(props.oneTap);
  const [speakHazard, setSpeakHazardState] = useState(props.speakHazard);
  const reportsRef = useRef<LocalReport[]>([]);

  const reload = useCallback(async () => {
    const all = await store.listAll();
    reportsRef.current = all;
    setReports(all);
    setLoaded(true);
  }, [store]);

  const coordinator = useMemo(
    () =>
      new SyncCoordinator(store, createHttpSender(API_URL), {
        onStart: () => setSyncing(true),
        onFinish: () => {
          setSyncing(false);
          void reload();
        },
      }),
    [store, reload],
  );

  const refreshStatuses = useCallback(async () => {
    const active = reportsRef.current.filter((r) => r.delivery === "sent" && r.serverStatus !== "resolved").map((r) => r.id);
    if (active.length === 0) return;
    try {
      const remote = await fetchStatuses(active);
      for (const r of remote) await store.setServerStatus(r.localId, r.status);
      setStatusError(false);
      await reload();
    } catch {
      setStatusError(true);
    }
  }, [store, reload]);

  const refresh = useCallback(async () => {
    await coordinator.trigger({ force: true });
    await refreshStatuses();
    setBattery(await readBattery());
  }, [coordinator, refreshStatuses]);

  // Startup: show what is on the phone, then retry everything that is still waiting.
  useEffect(() => {
    void (async () => {
      await reload();
      setBattery(await readBattery());
      void coordinator.trigger({ force: true });
      void refreshStatuses();
    })();
  }, [reload, coordinator, refreshStatuses]);

  // Connectivity returns → send immediately, do not wait for the next timer tick.
  useEffect(() => {
    let wasOnline = true;
    const apply = (state: { isConnected: boolean | null; isInternetReachable: boolean | null }) => {
      const isOnline = networkLooksOnline(state);
      setOnline(isOnline);
      if (isOnline && !wasOnline) {
        void coordinator.trigger({ force: true });
        void refreshStatuses();
      }
      wasOnline = isOnline;
    };
    const unsubscribe = NetInfo.addEventListener(apply);
    void NetInfo.fetch().then(apply);
    return unsubscribe;
  }, [coordinator, refreshStatuses]);

  // Foreground return + periodic retry while the app is open.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") void refresh();
    });
    const timer = setInterval(() => {
      void coordinator.trigger();
      void refreshStatuses();
      void readBattery().then(setBattery);
    }, TICK_MS);
    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, [coordinator, refresh, refreshStatuses]);

  const submit = useCallback(
    async (draft: ReportDraft) => {
      // A report with no location is not allowed to leave the phone (or even be queued).
      requireCoordinates(draft);
      // 1) write to SQLite FIRST — from here on the report cannot be lost. 2) then try to send.
      const report = buildReport(draft, { uuid: () => Crypto.randomUUID(), now: () => new Date() });
      await store.insert(report);
      await reload();
      void coordinator.trigger({ force: true });
      return report.id;
    },
    [store, reload, coordinator],
  );

  const retryRejected = useCallback(
    async (id: string) => {
      await store.requeue(id);
      await reload();
      void coordinator.trigger({ force: true });
    },
    [store, reload, coordinator],
  );

  const setOneTap = useCallback(
    async (value: boolean) => {
      setOneTapState(value);
      await settings.set("oneTap", value ? "1" : "0");
    },
    [settings],
  );

  const setSpeakHazard = useCallback(
    async (value: boolean) => {
      setSpeakHazardState(value);
      await settings.set("speakHazard", value ? "1" : "0");
    },
    [settings],
  );

  const setLanguage = useCallback(
    async (lang: Lang) => {
      await saveLang(lang);
      await clearRtlBootAttempt();
      applyDirection(lang);
      try {
        await restartApp();
      } catch {
        props.onLangChange(lang);
      }
    },
    [props],
  );

  const value: SyncState = {
    loaded,
    reports,
    online,
    syncing,
    queuedCount: reports.filter((r) => r.delivery === "queued").length,
    battery,
    encrypted: database.encrypted,
    encryption: database.encryption,
    statusError,
    oneTap,
    speakHazard,
    lang: props.lang,
    submit,
    retryRejected,
    refresh,
    setOneTap,
    setSpeakHazard,
    setLanguage,
  };
  return <Ctx.Provider value={value}>{props.children}</Ctx.Provider>;
}

export function useSync(): SyncState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSync outside SyncProvider");
  return v;
}
