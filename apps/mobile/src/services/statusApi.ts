import type { ServerStatus } from "../core/types";
import { API_URL } from "./config";

export interface RemoteStatus {
  localId: string;
  status: ServerStatus;
  receivedAt: string;
}

/** Asks the server about THIS phone's reports only (by their private ids). Returns status, nothing else. */
export async function fetchStatuses(ids: string[], fetchImpl: typeof fetch = fetch): Promise<RemoteStatus[]> {
  if (ids.length === 0) return [];
  const results: RemoteStatus[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetchImpl(`${API_URL.replace(/\/+$/, "")}/api/reports/status?ids=${chunk.join(",")}`, { signal: controller.signal });
      if (!response.ok) throw new Error(`status ${response.status}`);
      results.push(...((await response.json()) as RemoteStatus[]));
    } finally {
      clearTimeout(timer);
    }
  }
  return results;
}
