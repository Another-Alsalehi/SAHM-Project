import { ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { useI18n } from "../i18n";
import { localDayKey, monthLabel } from "../lib/calendar";

const EN_WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const AR_WEEK = ["سبت", "أحد", "اثنين", "ثلاثاء", "أربعاء", "خميس", "جمعة"] as const;

type Cell = { key: string; day: number; inMonth: boolean; count: number };

function buildCells(year: number, monthIndex: number, counts: Map<string, number>, weekStartsOn: 0 | 6): Cell[] {
  const first = new Date(year, monthIndex, 1);
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const offset = (first.getDay() - weekStartsOn + 7) % 7;
  const cells: Cell[] = [];
  for (let i = 0; i < offset; i++) {
    cells.push({ key: `pad-${i}`, day: 0, inMonth: false, count: 0 });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const key = localDayKey(new Date(year, monthIndex, day));
    cells.push({ key, day, inMonth: true, count: counts.get(key) ?? 0 });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ key: `tail-${cells.length}`, day: 0, inMonth: false, count: 0 });
  }
  return cells;
}

/** Monthly calendar with neon day counts; choosing a day opens that day's report list. */
export function MonthCalendar({
  counts,
  onSelectDay,
}: {
  counts: Map<string, number>;
  onSelectDay: (dayKey: string) => void;
}) {
  const { t, lang } = useI18n();
  const weekStartsOn: 0 | 6 = lang === "ar" ? 6 : 0;
  const weekdays = lang === "ar" ? AR_WEEK : EN_WEEK;
  const locale = lang === "ar" ? "ar-OM-u-nu-latn" : "en-GB";
  const today = localDayKey(new Date());
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [open, setOpen] = useState(true);

  const cells = useMemo(
    () => buildCells(cursor.year, cursor.month, counts, weekStartsOn),
    [cursor.year, cursor.month, counts, weekStartsOn],
  );
  const monthTotal = useMemo(() => {
    let n = 0;
    for (const cell of cells) if (cell.inMonth) n += cell.count;
    return n;
  }, [cells]);

  const shift = (delta: number) => {
    setCursor((current) => {
      const next = new Date(current.year, current.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  };

  return (
    <section className="month-cal relative flex flex-col overflow-hidden rounded-2xl border border-white/60 bg-white/40 shadow-[0_10px_28px_rgb(15_23_32/0.08),inset_0_1px_0_rgb(255_255_255/0.7)] backdrop-blur-xl dark:border-white/15 dark:bg-white/[0.05] dark:shadow-[0_12px_32px_rgb(0_0_0/0.32),inset_0_1px_0_rgb(255_255_255/0.16)]" aria-labelledby="month-cal-h">
      <span aria-hidden className="pointer-events-none absolute -top-10 end-6 h-28 w-32 rounded-full bg-[color-mix(in_srgb,var(--neon-bar-mid)_45%,transparent)] opacity-40 blur-2xl" />
      <div className="relative flex flex-wrap items-center justify-between gap-2 border-b border-line/70 px-4 py-3">
        <div className="min-w-0">
          <h2 id="month-cal-h" className="text-sm font-bold text-ink">{t("cal.title")}</h2>
          <p className="text-xs text-ink-2">{t("cal.note")}</p>
        </div>
        <button
          type="button"
          className="rounded-lg border border-line bg-surface/80 px-2.5 py-1.5 text-xs font-semibold text-ink hover:bg-surface-2"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? t("cal.collapse") : t("cal.expand")}
        </button>
      </div>

      {open ? (
        <div className="relative space-y-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              className="grid h-8 w-8 place-items-center rounded-lg border border-line bg-surface text-ink hover:bg-surface-2"
              aria-label={t("cal.prev")}
              onClick={() => shift(-1)}
            >
              <ChevronLeft size={16} className="rtl:rotate-180" aria-hidden />
            </button>
            <div className="min-w-0 text-center">
              <p className="text-sm font-bold text-ink">{monthLabel(cursor.year, cursor.month, locale)}</p>
              <p className="text-[11px] text-ink-2">{t("cal.monthTotal", { n: monthTotal })}</p>
            </div>
            <button
              type="button"
              className="grid h-8 w-8 place-items-center rounded-lg border border-line bg-surface text-ink hover:bg-surface-2"
              aria-label={t("cal.next")}
              onClick={() => shift(1)}
            >
              <ChevronRight size={16} className="rtl:rotate-180" aria-hidden />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold uppercase tracking-wide text-ink-2">
            {weekdays.map((label) => (
              <span key={label} className="py-1">
                {label}
              </span>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1.5">
            {cells.map((cell) => {
              if (!cell.inMonth) {
                return <span key={cell.key} className="min-h-14 rounded-xl bg-transparent" aria-hidden />;
              }
              const isToday = cell.key === today;
              const hasReports = cell.count > 0;
              return (
                <button
                  key={cell.key}
                  type="button"
                  disabled={!hasReports}
                  onClick={() => onSelectDay(cell.key)}
                  className={[
                    "month-cal-day group relative flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl border px-1 py-1.5 text-center transition",
                    hasReports
                      ? "border-[color-mix(in_srgb,var(--neon-bar-edge)_55%,transparent)] bg-[color-mix(in_srgb,var(--neon-bar-mid)_14%,transparent)] hover:bg-[color-mix(in_srgb,var(--neon-bar-mid)_26%,transparent)]"
                      : "border-transparent bg-surface-2/30 text-ink-2 opacity-70",
                    isToday ? "ring-1 ring-[color-mix(in_srgb,var(--neon-bar-edge)_80%,white)]" : "",
                    hasReports ? "cursor-pointer" : "cursor-default",
                  ].join(" ")}
                  aria-label={t("cal.dayLabel", { day: cell.day, n: cell.count })}
                >
                  <span className="text-xs font-semibold tabular-nums text-ink">{cell.day}</span>
                  {hasReports ? (
                    <span className="month-cal-count text-[11px] font-bold tabular-nums text-[color:var(--neon-bar-edge)]">
                      {cell.count}
                    </span>
                  ) : (
                    <span className="text-[10px] text-ink-2/70">·</span>
                  )}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] leading-4 text-ink-2">{t("cal.hint")}</p>
        </div>
      ) : (
        <button
          type="button"
          className="relative px-4 py-3 text-start text-sm text-ink hover:bg-surface-2/40"
          onClick={() => setOpen(true)}
        >
          <span className="font-semibold">{monthLabel(cursor.year, cursor.month, locale)}</span>
          <span className="ms-2 text-ink-2">{t("cal.monthTotal", { n: monthTotal })}</span>
        </button>
      )}
    </section>
  );
}
