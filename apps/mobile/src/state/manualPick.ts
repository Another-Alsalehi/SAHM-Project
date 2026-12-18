export interface ManualPick {
  latitude: number;
  longitude: number;
}

const listeners = new Set<(pick: ManualPick) => void>();

export function subscribeManualPick(fn: (pick: ManualPick) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function publishManualPick(pick: ManualPick): void {
  for (const fn of listeners) fn(pick);
}
