const KEY = "sahm.audit.lastVisit";

/** Instant of the previous visit to the audit page, or null on the first visit. */
export function readAuditLastVisit(): number | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const at = Date.parse(raw);
    return Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
}

/** Remember this visit so the next open can mark later events as new. */
export function writeAuditLastVisit(at: Date = new Date()) {
  try {
    localStorage.setItem(KEY, at.toISOString());
  } catch {
    /* Private mode or a full store: marks still work until reload. */
  }
}

/** First visit establishes a baseline and marks nothing. Later visits flag events after the cutoff. */
export function isAuditEventNew(createdAt: string, lastVisit: number | null): boolean {
  if (lastVisit == null) return false;
  const at = Date.parse(createdAt);
  return Number.isFinite(at) && at > lastVisit;
}
