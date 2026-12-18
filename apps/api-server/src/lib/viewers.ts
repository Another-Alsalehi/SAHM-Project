/** Ephemeral "active viewer" locks for a report. Process-local; heartbeats keep a claim alive. */

export type ActiveViewer = {
  email: string;
  name: string;
  /** ISO time the claim began. */
  since: string;
  /** ISO time of the latest heartbeat. */
  seenAt: string;
};

type Live = { email: string; name: string; since: number; seenAt: number };

/** Drop a claim that has not heartbeated within this window. */
export const VIEWER_TTL_MS = 45_000;

const byReport = new Map<string, Map<string, Live>>();

function prune(reportId: string, now = Date.now()) {
  const set = byReport.get(reportId);
  if (!set) return;
  for (const [email, row] of set) {
    if (now - row.seenAt > VIEWER_TTL_MS) set.delete(email);
  }
  if (set.size === 0) byReport.delete(reportId);
}

function toPublic(row: Live): ActiveViewer {
  return {
    email: row.email,
    name: row.name,
    since: new Date(row.since).toISOString(),
    seenAt: new Date(row.seenAt).toISOString(),
  };
}

export function listViewers(reportId: string): ActiveViewer[] {
  prune(reportId);
  const set = byReport.get(reportId);
  if (!set) return [];
  return [...set.values()]
    .sort((a, b) => a.since - b.since || a.email.localeCompare(b.email))
    .map(toPublic);
}

/** Start or refresh the caller's claim on this report. */
export function touchViewer(reportId: string, user: { email: string; name: string }): ActiveViewer[] {
  const now = Date.now();
  prune(reportId, now);
  let set = byReport.get(reportId);
  if (!set) {
    set = new Map();
    byReport.set(reportId, set);
  }
  const prev = set.get(user.email);
  set.set(user.email, {
    email: user.email,
    name: user.name,
    since: prev?.since ?? now,
    seenAt: now,
  });
  return listViewers(reportId);
}

/** End the caller's claim. */
export function releaseViewer(reportId: string, email: string): ActiveViewer[] {
  byReport.get(reportId)?.delete(email);
  return listViewers(reportId);
}
