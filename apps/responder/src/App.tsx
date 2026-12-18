import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { ChevronsLeft, ChevronsRight, ClipboardList, Clock, GitCompareArrows, LayoutDashboard, LogOut, Map as MapIcon, Pause, Play, RefreshCw, ScrollText } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, Route, Router, Switch, useLocation } from "wouter";
import { useHashLocation } from "wouter/use-hash-location";
import { getLivePollPaused, setLivePollPaused, useLivePollPaused, useReports } from "@sahm/api-client-react";
import { AuthProvider, useAuth } from "./auth";
import { ReportDrawer } from "./components/ReportDrawer";
import { FieldFocusSwitch, LanguageSwitch, ThemeSwitch } from "./components/Switches";
import { Button, OfflineBanner } from "./components/ui";
import { FieldFocusProvider, useFieldFocus } from "./fieldFocus";
import { I18nProvider, useI18n, type Key } from "./i18n";
import { Audit } from "./pages/Audit";
import { DisasterAnalysis } from "./pages/DisasterAnalysis";
import { LiveMap } from "./pages/LiveMap";
import { Login } from "./pages/Login";
import { Overview } from "./pages/Overview";
import { Reports } from "./pages/Reports";
import { noteGeofenceArrivals } from "./lib/geofence";
import { UiStateProvider, useUi } from "./state";

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 5_000, refetchOnWindowFocus: true } },
});

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

const NAV_CONSOLE: Array<{ to: string; label: Key; icon: typeof LayoutDashboard }> = [
  { to: "/", label: "nav.overview", icon: LayoutDashboard },
  { to: "/map", label: "nav.map", icon: MapIcon },
  { to: "/reports", label: "nav.reports", icon: ClipboardList },
  { to: "/audit", label: "nav.audit", icon: ScrollText },
];

const NAV_ANALYSIS: Array<{ to: string; label: Key; icon: typeof LayoutDashboard }> = [
  { to: "/disasters", label: "nav.disasters", icon: GitCompareArrows },
];

function useDarkMode() {
  const [dark, setDark] = useState(() => {
    try {
      const saved = localStorage.getItem("sahm.theme");
      if (saved) return saved === "dark";
    } catch { /* ignore */ }
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
  });
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    try { localStorage.setItem("sahm.theme", dark ? "dark" : "light"); } catch { /* ignore */ }
  }, [dark]);
  return [dark, setDark] as const;
}

function useNavCollapsed() {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem("sahm.navCollapsed") === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("sahm.navCollapsed", collapsed ? "1" : "0");
    } catch { /* ignore */ }
  }, [collapsed]);
  return [collapsed, setCollapsed] as const;
}

