import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { formatDayLabel, localDayKey, monthLabel } from "../lib/calendar";
import { cn } from "@/lib/utils";
import { Button } from "./ui";

const EN_WEEK = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;
const AR_WEEK = ["سبت", "أحد", "اثن", "ثلا", "أرب", "خمي", "جمع"] as const;

type Cell = { key: string; day: number; inMonth: boolean };

function buildCells(year: number, monthIndex: number, weekStartsOn: 0 | 6): Cell[] {
  const first = new Date(year, monthIndex, 1);
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const offset = (first.getDay() - weekStartsOn + 7) % 7;
  const cells: Cell[] = [];
  for (let i = 0; i < offset; i++) cells.push({ key: `pad-${i}`, day: 0, inMonth: false });
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({ key: localDayKey(new Date(year, monthIndex, day)), day, inMonth: true });
  }
  while (cells.length % 7 !== 0) cells.push({ key: `tail-${cells.length}`, day: 0, inMonth: false });
  return cells;
}

/** Compact calendar day field — no free-text mm/dd/yyyy, only real calendar days. */
export function DayPicker({
  id,
  label,
  value,
  onChange,
  max,
  min,
  placement = "down",
}: {
  id: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  max?: string;
  min?: string;
  /** Open the calendar above the field (useful when clipped below, e.g. timeline). */
  placement?: "up" | "down";
}) {
  const { t, lang } = useI18n();
  const locale = lang === "ar" ? "ar-OM-u-nu-latn" : "en-GB";
  const weekStartsOn: 0 | 6 = lang === "ar" ? 6 : 0;
  const weekdays = lang === "ar" ? AR_WEEK : EN_WEEK;
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const today = localDayKey(new Date());
  const seed = value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : today;
  const [cursor, setCursor] = useState(() => {
    const [y, m] = seed.split("-").map(Number);
    return { year: y, month: m - 1 };
  });

  useEffect(() => {
    if (!open) return;
    if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const [y, m] = value.split("-").map(Number);
      setCursor({ year: y, month: m - 1 });
    }
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const cells = useMemo(() => buildCells(cursor.year, cursor.month, weekStartsOn), [cursor.year, cursor.month, weekStartsOn]);
  const display = value ? formatDayLabel(value, locale) : t("audit.pickDate");

  const shift = (delta: number) => {
    setCursor((current) => {
      const next = new Date(current.year, current.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  };

  const pick = (key: string) => {
    if (max && key > max) return;
    if (min && key < min) return;
    onChange(key);
    setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative flex min-w-[11rem] flex-col gap-1">
      <label htmlFor={id} className="text-[11px] font-semibold text-ink-2">
        {label}
      </label>
      <div className="flex gap-1">
        <button
          id={id}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((v) => !v)}
          className={cn(
            "flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md border border-input bg-card px-2.5 text-start text-sm shadow-xs",
            value ? "font-semibold text-ink" : "text-ink-2",
          )}
        >
          <CalendarDays size={15} className="shrink-0 text-tile-navy dark:text-[var(--focus)]" aria-hidden />
          <span className="min-w-0 truncate">{display}</span>
        </button>
        {value ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 w-9 shrink-0 px-0"
            aria-label={t("audit.clearOneDate")}
            onClick={() => onChange("")}
          >
            <X size={14} aria-hidden />
          </Button>
        ) : null}
      </div>

      {open ? (
        <div
          id={panelId}
          role="dialog"
          aria-label={label}
          className={cn(
            "absolute start-0 z-[1300] w-[17.5rem] rounded-xl border border-line bg-surface p-3 shadow-lg",
            placement === "up" ? "bottom-[calc(100%+0.35rem)]" : "top-[calc(100%+0.35rem)]",
          )}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <button
              type="button"
              className="grid h-8 w-8 place-items-center rounded-lg text-ink hover:bg-surface-2"
              aria-label={t("cal.prev")}
              onClick={() => shift(-1)}
            >
              <ChevronLeft size={16} className="rtl:rotate-180" aria-hidden />
            </button>
            <p className="text-sm font-bold text-ink">{monthLabel(cursor.year, cursor.month, locale)}</p>
            <button
              type="button"
              className="grid h-8 w-8 place-items-center rounded-lg text-ink hover:bg-surface-2"
              aria-label={t("cal.next")}
              onClick={() => shift(1)}
            >
              <ChevronRight size={16} className="rtl:rotate-180" aria-hidden />
            </button>
          </div>
          <div className="mb-1 grid grid-cols-7 gap-0.5 text-center text-[10px] font-semibold text-ink-2">
            {weekdays.map((day) => (
              <span key={day}>{day}</span>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-0.5">
            {cells.map((cell) => {
              if (!cell.inMonth) return <span key={cell.key} className="h-8" />;
              const disabled = Boolean((max && cell.key > max) || (min && cell.key < min));
              const selected = cell.key === value;
              const isToday = cell.key === today;
              return (
                <button
                  key={cell.key}
                  type="button"
                  disabled={disabled}
                  onClick={() => pick(cell.key)}
                  className={cn(
                    "grid h-8 place-items-center rounded-lg text-xs font-semibold tabular-nums transition-colors",
                    selected && "bg-tile-navy text-white",
                    !selected && !disabled && "text-ink hover:bg-surface-2",
                    !selected && isToday && "ring-1 ring-tile-navy/50",
                    disabled && "cursor-not-allowed text-ink-2/40",
                  )}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex justify-end">
            <button
              type="button"
              className="rounded-lg px-2 py-1 text-[11px] font-semibold text-tile-navy hover:bg-surface-2 dark:text-[var(--focus)]"
              onClick={() => pick(today)}
              disabled={Boolean((max && today > max) || (min && today < min))}
            >
              {t("audit.today")}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
