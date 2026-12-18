import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { HazardType, Priority, Status } from "@sahm/api-zod";
import { nextClusterSelection, type ClusterPick } from "./lib/clusterSelection";

export interface ReportFilters {
  q: string;
  hazard: HazardType | "all";
  priority: Priority | "all";
  status: Status | "open" | "all";
  clustersOnly: boolean;
  delayedOnly: boolean;
  weatherOnly: boolean;
  /** Local calendar day YYYY-MM-DD, or null for any day. */
  day: string | null;
  sort: "priority" | "newest" | "oldest" | "score" | "facility";
}
export const DEFAULT_FILTERS: ReportFilters = {
  q: "", hazard: "all", priority: "all", status: "open",
  clustersOnly: false, delayedOnly: false, weatherOnly: false, day: null, sort: "priority",
};

interface UiState {
  filters: ReportFilters;
  setFilters: (patch: Partial<ReportFilters>) => void;
  resetFilters: () => void;
  /** Focused report (drawer). */
  selectedId: string | null;
  /** All reports currently selected (cluster multi-select or a single id). */
  selectedIds: readonly string[];
  /** Clear selection, or select a single id without cluster expansion. */
  select: (id: string | null) => void;
  /**
   * View-report selection: lone reports stay single; clustered reports select
   * every member on first contact, then allow individual toggle.
   */
  selectReport: (pick: ClusterPick, memberIds: readonly string[]) => void;
  /** Replace the multi-select set while keeping focus when possible. */
  setSelectedIds: (ids: readonly string[], focusId?: string | null) => void;
}
const Ctx = createContext<UiState | null>(null);

export function UiStateProvider({ children }: { children: ReactNode }) {
  const [filters, setAll] = useState<ReportFilters>(DEFAULT_FILTERS);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedIds, setSelectedIdsState] = useState<readonly string[]>([]);
  const value = useMemo<UiState>(
    () => ({
      filters,
      setFilters: (patch) => setAll((f) => ({ ...f, ...patch })),
      resetFilters: () => setAll(DEFAULT_FILTERS),
      selectedId,
      selectedIds,
      select: (id) => {
        setSelectedId(id);
        setSelectedIdsState(id ? [id] : []);
      },
      selectReport: (pick, memberIds) => {
        const next = nextClusterSelection(pick, memberIds, selectedIds);
        setSelectedId(next.selectedId);
        setSelectedIdsState(next.selectedIds);
      },
      setSelectedIds: (ids, focusId) => {
        const list = [...ids];
        setSelectedIdsState(list);
        if (focusId !== undefined) setSelectedId(focusId);
        else if (selectedId && list.includes(selectedId)) return;
        else setSelectedId(list[0] ?? null);
      },
    }),
    [filters, selectedId, selectedIds],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useUi(): UiState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useUi outside UiStateProvider");
  return v;
}
