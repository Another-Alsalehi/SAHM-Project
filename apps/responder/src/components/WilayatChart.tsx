import { useEffect, useId, useMemo, useState } from "react";
import type { HazardType, Report } from "@sahm/api-zod";
import { useI18n } from "../i18n";
import { hazardKey } from "../lib/meta";
import { countByWilayat } from "../lib/wilayat";

const W = 420;
const TOP = 28;
const PLOT_H = 150;
const AXIS = 32;

function ticks(max: number): number[] {
  if (max <= 1) return [0, 1];
  const step = Math.max(1, Math.ceil(max / 4));
  const values: number[] = [];
  for (let value = 0; value <= max; value += step) values.push(value);
  if (values[values.length - 1] !== max) values.push(max);
  return values;
}

/**
 * An SVG transform on Arabic text draws the letters backwards. Shape the name in HTML,
 * then rotate that box so a crowded axis stays readable.
 */
function AngledName({ name, x, y, rtl, clickable }: { name: string; x: number; y: number; rtl: boolean; clickable?: boolean }) {
  const width = Math.ceil(name.length * 8.5 + 10);
  const height = 16;
  return (
    <foreignObject x={x - width} y={y - 12} width={width} height={height} transform={`rotate(-40 ${x} ${y})`}>
      <div
        dir={rtl ? "rtl" : "ltr"}
        style={{
          fontSize: "12px",
          lineHeight: "16px",
          color: "var(--ink)",
          whiteSpace: "nowrap",
          textAlign: "right",
          fontFamily: "inherit",
          textDecoration: clickable ? "underline" : undefined,
          textUnderlineOffset: "2px",
        }}
      >
        {name}
      </div>
    </foreignObject>
  );
}

type BarPart = { id: string; label: string; count: number };