function Shell() {
  const { t, formatTime } = useI18n();
  const { user, signOut } = useAuth();
  const { selectedId, select } = useUi();
  const { fieldFocus, setFieldFocus, pollMs } = useFieldFocus();
  const pollPaused = useLivePollPaused();
  const [location] = useLocation();
  const [dark, setDark] = useDarkMode();
  const [navCollapsed, setNavCollapsed] = useNavCollapsed();
  const routeSelection = useRef({ location, selectedId });
  // Leaving a page closes the drawer. A navigation that itself opens a report
  // (the audit log's "Open") keeps that selection.
  useEffect(() => {
    const previous = routeSelection.current;
    routeSelection.current = { location, selectedId };
    if (previous.location !== location && previous.selectedId === selectedId) select(null);
  }, [location, selectedId, select]);
  const reports = useReports();
  const client = useQueryClient();
  useEffect(() => {
    if (reports.data) noteGeofenceArrivals(reports.data);
  }, [reports.data]);

  return (
    <div className="flex min-h-svh flex-col gap-3 bg-background p-2 md:flex-row md:p-3 dark:bg-[var(--abyss)]">
      <aside
        data-collapsed={navCollapsed ? "true" : undefined}
        className={`shell-aside flex shrink-0 flex-col rounded-xl border border-border shadow-sm md:sticky md:top-3 md:h-[calc(100svh-1.5rem)] ${navCollapsed ? "md:w-[4.5rem]" : "md:w-60"}`}
      >
        <div className={`flex items-center gap-3 py-4 ${navCollapsed ? "flex-col px-2 md:gap-2" : "px-4"}`}>
          <div className={navCollapsed ? "md:hidden" : "min-w-0 flex-1"}>
            <p className="text-lg font-bold leading-none tracking-tight text-foreground dark:text-[#f0faf7]">{t("app.name")}</p>
            <p className="mt-1 text-xs text-muted-foreground dark:text-[color-mix(in_srgb,#f0faf7_62%,transparent)]">{t("app.subtitle")}</p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="hidden h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground md:inline-flex dark:text-[color-mix(in_srgb,#f0faf7_70%,transparent)] dark:hover:text-[#f0faf7]"
            aria-expanded={!navCollapsed}
            aria-controls="shell-nav"
            aria-label={navCollapsed ? t("nav.expand") : t("nav.collapse")}
            title={navCollapsed ? t("nav.expand") : t("nav.collapse")}
            onClick={() => setNavCollapsed((value) => !value)}
          >
            {navCollapsed
              ? <ChevronsRight size={16} className="rtl:rotate-180" aria-hidden />
              : <ChevronsLeft size={16} className="rtl:rotate-180" aria-hidden />}
          </Button>
        </div>
        <nav id="shell-nav" aria-label="Main" className={`flex gap-1 overflow-x-auto px-2 pb-3 md:flex-col md:gap-1 md:overflow-y-auto md:pb-0 ${navCollapsed ? "md:items-stretch md:px-1.5" : ""}`}>
          <p className={`px-3 pb-1 pt-1 text-[11px] font-semibold text-tile-navy dark:text-[var(--focus)] ${navCollapsed ? "md:hidden" : ""}`}>{t("nav.section")}</p>
          {NAV_CONSOLE.map(({ to, label, icon: Icon }) => {
            const active = to === "/" ? location === "/" : location.startsWith(to);
            return (
              <Link
                key={to}
                href={to}
                title={t(label)}
                aria-label={t(label)}
                aria-current={active ? "page" : undefined}
                className={`flex items-center whitespace-nowrap rounded-lg text-sm ${navCollapsed ? "gap-2.5 px-2 py-1.5 ps-3.5 md:justify-center md:gap-0 md:px-2 md:py-2 md:ps-2" : "gap-2.5 px-2 py-1.5 ps-3.5"} ${active ? "nav-current" : "font-medium text-muted-foreground hover:bg-[color-mix(in_srgb,var(--accent-scarlet)_10%,transparent)] hover:text-foreground dark:text-[color-mix(in_srgb,#f0faf7_70%,transparent)] dark:hover:bg-[color-mix(in_srgb,var(--accent-scarlet)_14%,transparent)] dark:hover:text-[#f0faf7]"}`}
              >
                <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-md ${active ? "bg-[var(--accent-scarlet)] text-white shadow-[0_0_0_2px_rgb(255_255_255/0.35)]" : "bg-[color-mix(in_srgb,var(--tile-navy)_12%,var(--surface-2))] text-foreground dark:bg-[color-mix(in_srgb,var(--tile-navy)_22%,#0e1a2a)] dark:text-[#f0faf7]"}`}>
                  <Icon size={16} strokeWidth={active ? 2.25 : 2} aria-hidden />
                </span>
                <span className={navCollapsed ? "md:sr-only" : undefined}>{t(label)}</span>
              </Link>
            );
          })}
          <p className={`mt-3 px-3 pb-1 text-[11px] font-semibold text-tile-navy dark:text-[var(--focus)] ${navCollapsed ? "md:hidden" : ""}`}>{t("nav.sectionAnalysis")}</p>
          {NAV_ANALYSIS.map(({ to, label, icon: Icon }) => {
            const active = location.startsWith(to);
            return (
              <Link
                key={to}
                href={to}
                title={t(label)}
                aria-label={t(label)}
                aria-current={active ? "page" : undefined}
                className={`flex items-center whitespace-nowrap rounded-lg text-sm ${navCollapsed ? "gap-2.5 px-2 py-1.5 ps-3.5 md:justify-center md:gap-0 md:px-2 md:py-2 md:ps-2" : "gap-2.5 px-2 py-1.5 ps-3.5"} ${active ? "nav-current" : "font-medium text-muted-foreground hover:bg-[color-mix(in_srgb,var(--accent-scarlet)_10%,transparent)] hover:text-foreground dark:text-[color-mix(in_srgb,#f0faf7_70%,transparent)] dark:hover:bg-[color-mix(in_srgb,var(--accent-scarlet)_14%,transparent)] dark:hover:text-[#f0faf7]"}`}
              >
                <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-md ${active ? "bg-[var(--accent-scarlet)] text-white shadow-[0_0_0_2px_rgb(255_255_255/0.35)]" : "bg-[color-mix(in_srgb,var(--tile-navy)_12%,var(--surface-2))] text-foreground dark:bg-[color-mix(in_srgb,var(--tile-navy)_22%,#0e1a2a)] dark:text-[#f0faf7]"}`}>
                  <Icon size={16} strokeWidth={active ? 2.25 : 2} aria-hidden />
                </span>
                <span className={navCollapsed ? "md:sr-only" : undefined}>{t(label)}</span>
              </Link>
            );
          })}
        </nav>
        <div className={`mt-auto hidden border-t border-border md:block ${navCollapsed ? "p-2" : "p-3"}`}>
          {navCollapsed ? (
            <div className="flex flex-col items-center gap-2 py-1">
              <span
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--accent-scarlet)] text-xs font-bold tracking-wide text-white ring-2 ring-[color-mix(in_srgb,var(--tile-navy)_60%,transparent)]"
                title={user?.name}
                aria-label={user?.name}
              >
                {initials(user?.name ?? "")}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-muted-foreground hover:text-foreground dark:text-[color-mix(in_srgb,#f0faf7_70%,transparent)] dark:hover:text-[#f0faf7]"
                aria-label={t("common.signOut")}
                title={t("common.signOut")}
                onClick={() => { signOut(); client.clear(); }}
              >
                <LogOut size={15} className="rtl:scale-x-[-1]" aria-hidden />
              </Button>
            </div>
          ) : (
            <div className="rounded-xl border border-[color-mix(in_srgb,var(--accent-scarlet)_22%,var(--line))] bg-[color-mix(in_srgb,var(--accent-scarlet)_8%,var(--surface-2))] p-3 dark:border-[color-mix(in_srgb,var(--accent-scarlet)_28%,transparent)] dark:bg-[color-mix(in_srgb,var(--accent-scarlet)_10%,#0a1522)]">
              <div className="flex items-center gap-2.5">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--accent-scarlet)] text-xs font-bold tracking-wide text-white" aria-hidden>
                  {initials(user?.name ?? "")}
                </span>
                <div className="min-w-0 text-start">
                  <p className="truncate text-sm font-semibold leading-tight text-foreground dark:text-[#f0faf7]">{user?.name}</p>
                  <p className="truncate text-xs text-muted-foreground dark:text-[color-mix(in_srgb,#f0faf7_62%,transparent)]"><bdi>{user?.email}</bdi></p>
                </div>
              </div>
              <Button type="button" variant="ghost" size="sm" className="mt-2 h-8 w-full justify-start px-2 text-muted-foreground hover:text-foreground dark:text-[color-mix(in_srgb,#f0faf7_70%,transparent)] dark:hover:text-[#f0faf7]" onClick={() => { signOut(); client.clear(); }}>
                <LogOut size={15} className="rtl:scale-x-[-1]" aria-hidden /> {t("common.signOut")}
              </Button>
            </div>
          )}
        </div>
      </aside>

      <div className="flex min-h-[70vh] min-w-0 flex-1 flex-col rounded-xl border border-border bg-card shadow-sm md:min-h-[calc(100svh-1.5rem)]">
        {reports.isError && reports.data && <OfflineBanner since={reports.dataUpdatedAt} />}
        <header className="flex flex-wrap items-center justify-end gap-2 border-b border-border bg-card px-4 py-2.5 md:px-6">
          <div className="me-auto inline-flex h-9 min-w-0 items-center gap-2 rounded-lg border border-border bg-muted/70 px-2.5 text-sm" aria-live="off">
            <Clock size={15} className="shrink-0 text-tile-navy dark:text-[var(--focus)]" aria-hidden />
            <span className="truncate text-muted-foreground">
              {reports.dataUpdatedAt ? t("common.updatedLabel") : t("common.loading")}
              {reports.dataUpdatedAt ? (
                <bdi className="ms-1.5 font-semibold tabular-nums text-foreground">{formatTime(reports.dataUpdatedAt)}</bdi>
              ) : null}
            </span>
            <span className="hidden h-4 w-px shrink-0 bg-border sm:block" aria-hidden />
            <span className="hidden shrink-0 text-xs font-medium text-muted-foreground sm:inline">
              {pollPaused ? t("common.autoRefreshPaused") : t("common.autoRefresh", { n: pollMs / 1000 })}
            </span>
            <button
              type="button"
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-semibold text-foreground hover:bg-muted"
              aria-pressed={pollPaused}
              aria-label={pollPaused ? t("common.resumeRefresh") : t("common.pauseRefresh")}
              title={pollPaused ? t("common.resumeRefresh") : t("common.pauseRefresh")}
              onClick={() => setLivePollPaused(!getLivePollPaused())}
            >
              {pollPaused ? <Play size={13} aria-hidden /> : <Pause size={13} aria-hidden />}
              <span className="hidden sm:inline">{pollPaused ? t("common.resumeRefresh") : t("common.pauseRefresh")}</span>
            </button>
          </div>
          <Button type="button" variant="outline" size="sm" className="h-9 rounded-lg px-3 text-sm" onClick={() => client.invalidateQueries()} aria-label={t("common.refresh")}>
            <RefreshCw size={15} className={reports.isFetching && !fieldFocus ? "animate-spin" : ""} aria-hidden /> <span className="hidden sm:inline">{t("common.refresh")}</span>
          </Button>
          <LanguageSwitch />
          <ThemeSwitch dark={dark} setDark={setDark} />
          <FieldFocusSwitch on={fieldFocus} setOn={setFieldFocus} />
          <Button type="button" variant="outline" size="icon" className="md:hidden" onClick={() => { signOut(); client.clear(); }} aria-label={t("common.signOut")}><LogOut size={16} aria-hidden /></Button>
        </header>
        <main className="flex-1 p-4 md:p-6">
          <Switch>
            <Route path="/" component={Overview} />
            <Route path="/map/wilayat/:wilayatName" component={LiveMap} />
            <Route path="/map/:focusId" component={LiveMap} />
            <Route path="/map" component={LiveMap} />
            <Route path="/reports" component={Reports} />
            <Route path="/audit" component={Audit} />
            <Route path="/disasters" component={DisasterAnalysis} />
            <Route><Overview /></Route>
          </Switch>
        </main>
      </div>
      <ReportDrawer />
    </div>
  );
}

function Gate() {
  const { user } = useAuth();
  return user ? <Shell /> : <Login />;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <AuthProvider>
          <FieldFocusProvider>
            <UiStateProvider>
              <Router hook={useHashLocation}>
                <Gate />
              </Router>
            </UiStateProvider>
          </FieldFocusProvider>
        </AuthProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
}
