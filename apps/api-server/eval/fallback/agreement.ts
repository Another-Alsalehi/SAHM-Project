/**
 * Inter-annotator agreement between two independently labelled copies of the
 * fallback set, which the proposal (§4.2) requires for the labels to count as
 * a reference standard rather than one person's opinion.
 *
 *   pnpm --filter @sahm/api eval:fallback:agreement -- --a labels.omer.jsonl --b labels.waleed.jsonl
 *
 * Reports Cohen's kappa per category plus raw agreement, and lists every item
 * the two annotators disagreed on so the team can adjudicate those specifically.
 */
import { parseArgs } from "node:util";
import { cohenKappa } from "../lib/metrics";
import { readJsonl } from "../lib/dataset";
import { SIGNALS } from "../lib/signals";

const { values } = parseArgs({
  options: { a: { type: "string" }, b: { type: "string" }, items: { type: "string" } },
});

if (!values.a || !values.b) {
  console.error("usage: eval:fallback:agreement -- --a <labels-a.jsonl> --b <labels-b.jsonl> [--items items.jsonl]");
  process.exit(2);
}

const load = (path: string) =>
  new Map(
    readJsonl(path).map((row) => [
      String(row.id),
      new Set(([] as string[]).concat((row.labels as string[] | undefined) ?? [])),
    ]),
  );

const a = load(values.a);
const b = load(values.b);
const texts = values.items
  ? new Map(readJsonl(values.items).map((r) => [String(r.id), String(r.text ?? "")]))
  : new Map<string, string>();

const ids = [...a.keys()].filter((id) => b.has(id));
const onlyA = [...a.keys()].filter((id) => !b.has(id));
const onlyB = [...b.keys()].filter((id) => !a.has(id));

if (onlyA.length || onlyB.length) {
  console.warn(`warning: ${onlyA.length} item(s) only in A, ${onlyB.length} only in B; comparing the ${ids.length} shared`);
}
if (ids.length === 0) {
  console.error("no shared items to compare");
  process.exit(1);
}

console.log(`items compared: ${ids.length}\n`);
console.log("category     kappa   agree  both  onlyA  onlyB");
console.log("-".repeat(48));

let kappaSum = 0;
let kappaCount = 0;

for (const signal of SIGNALS) {
  let both = 0;
  let justA = 0;
  let justB = 0;
  let neither = 0;
  for (const id of ids) {
    const inA = a.get(id)!.has(signal);
    const inB = b.get(id)!.has(signal);
    if (inA && inB) both++;
    else if (inA) justA++;
    else if (inB) justB++;
    else neither++;
  }
  const k = cohenKappa(both, justA, justB, neither);
  if (!Number.isNaN(k)) {
    kappaSum += k;
    kappaCount++;
  }
  const agree = ((both + neither) / ids.length).toFixed(2);
  const kText = Number.isNaN(k) ? "  n/a" : k.toFixed(2).padStart(5);
  console.log(`${signal.padEnd(12)} ${kText} ${agree.padStart(7)} ${String(both).padStart(5)} ${String(justA).padStart(6)} ${String(justB).padStart(6)}`);
}

const mean = kappaCount ? kappaSum / kappaCount : Number.NaN;
console.log(`\nmean kappa over ${kappaCount} category/ies: ${Number.isNaN(mean) ? "n/a" : mean.toFixed(3)}`);
console.log(`proposal target kappa >= 0.60: ${mean >= 0.6 ? "met" : "NOT met"}`);

const disputed = ids.filter((id) => {
  const sa = a.get(id)!;
  const sb = b.get(id)!;
  return sa.size !== sb.size || [...sa].some((s) => !sb.has(s));
});

console.log(`\nitems needing adjudication: ${disputed.length}`);
for (const id of disputed) {
  const fmt = (s: Set<string>) => (s.size ? [...s].sort().join("+") : "-");
  console.log(`  ${id}  A=${fmt(a.get(id)!).padEnd(20)} B=${fmt(b.get(id)!).padEnd(20)} ${texts.get(id) ?? ""}`);
}
