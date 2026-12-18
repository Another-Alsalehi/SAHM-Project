import { Clock, Users } from "lucide-react";
import type { Report } from "@sahm/api-zod";
import { useI18n } from "../i18n";
import { HAZARD_ICON, hazardKey, isDelayed } from "../lib/meta";
import { useUi } from "../state";
import { PriorityBadge, StatusChip } from "./ui";

export function QueueList({ reports }: { reports: Report[] }) {
  const { t, formatAgo } = useI18n();
  const { select, selectedId } = useUi();
  return (
    <ul className="divide-y divide-line">
      {reports.map((r) => {
        const Icon = HAZARD_ICON[r.hazardType];
        return (
          <li key={r.id}>
            <button
              type="button"
              onClick={() => select(r.id)}
              aria-current={selectedId === r.id}
              className={`flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-surface-2 ${selectedId === r.id ? "bg-surface-2" : ""}`}
            >
              <Icon size={22} className="shrink-0 text-ink-2" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{t(hazardKey(r.hazardType))}</span>
                  <PriorityBadge priority={r.priority} score={r.score} />
                  {r.clusterSize > 1 && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-tile-purple dark:text-[#b58ae0]"><Users size={13} aria-hidden />×{r.clusterSize}</span>
                  )}
                  {isDelayed(r) && <Clock size={13} aria-label={t("kpi.delayed")} className="text-ink-2" />}
                </span>
                <span dir="auto" className="mt-0.5 block truncate text-sm text-ink-2">{r.description ?? formatAgo(r.receivedAt)}</span>
              </span>
              <StatusChip status={r.status} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
