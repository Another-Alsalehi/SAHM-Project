/**
 * Module vs. plain-keyword-baseline comparison (proposal §4.2).
 *
 *   pnpm --filter @sahm/api eval:compare -- --data eval/data/fallback.jsonl --map eval/fallback/label-map.json
 *
 * Reports, for both systems: per-category precision / recall / F1 with support,
 * macro-F1 over categories that have support, and binary hazard-relevant
 * detection. Then reports the absolute macro-F1 delta, which is the quantity
 * the proposal's acceptance target (>= 0.05 improvement) is stated in.
 *
 * Also lists the individual disagreements, because for a lexicon the useful
 * output is which words caused which error, not only the aggregate.
 */
import { parseArgs } from "node:util";
import { analyzeArabic } from "../src/lib/arabic";
import { analyzeBaseline } from "./lib/baseline";
import { loadDataset } from "./lib/dataset";
import { Counts, emptyCounts, formatTable, macroF1, scoreWithSupport, score } from "./lib/metrics";
import { SIGNALS, type ArabicSignal } from "./lib/signals";

const { values } = parseArgs({
  options: {
    data: { type: "string" },
    map: { type: "string" },
    "text-field": { type: "string", default: "text" },
    "label-field": { type: "string", default: "labels" },
    errors: { type: "boolean", default: false },
    json: { type: "string" },
    negation: { type: "boolean", default: false },
  },
});

if (!values.data || !values.map) {
  console.error("usage: eval:compare -- --data <file.jsonl> --map <label-map.json> [--errors] [--json out.json] [--negation]");
  process.exit(2);
}

type Predict = (text: string) => Set<ArabicSignal>;

interface SystemResult {
  name: string;
  perCategory: Map<ArabicSignal, Counts>;
  detection: Counts;
  macro: { value: number; categories: number };
  errors: Array<{ id: string; category: ArabicSignal; kind: "fp" | "fn"; text: string }>;
}

const { rows, skipped, skippedLabels } = loadDataset(values.data, values.map, {
  textField: values["text-field"],
  labelField: values["label-field"],
});

if (rows.length === 0) {
  console.error("no usable rows: every row's labels were absent from the map, or the file has no text");
  process.exit(1);
}

function evaluate(name: string, predict: Predict): SystemResult {
  const perCategory = new Map<ArabicSignal, Counts>(SIGNALS.map((s) => [s, emptyCounts()]));
  const detection = emptyCounts();
  const errors: SystemResult["errors"] = [];

  for (const row of rows) {
    const predicted = predict(row.text);
    for (const signal of SIGNALS) {
      const c = perCategory.get(signal)!;
      const p = predicted.has(signal);
      const g = row.gold.has(signal);
      if (p && g) c.tp++;
      else if (p && !g) {
        c.fp++;
        errors.push({ id: row.id, category: signal, kind: "fp", text: row.text });
      } else if (!p && g) {
        c.fn++;
        errors.push({ id: row.id, category: signal, kind: "fn", text: row.text });
      } else c.tn++;
    }
    // Binary "is this text hazard-relevant at all" decision.
    if (predicted.size && row.gold.size) detection.tp++;
    else if (predicted.size) detection.fp++;
    else if (row.gold.size) detection.fn++;
    else detection.tn++;
  }

  return { name, perCategory, detection, macro: macroF1(perCategory.values()), errors };
}

const systems = [
  evaluate(
    values.negation
      ? "module (normalised + clitic-aware) [EXPLORATORY negation]"
      : "module (normalised + clitic-aware)",
    (t) => new Set(analyzeArabic(t, { negation: values.negation }).signals),
  ),
  evaluate("baseline (raw substring)", (t) => new Set(analyzeBaseline(t).signals)),
];

const withText = rows.filter((r) => r.text.trim()).length;
console.log(`dataset : ${values.data}`);
console.log(`rows    : ${rows.length} usable, ${withText} with non-empty text, ${skipped} skipped (label not in map)`);
if (values.negation) {
  console.log("EXPLORATORY: negation added after seeing test results; not a held-out result");
}
if (skippedLabels.size) {
  const list = [...skippedLabels.entries()].map(([l, n]) => `${l} (${n})`).join(", ");
  console.log(`unmapped labels encountered: ${list}`);
}

for (const sys of systems) {
  console.log(`\n=== ${sys.name} ===`);
  console.log(
    formatTable(SIGNALS.map((s) => ({ label: s, score: scoreWithSupport(sys.perCategory.get(s)!) }))),
  );
  const macro = Number.isNaN(sys.macro.value) ? "n/a" : sys.macro.value.toFixed(3);
  console.log(`\nmacro-F1 (${sys.macro.categories} categories with support): ${macro}`);
  const d = score(sys.detection);
  console.log(
    `hazard-relevant detection: precision ${d.precision.toFixed(3)}, recall ${d.recall.toFixed(3)}, F1 ${d.f1.toFixed(3)} ` +
      `(tp ${sys.detection.tp}, fp ${sys.detection.fp}, fn ${sys.detection.fn}, tn ${sys.detection.tn})`,
  );
}

const [module_, baseline] = systems;
const delta = module_.macro.value - baseline.macro.value;
console.log(`\n=== module vs baseline ===`);
console.log(`macro-F1 ${baseline.macro.value.toFixed(3)} -> ${module_.macro.value.toFixed(3)} (${delta >= 0 ? "+" : ""}${delta.toFixed(3)})`);
console.log(`proposal target: macro-F1 >= 0.65 and improvement >= 0.05`);
console.log(
  `  macro-F1 >= 0.65    : ${module_.macro.value >= 0.65 ? "met" : "NOT met"}\n` +
    `  improvement >= 0.05 : ${delta >= 0.05 ? "met" : "NOT met"}`,
);

if (values.errors) {
  for (const sys of systems) {
    console.log(`\n--- ${sys.name}: ${sys.errors.length} category-level errors ---`);
    for (const e of sys.errors) {
      console.log(`  ${e.kind.toUpperCase()} ${e.category.padEnd(9)} ${e.id}  ${e.text}`);
    }
  }
}

if (values.json) {
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const { dirname } = await import("node:path");
  mkdirSync(dirname(values.json), { recursive: true });
  const payload = {
    generatedAt: new Date().toISOString(),
    rows: rows.length,
    rowsWithText: withText,
    skipped,
    systems: systems.map((s) => ({
      name: s.name,
      macroF1: s.macro.value,
      categoriesWithSupport: s.macro.categories,
      perCategory: Object.fromEntries(
        SIGNALS.map((sig) => [sig, { ...scoreWithSupport(s.perCategory.get(sig)!), counts: s.perCategory.get(sig)! }]),
      ),
      detection: { ...score(s.detection), counts: s.detection },
    })),
    macroF1Delta: delta,
  };
  writeFileSync(values.json, JSON.stringify(payload, null, 2) + "\n", "utf8");
  console.log(`\nwrote ${values.json}`);
}