/** Shared column chart for wilayat or hazard breakdowns. */
function BreakdownChart({
  parts,
  empty,
  ariaTitle,
  onSelectPart,
  selectHint,
}: {
  parts: BarPart[];
  empty: string;
  ariaTitle: string;
  onSelectPart?: (id: string) => void;
  selectHint?: string;
}) {
  const { t, lang } = useI18n();
  const rtl = lang === "ar";
  const neonId = useId().replace(/:/g, "");
  const fillId = `neon-bar-${neonId}`;
  const glowId = `neon-glow-${neonId}`;
  const label = parts.map((part) => `${part.label} ${part.count}`).join(rtl ? "، " : ", ");
  const signature = parts.map((part) => `${part.id}:${part.count}`).join("|");
  const [grown, setGrown] = useState(() =>
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : 0,
  );
  const [hot, setHot] = useState<number | null>(null);
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      setGrown(1);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const duration = 900;
    setGrown(0);
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      setGrown(1 - (1 - progress) ** 3);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [signature]);

  if (parts.length === 0) {
    return <p className="px-1 py-8 text-sm text-ink-2">{empty}</p>;
  }

  const max = parts[0].count;
  const angled = parts.length > 6 || parts.some((part) => part.label.length > 8);
  const bottom = angled ? 72 : 32;
  const H = TOP + PLOT_H + bottom;
  const plotW = W - AXIS - 16;
  const originX = rtl ? W - AXIS : AXIS;
  const baseline = TOP + PLOT_H;
  const slot = plotW / parts.length;
  const barW = Math.min(28, slot * 0.55);
  const yTicks = ticks(max);

  const xAt = (index: number) => (rtl ? originX - (index + 0.5) * slot : originX + (index + 0.5) * slot);
  const yAt = (value: number) => baseline - (value / max) * PLOT_H;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${ariaTitle}. ${t("chart.reports")}: ${label}`} className="breakdown-chart h-full w-full overflow-visible">
      <defs>
        <linearGradient id={fillId} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor="var(--neon-bar-base)" />
          <stop offset="55%" stopColor="var(--neon-bar-mid)" />
          <stop offset="100%" stopColor="var(--neon-bar-top)" />
        </linearGradient>
        <filter id={glowId} x="-60%" y="-40%" width="220%" height="180%" colorInterpolationFilters="sRGB">
          <feGaussianBlur in="SourceGraphic" stdDeviation="2.4" result="blur" />
          <feColorMatrix
            in="blur"
            type="matrix"
            values="1 0 0 0 0
                    0 1 0 0 0
                    0 0 1 0 0
                    0 0 0 0.95 0"
            result="glow"
          />
          <feMerge>
            <feMergeNode in="glow" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      {yTicks.map((tick) => (
        <g key={tick}>
          <line x1={rtl ? 12 : originX} x2={rtl ? originX : W - 12} y1={yAt(tick)} y2={yAt(tick)} stroke="var(--line)" strokeWidth="1" opacity="0.55" />
          <text x={rtl ? originX + 8 : originX - 8} y={yAt(tick) + 4} textAnchor={rtl ? "start" : "end"} fill="var(--ink-2)" fontSize="11" fontFamily="inherit">
            {tick}
          </text>
        </g>
      ))}
      <line x1={originX} x2={originX} y1={TOP} y2={baseline} stroke="var(--ink-2)" strokeWidth="1.25" />
      <line x1={rtl ? 12 : originX} x2={rtl ? originX : W - 12} y1={baseline} y2={baseline} stroke="var(--ink-2)" strokeWidth="1.25" />
      {parts.map((part, index) => {
        const x = xAt(index);
        const full = Math.max(baseline - yAt(part.count), 1);
        const height = Math.max(full * grown, grown > 0 ? 1 : 0);
        const active = hot === index;
        const digits = String(part.count).length;
        const pillW = Math.max(22, digits * 9 + 12);
        const pillH = 18;
        const pillY = Math.max(2, baseline - height - pillH - 6);
        const barX = x - barW / 2;
        const barY = baseline - height;
        const capH = Math.min(3.5, Math.max(height * 0.08, height > 0 ? 1.5 : 0));
        const pick = onSelectPart ? () => onSelectPart(part.id) : undefined;
        return (
          <g
            key={part.id}
            className={active ? "breakdown-bar is-hot" : "breakdown-bar"}
            role={pick ? "button" : undefined}
            tabIndex={pick ? 0 : undefined}
            aria-label={pick && selectHint ? `${part.label}. ${selectHint}` : `${part.label}: ${part.count}`}
            onMouseEnter={() => setHot(index)}
            onMouseLeave={() => setHot(null)}
            onFocus={() => setHot(index)}
            onBlur={() => setHot(null)}
            onClick={pick}
            onKeyDown={
              pick
                ? (event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      pick();
                    }
                  }
                : undefined
            }
            style={{ cursor: "pointer" }}
          >
            <rect x={x - slot / 2} y={TOP} width={slot} height={baseline - TOP} fill="transparent" />
            {/* Soft bloom behind the column */}
            <rect
              x={barX - 1.5}
              y={barY}
              width={barW + 3}
              height={height}
              rx="4"
              fill={`url(#${fillId})`}
              filter={`url(#${glowId})`}
              opacity={active ? 0.95 : 0.72}
              pointerEvents="none"
            />
            {/* Lit core */}
            <rect x={barX} y={barY} width={barW} height={height} rx="3.5" fill={`url(#${fillId})`} stroke="var(--neon-bar-edge)" strokeWidth={active ? 1.25 : 0.85} pointerEvents="none">
              <title>{`${part.label}: ${part.count}`}</title>
            </rect>
            {/* Bright crown like a neon tube tip */}
            {height > 2 ? (
              <rect x={barX + 1} y={barY} width={Math.max(barW - 2, 1)} height={capH} rx="2" fill="var(--neon-bar-crown)" opacity={active ? 1 : 0.92} pointerEvents="none" />
            ) : null}
            {active && (
              <g pointerEvents="none">
                <rect x={x - pillW / 2} y={pillY} width={pillW} height={pillH} rx={pillH / 2} fill="var(--surface)" stroke="var(--neon-bar-edge)" />
                <text x={x} y={pillY + 13} textAnchor="middle" fill="var(--ink)" fontSize="12" fontWeight="700" fontFamily="inherit">
                  {part.count}
                </text>
              </g>
            )}
            {angled ? (
              <AngledName name={part.label} x={x} y={baseline + 16} rtl={rtl} clickable={!!pick} />
            ) : (
              <text
                x={x}
                y={baseline + 16}
                textAnchor="middle"
                fill="var(--ink)"
                fontSize="12"
                fontFamily="inherit"
                textDecoration={pick ? "underline" : undefined}
                pointerEvents="none"
              >
                {part.label}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

function countByHazard(rows: ReadonlyArray<Pick<Report, "hazardType">>): Array<{ id: HazardType; count: number }> {
  const tallies = new Map<HazardType, number>();
  for (const row of rows) {
    tallies.set(row.hazardType, (tallies.get(row.hazardType) ?? 0) + 1);
  }
  return [...tallies.entries()]
    .map(([id, count]) => ({ id, count }))
    .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
}

/** Column chart of open reports, one column per wilayat that actually has one. */
export function WilayatChart({ rows, onSelectWilayat }: { rows: Report[]; onSelectWilayat?: (wilayatEn: string) => void }) {
  const { t, lang } = useI18n();
  const rtl = lang === "ar";
  const parts = useMemo(
    () => countByWilayat(rows).map((part) => ({ id: part.en, label: rtl ? part.ar : part.en, count: part.count })),
    [rows, rtl],
  );
  return (
    <BreakdownChart
      parts={parts}
      empty={t("chart.wilayatEmpty")}
      ariaTitle={t("chart.wilayats")}
      onSelectPart={onSelectWilayat}
      selectHint={t("chart.openWilayatMap")}
    />
  );
}

/** Column chart of open reports grouped by hazard type. */
export function HazardChart({ rows }: { rows: Report[] }) {
  const { t } = useI18n();
  const parts = useMemo(
    () => countByHazard(rows).map((part) => ({ id: part.id, label: t(hazardKey(part.id)), count: part.count })),
    [rows, t],
  );
  return <BreakdownChart parts={parts} empty={t("chart.hazardEmpty")} ariaTitle={t("chart.hazards")} />;
}
