/**
 * Compare two human raters with each other and with the system's priorities.
 *
 *   npx tsx eval/priority/agreement.ts --rater1 a.csv --rater2 b.csv --system out/system-priorities.csv
 *
 * Each rater CSV needs an `id` column and a `rating` column (low|medium|high|critical).
 * Extra columns (for example the blind-sheet description) are ignored.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { SYSTEM_CSV_PATH } from "./run-system";

export const LEVELS = ["low", "medium", "high", "critical"] as const;
export type Level = (typeof LEVELS)[number];
const LEVEL_INDEX: Record<Level, number> = { low: 0, medium: 1, high: 2, critical: 3 };

export type RatingMap = Map<string, Level>;

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let i = 0;
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, "");
  while (i < src.length) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i++;
      continue;
    }
    if (ch === ",") {
      row.push(field);
      field = "";
      i++;
      continue;
    }
    if (ch === "\n") {
      row.push(field);
      if (row.some((c) => c.length > 0) || row.length > 1) rows.push(row);
      row = [];
      field = "";
      i++;
      continue;
    }
    if (ch === "\r") {
      i++;
      continue;
    }
    field += ch;
    i++;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

export function parseLevel(raw: string): Level | null {
  const v = raw.trim().toLowerCase();
  return (LEVELS as readonly string[]).includes(v) ? (v as Level) : null;
}

export function loadRatingsCsv(path: string, ratingColumn = "rating"): RatingMap {
  const rows = parseCsv(readFileSync(path, "utf8"));
  if (rows.length === 0) throw new Error(`${path} is empty`);
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const idIdx = header.indexOf("id");
  const ratingIdx = header.indexOf(ratingColumn.toLowerCase());
  if (idIdx < 0 || ratingIdx < 0) {
    throw new Error(`${path} must have columns id and ${ratingColumn} (got ${header.join(",")})`);
  }
  const out: RatingMap = new Map();
  for (const row of rows.slice(1)) {
    const id = (row[idIdx] ?? "").trim();
    if (!id) continue;
    const level = parseLevel(row[ratingIdx] ?? "");
    if (!level) continue;
    out.set(id, level);
  }
  return out;
}

export function loadSystemPrioritiesCsv(path: string): RatingMap {
  return loadRatingsCsv(path, "priority");
}

export type Confusion = number[][];

export function emptyConfusion(): Confusion {
  return LEVELS.map(() => LEVELS.map(() => 0));
}

export function alignedPairs(a: RatingMap, b: RatingMap): Array<[Level, Level]> {
  const ids = [...a.keys()].filter((id) => b.has(id)).sort();
  return ids.map((id) => [a.get(id)!, b.get(id)!]);
}

export function confusionMatrix(pairs: Array<[Level, Level]>): Confusion {
  const m = emptyConfusion();
  for (const [x, y] of pairs) m[LEVEL_INDEX[x]][LEVEL_INDEX[y]]++;
  return m;
}

export function exactAgreement(pairs: Array<[Level, Level]>): number {
  if (pairs.length === 0) return Number.NaN;
  return pairs.filter(([x, y]) => x === y).length / pairs.length;
}

export function withinOneLevelAgreement(pairs: Array<[Level, Level]>): number {
  if (pairs.length === 0) return Number.NaN;
  return pairs.filter(([x, y]) => Math.abs(LEVEL_INDEX[x] - LEVEL_INDEX[y]) <= 1).length / pairs.length;
}

/** Unweighted Cohen's kappa on the four ordered priority levels. */
export function cohenKappa(pairs: Array<[Level, Level]>): number {
  const n = pairs.length;
  if (n === 0) return Number.NaN;
  const conf = confusionMatrix(pairs);
  let observed = 0;
  const row = LEVELS.map(() => 0);
  const col = LEVELS.map(() => 0);
  for (let i = 0; i < LEVELS.length; i++) {
    for (let j = 0; j < LEVELS.length; j++) {
      const c = conf[i][j];
      row[i] += c;
      col[j] += c;
      if (i === j) observed += c;
    }
  }
  const pO = observed / n;
  let pE = 0;
  for (let i = 0; i < LEVELS.length; i++) pE += (row[i] / n) * (col[i] / n);
  if (pE === 1) return pO === 1 ? 1 : Number.NaN;
  return (pO - pE) / (1 - pE);
}

