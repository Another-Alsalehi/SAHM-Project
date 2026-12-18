/**
 * Scoring helpers shared by the evaluation harnesses.
 *
 * Multi-label counting convention: every (row, signal) pair is one binary
 * decision, so a row labelled {flooding, trapped} contributes a positive to
 * both categories. Rows that are genuinely hazard-free contribute only true
 * negatives, which is why the dataset must label them explicitly rather than
 * leaving the label list empty (see eval/README.md).
 */

export interface Counts {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
}

export interface Score {
  precision: number;
  recall: number;
  f1: number;
  support: number;
}

export const emptyCounts = (): Counts => ({ tp: 0, fp: 0, fn: 0, tn: 0 });

export function score({ tp, fp, fn }: Counts): Omit<Score, "support"> {
  const precision = tp + fp ? tp / (tp + fp) : 0;
  const recall = tp + fn ? tp / (tp + fn) : 0;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  return { precision, recall, f1 };
}

export const scoreWithSupport = (c: Counts): Score => ({ ...score(c), support: c.tp + c.fn });

/**
 * Unweighted mean F1 over categories that actually occur in the gold labels.
 * Categories with zero support are excluded rather than scored 0, because a
 * category the dataset never exercises says nothing about the module.
 */
export function macroF1(perCategory: Iterable<Counts>): { value: number; categories: number } {
  let sum = 0;
  let categories = 0;
  for (const c of perCategory) {
    if (c.tp + c.fn === 0) continue;
    sum += score(c).f1;
    categories++;
  }
  return { value: categories ? sum / categories : Number.NaN, categories };
}

/**
 * Cohen's kappa for two annotators on one binary category, for the
 * inter-annotator agreement the proposal requires on the fallback set.
 * `both` / `neither` are agreements; `onlyA` / `onlyB` are disagreements.
 */
export function cohenKappa(both: number, onlyA: number, onlyB: number, neither: number): number {
  const n = both + onlyA + onlyB + neither;
  if (n === 0) return Number.NaN;
  const observed = (both + neither) / n;
  const aYes = (both + onlyA) / n;
  const bYes = (both + onlyB) / n;
  const expected = aYes * bYes + (1 - aYes) * (1 - bYes);
  // Perfect agreement with no variance to correct for: kappa is undefined, report 1.
  if (expected === 1) return observed === 1 ? 1 : Number.NaN;
  return (observed - expected) / (1 - expected);
}

const pct = (n: number) => (Number.isNaN(n) ? "  n/a" : n.toFixed(2).padStart(5));

/** Fixed-width table so results can be pasted straight into the report. */
export function formatTable(rows: Array<{ label: string; score: Score }>, labelWidth = 12): string {
  const head = `${"category".padEnd(labelWidth)} precision  recall      f1   support`;
  const body = rows.map(
    ({ label, score: s }) =>
      `${label.padEnd(labelWidth)} ${pct(s.precision).padStart(9)} ${pct(s.recall).padStart(7)} ${pct(s.f1).padStart(7)} ${String(s.support).padStart(9)}`,
  );
  return [head, "-".repeat(head.length), ...body].join("\n");
}
