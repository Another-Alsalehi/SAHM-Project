/**
 * Joins the fallback items with one annotator's labels to produce a dataset the
 * harnesses can read.
 *
 *   pnpm --filter @sahm/api eval:fallback:build                                  # adjudicated labels.final.jsonl
 *   pnpm --filter @sahm/api eval:fallback:build -- --labels labels.provisional.jsonl --out ../data/provisional.jsonl
 *
 * Fails loudly on any item that has no labels, rather than emitting a row that
 * the harness would silently skip and that would therefore vanish from both the
 * support counts and the precision denominator.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { readJsonl } from "../lib/dataset";

const HERE = import.meta.dirname;

const { values } = parseArgs({
  options: {
    items: { type: "string", default: join(HERE, "items.jsonl") },
    labels: { type: "string", default: join(HERE, "labels.final.jsonl") },
    out: { type: "string", default: join(HERE, "..", "data", "fallback.jsonl") },
  },
});

const items = readJsonl(values.items!);
const labels = new Map<string, string[]>();
for (const row of readJsonl(values.labels!)) {
  labels.set(String(row.id), ([] as string[]).concat((row.labels as string[] | undefined) ?? []));
}

const missing: string[] = [];
const lines = items.map((item) => {
  const id = String(item.id);
  const assigned = labels.get(id);
  if (!assigned || assigned.length === 0) missing.push(id);
  return JSON.stringify({ id, text: item.text ?? "", labels: assigned ?? [] });
});

if (missing.length) {
  console.error(`${missing.length} item(s) have no label: ${missing.join(", ")}`);
  console.error('Every item needs a label; use ["none"] for items with no hazard signal.');
  process.exit(1);
}

const extra = [...labels.keys()].filter((id) => !items.some((i) => String(i.id) === id));
if (extra.length) console.warn(`warning: ${extra.length} label(s) have no matching item: ${extra.join(", ")}`);

mkdirSync(dirname(values.out!), { recursive: true });
writeFileSync(values.out!, lines.join("\n") + "\n", "utf8");
console.log(`wrote ${values.out} (${lines.length} rows)`);
