/**
 * Produces an "informal orthography" condition from the fallback items.
 *
 *   pnpm --filter @sahm/api eval:fallback:perturb
 *
 * Why this exists: the module's stated design claim is that normalisation makes
 * "إصابة", "اصابة" and "إصابَة" all match. A dataset written in careful MSA
 * never exercises that claim, so comparing module against baseline on clean text
 * measures almost none of the module's actual contribution. This script rewrites
 * only the *surface form* of each item the way people really type Arabic on a
 * phone — hamza dropped, ta-marbuta written as ha, final ya as alef-maqsura,
 * occasional tatweel and stray harakat — while the gold labels stay untouched.
 *
 * Every rule is applied deterministically from the token's index, so the output
 * is byte-identical on every run and the condition is reproducible in the report.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { readJsonl } from "../lib/dataset";

const HERE = import.meta.dirname;

const { values } = parseArgs({
  options: {
    items: { type: "string", default: join(HERE, "items.jsonl") },
    out: { type: "string", default: join(HERE, "items.informal.jsonl") },
  },
});

const FATHA = "\u064E";
const TATWEEL = "\u0640";

function perturbToken(token: string, index: number): string {
  // Dropping the hamza carrier is the single most common informal spelling.
  let out = token.replace(/[أإآ]/g, "ا");

  // Word-final ta-marbuta typed as plain ha.
  out = out.replace(/ة$/, "ه");

  // Word-final ya written as alef-maqsura (and the reverse), a frequent mix-up.
  if (index % 3 === 0) out = out.replace(/ي$/, "ى");

  // Elongation for emphasis, e.g. "خطيــر".
  if (index % 4 === 1 && out.length >= 5) out = out.slice(0, 3) + TATWEEL + out.slice(3);

  // A stray short vowel left in by a predictive keyboard.
  if (index % 5 === 2 && out.length >= 3) out = out.slice(0, 2) + FATHA + out.slice(2);

  return out;
}

const rows = readJsonl(values.items!);
let changed = 0;

const lines = rows.map((row) => {
  const text = String(row.text ?? "");
  const perturbed = text
    .split(" ")
    .map((token, i) => perturbToken(token, i))
    .join(" ");
  if (perturbed !== text) changed++;
  return JSON.stringify({ id: String(row.id), text: perturbed });
});

mkdirSync(dirname(values.out!), { recursive: true });
writeFileSync(values.out!, lines.join("\n") + "\n", "utf8");
console.log(`wrote ${values.out} (${lines.length} items, ${changed} with altered spelling)`);
console.log("Labels are unchanged: reuse labels.provisional.jsonl (or the team's labels) with this file.");
