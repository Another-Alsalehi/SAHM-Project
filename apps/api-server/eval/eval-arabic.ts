/**
 * Evaluation harness for the Arabic hazard-context module (proposal §4.1, SOS+text condition).
 *
 *   pnpm --filter @sahm/api eval:arabic -- --data path/to/kawarith.jsonl --map eval/label-map.json \
 *        [--text-field text] [--label-field label]
 *
 * Input : JSON Lines, one object per line, e.g. {"text": "...", "label": "flood"}.
 *         `label` may be a string or an array of strings. Convert the Kawarith release to this shape first.
 * Map   : JSON object from YOUR dataset's label names → module signal
 *         (flooding | fire | injury | trapped | danger | collapse) or "none".
 *         The mapping is a research decision: agree it with the supervisor and cite it in the report.
 * Output: per-signal precision / recall / F1, macro-F1, and a "hazard-relevant vs not" detection score.
 *
 * ⚠ The Kawarith corpus is NOT bundled and no result is claimed. eval/sample.jsonl is a tiny synthetic
 *   file that only proves the harness runs.
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { analyzeArabic, type ArabicSignal } from "../src/lib/arabic";

const SIGNALS: ArabicSignal[] = ["flooding", "fire", "injury", "trapped", "danger", "collapse"];
const { values } = parseArgs({
  options: {
    data: { type: "string", default: new URL("./sample.jsonl", import.meta.url).pathname },
    map: { type: "string", default: new URL("./label-map.sample.json", import.meta.url).pathname },
    "text-field": { type: "string", default: "text" },
    "label-field": { type: "string", default: "label" },
  },
});

const labelMap = JSON.parse(readFileSync(values.map!, "utf8")) as Record<string, string>;
const rows = readFileSync(values.data!, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));

const stats = Object.fromEntries(SIGNALS.map((s) => [s, { tp: 0, fp: 0, fn: 0 }])) as Record<ArabicSignal, { tp: number; fp: number; fn: number }>;
const any = { tp: 0, fp: 0, fn: 0, tn: 0 };
let unmapped = 0;

for (const row of rows) {
  const labels: string[] = ([] as string[]).concat(row[values["label-field"]!] ?? []);
  const gold = new Set<ArabicSignal>();
  let known = false;
  for (const label of labels) {
    const mapped = labelMap[label];
    if (mapped === undefined) continue;
    known = true;
    if (mapped !== "none" && SIGNALS.includes(mapped as ArabicSignal)) gold.add(mapped as ArabicSignal);
  }
  if (!known) { unmapped++; continue; }
  const predicted = new Set(analyzeArabic(String(row[values["text-field"]!] ?? "")).signals);
  for (const s of SIGNALS) {
    if (predicted.has(s) && gold.has(s)) stats[s].tp++;
    else if (predicted.has(s)) stats[s].fp++;
    else if (gold.has(s)) stats[s].fn++;
  }
  if (predicted.size && gold.size) any.tp++;
  else if (predicted.size) any.fp++;
  else if (gold.size) any.fn++;
  else any.tn++;
}

const f = (tp: number, fp: number, fn: number) => {
  const p = tp + fp ? tp / (tp + fp) : 0, r = tp + fn ? tp / (tp + fn) : 0;
  return { p, r, f1: p + r ? (2 * p * r) / (p + r) : 0 };
};
console.log(`rows: ${rows.length} (skipped, label not in map: ${unmapped})\n`);
console.log("signal      precision  recall   f1     support");
let macro = 0, counted = 0;
for (const s of SIGNALS) {
  const { tp, fp, fn } = stats[s];
  const m = f(tp, fp, fn);
  if (tp + fn > 0) { macro += m.f1; counted++; }
  console.log(`${s.padEnd(11)} ${m.p.toFixed(2).padStart(9)} ${m.r.toFixed(2).padStart(7)} ${m.f1.toFixed(2).padStart(6)} ${String(tp + fn).padStart(8)}`);
}
console.log(`\nmacro-F1 over signals with support: ${counted ? (macro / counted).toFixed(2) : "n/a"}`);
const a = f(any.tp, any.fp, any.fn);
console.log(`hazard-relevant detection (any signal): precision ${a.p.toFixed(2)}, recall ${a.r.toFixed(2)}, F1 ${a.f1.toFixed(2)}`);
