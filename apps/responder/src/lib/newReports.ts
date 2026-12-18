const KNOWN = "sahm.reports.known";
const UNSEEN = "sahm.reports.unseen";

function readIds(key: string): string[] | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw == null) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string")) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeIds(key: string, ids: Iterable<string>) {
  try {
    sessionStorage.setItem(key, JSON.stringify([...ids]));
  } catch {
    /* Private mode or a full store: the marks still work until reload. */
  }
}

/**
 * Remember which reports were already on screen.
 * The first call in a tab (no stored baseline) marks nothing as new.
 * Later ids are new until dismissReport.
 */
export function noteReportIds(ids: readonly string[]): { unseen: string[]; fresh: string[] } {
  const known = readIds(KNOWN);
  const unseen = new Set(readIds(UNSEEN) ?? []);
  if (!known) {
    writeIds(KNOWN, ids);
    writeIds(UNSEEN, unseen);
    return { unseen: [...unseen], fresh: [] };
  }
  const knownSet = new Set(known);
  const fresh: string[] = [];
  for (const id of ids) {
    if (!knownSet.has(id)) {
      knownSet.add(id);
      if (!unseen.has(id)) {
        unseen.add(id);
        fresh.push(id);
      }
    }
  }
  writeIds(KNOWN, knownSet);
  writeIds(UNSEEN, unseen);
  return { unseen: [...unseen], fresh };
}

/** Opening or dismissing a report clears its new mark. The baseline keeps it from coming back. */
export function dismissReport(id: string): string[] {
  const unseen = new Set(readIds(UNSEEN) ?? []);
  unseen.delete(id);
  writeIds(UNSEEN, unseen);
  return [...unseen];
}