/**
 * Quadratic-weighted kappa. Disagreement weight is ((i-j)/(k-1))^2
 * with levels ordered low < medium < high < critical (k = 4).
 */
export function quadraticWeightedKappa(pairs: Array<[Level, Level]>): number {
  const n = pairs.length;
  const k = LEVELS.length;
  if (n === 0) return Number.NaN;
  const conf = confusionMatrix(pairs);
  const row = LEVELS.map(() => 0);
  const col = LEVELS.map(() => 0);
  for (let i = 0; i < k; i++) {
    for (let j = 0; j < k; j++) {
      row[i] += conf[i][j];
      col[j] += conf[i][j];
    }
  }
  const denom = (k - 1) ** 2;
  let obs = 0;
  let exp = 0;
  for (let i = 0; i < k; i++) {
    for (let j = 0; j < k; j++) {
      const w = ((i - j) ** 2) / denom;
      obs += w * conf[i][j];
      exp += w * ((row[i] * col[j]) / n);
    }
  }
  if (exp === 0) return obs === 0 ? 1 : Number.NaN;
  return 1 - obs / exp;
}

export type PairReport = {
  n: number;
  exact: number;
  kappa: number;
  weightedKappa: number;
  withinOne: number;
  confusion: Confusion;
};

export function compareRatings(a: RatingMap, b: RatingMap): PairReport {
  const pairs = alignedPairs(a, b);
  return {
    n: pairs.length,
    exact: exactAgreement(pairs),
    kappa: cohenKappa(pairs),
    weightedKappa: quadraticWeightedKappa(pairs),
    withinOne: withinOneLevelAgreement(pairs),
    confusion: confusionMatrix(pairs),
  };
}

function fmt(n: number): string {
  return Number.isNaN(n) ? "n/a" : n.toFixed(3);
}

export function formatConfusion(conf: Confusion): string {
  const w = 10;
  const head = [" ".repeat(w), ...LEVELS.map((l) => l.padStart(w))].join("");
  const body = conf
    .map((row, i) => [LEVELS[i].padEnd(w), ...row.map((c) => String(c).padStart(w))].join(""))
    .join("\n");
  return `${head}\n${body}`;
}

export function formatReport(label: string, r: PairReport): string {
  return [
    label,
    `  n=${r.n}`,
    `  exact agreement: ${fmt(r.exact)}`,
    `  Cohen's kappa: ${fmt(r.kappa)}`,
    `  quadratic-weighted kappa: ${fmt(r.weightedKappa)}`,
    `  within-one-level agreement: ${fmt(r.withinOne)}`,
    `  confusion (rows=first, cols=second):`,
    formatConfusion(r.confusion)
      .split("\n")
      .map((l) => `    ${l}`)
      .join("\n"),
  ].join("\n");
}

function main() {
  const { values } = parseArgs({
    options: {
      rater1: { type: "string" },
      rater2: { type: "string" },
      system: { type: "string" },
    },
  });
  if (!values.rater1 || !values.rater2) {
    console.error("usage: eval:priority:agreement -- --rater1 <a.csv> --rater2 <b.csv> [--system out/system-priorities.csv]");
    process.exit(2);
  }
  const rater1 = loadRatingsCsv(values.rater1);
  const rater2 = loadRatingsCsv(values.rater2);
  const system = loadSystemPrioritiesCsv(values.system ?? SYSTEM_CSV_PATH);
  console.log(formatReport("rater1 vs rater2", compareRatings(rater1, rater2)));
  console.log();
  console.log(formatReport("rater1 vs system", compareRatings(rater1, system)));
  console.log();
  console.log(formatReport("rater2 vs system", compareRatings(rater2, system)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
