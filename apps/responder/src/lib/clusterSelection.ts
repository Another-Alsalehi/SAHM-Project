/**
 * View-report cluster multi-select helpers (UI state only).
 * Selecting a clustered report selects every member; individuals can then be toggled.
 */

export type ClusterPick = {
  id: string;
  clusterId: string;
  clusterSize: number;
};

/**
 * Next selection after the responder clicks a report.
 * - Lone report → only that id.
 * - Cluster, first contact (selection not already within this cluster) → all member ids.
 * - Cluster, already working this cluster → toggle the clicked id (may empty the set).
 */
export function nextClusterSelection(
  clicked: ClusterPick,
  memberIds: readonly string[],
  currentIds: readonly string[],
): { selectedId: string | null; selectedIds: string[] } {
  if (clicked.clusterSize <= 1 || memberIds.length <= 1) {
    return { selectedId: clicked.id, selectedIds: [clicked.id] };
  }
  const members = [...new Set(memberIds)];
  const memberSet = new Set(members);
  const workingThisCluster =
    currentIds.length > 0 && currentIds.every((id) => memberSet.has(id));

  if (!workingThisCluster) {
    return { selectedId: clicked.id, selectedIds: members };
  }

  const on = currentIds.includes(clicked.id);
  const selectedIds = on ? currentIds.filter((id) => id !== clicked.id) : [...currentIds, clicked.id];
  const selectedId = selectedIds.includes(clicked.id)
    ? clicked.id
    : selectedIds[0] ?? null;
  return { selectedId, selectedIds };
}

export function clusterSelectionLabel(selectedInCluster: number, clusterSize: number): {
  selected: number;
  total: number;
} {
  return { selected: selectedInCluster, total: clusterSize };
}
