import { Clock, Layers } from "lucide-react";
import type { Report } from "@sahm/api-zod";
import { useI18n } from "../i18n";
import { HAZARD_ICON, hazardKey, isDelayed } from "../lib/meta";
import { PriorityBadge } from "./ui";

/** Compact card used in the overview queue. */
export function QueueItem({ r, active, onOpen }: { r: Report; active: boolean; onOpen: () => void }) {
  const { t, formatAgo } = useI18n();
  const Icon = HAZARD_ICON[r.hazardType];
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-start ${active ? "border-tile-navy bg-surface-2" : "border-line hover:bg-surface-2"}`}
      >
        <Icon size={22} className="shrink-0 text-ink-2" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="font-semibold">{t(hazardKey(r.hazardType))}</span>
            {r.clusterSize > 1 && <span className="inline-flex items-center gap-0.5 text-xs text-ink-2"><Layers size={12} aria-hidden />×{r.clusterSize}</span>}
            {isDelayed(r) && <Clock size={12} className="text-ink-2" aria-label={t("kpi.delayed")} />}
          </span>
          <span className="block truncate text-xs text-ink-2" dir="auto">{r.description ?? formatAgo(r.receivedAt)}</span>
        </span>
        <PriorityBadge priority={r.priority} score={r.score} />
      </button>
    </li>
  );
}
