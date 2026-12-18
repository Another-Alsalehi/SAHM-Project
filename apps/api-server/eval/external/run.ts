/**
 * Score the Arabic module and the raw-substring baseline on the held-out half
 * of ArabicFloods + IDRISI. Tweet text is never committed — download the two
 * corpora into eval/external/data/ (git-ignored) and run:
 *
 *   cd apps/api-server
 *   npx tsx eval/external/run.ts
 *
 * Layout:
 *
 *   eval/external/data/arabicfloods/ArabicFloods.csv
 *       Alharbi & Lee 2019 (ACL W19-5609). Strip the ['...'] wrapper from
 *       Tweet Text. IDs arrive as "[123]"; digits only are kept.
 *
 *   eval/external/data/idrisi/LMD/data/AR/<event>/{train,dev}.jsonl
 *       IDRISI Arabic LMD (Suwaileh et al., CC BY 4.0). Fields: tweet_id, text.
 *       LMR and English files are ignored.
 *
 *   eval/external/split-ids.json
 *       Tweet IDs only. "dev" is the half used to extend the lexicon; "heldout"
 *       is the half scored here. This script does not shuffle or re-split.
 *
 * Procedure:
 *   1. Load ArabicFloods, then IDRISI LMD/data/AR train.jsonl + dev.jsonl.
 *   2. Dedupe by normalised text with URLs and non-letters removed, keeping
 *      the first copy in that file order.
 *   3. Keep only tweets whose ID is in split-ids.json "heldout".
 *   4. Report ArabicFloods P/R/F1 (Related vs not) and IDRISI recall.
 *
 * A prediction is positive when the system fires any of the six hazard signals.
 * IDRISI tweets are all disaster-event posts, so only recall is defined there.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { parseArgs } from "node:util";
import { analyzeArabic, normalizeArabic } from "../../src/lib/arabic";
import { analyzeBaseline } from "../lib/baseline";
import { score } from "../lib/metrics";

const HERE = import.meta.dirname;
const DEFAULT_DATA = join(HERE, "data");
const DEFAULT_SPLIT = join(HERE, "split-ids.json");

const { values } = parseArgs({
  options: {
    data: { type: "string", default: DEFAULT_DATA },
    split: { type: "string", default: DEFAULT_SPLIT },
  },
});

const dataDir = values.data!;
const splitPath = values.split!;

interface Item {
  source: "arabicfloods" | "idrisi";
  id: string;
  text: string;
  related: boolean | null;
}

interface SplitFile {
  note?: string;
  heldout: { arabicfloods: string[]; idrisi: string[] };
}

function walkFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}

function digitId(raw: string): string {
  return raw.replace(/\D/g, "");
}

function stripUrls(text: string): string {
  return text
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\bt\.co\/\S+/gi, " ")
    .replace(/\bwww\.\S+/gi, " ");
}

/** Dedupe key: normalised text with URLs and non-letters removed. */
function dedupeKey(text: string): string {
  return normalizeArabic(stripUrls(text)).replace(/[^\p{L}]+/gu, "");
}

function unwrapArabicFloodsText(raw: string): string {
  const t = raw.trim();
  const m = t.match(/^\[\s*['"]([\s\S]*)['"]\s*\]$/);
  if (!m) return t;
  return m[1]
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\'/g, "'")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\");
}

function isRelatedLabel(value: string): boolean {
  const n = value.trim().toLowerCase().replace(/\s+/g, " ");
  if (n === "related" || n === "relevant" || n === "yes" || n === "1") return true;
  if (n === "not related" || n === "unrelated" || n === "irrelevant" || n === "no" || n === "0") return false;
  if (n.startsWith("not ")) return false;
  throw new Error(`unrecognised Relevance value: ${JSON.stringify(value)}`);
}

function parseArabicFloodsCsv(raw: string): Item[] {
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = text.split("\n").filter((l) => l.trim());
  const items: Item[] = [];
  for (const line of lines.slice(1)) {
    const parsed = splitArabicFloodsRow(line);
    if (!parsed || !parsed.tweet.trim()) continue;
    const id = digitId(parsed.id);
    if (!id) continue;
    items.push({
      source: "arabicfloods",
      id,
      text: parsed.tweet,
      related: isRelatedLabel(parsed.relevance),
    });
  }
  return items;
}

function splitArabicFloodsRow(line: string): { id: string; tweet: string; relevance: string } | null {
  const idCut = line.indexOf(",");
  if (idCut < 0) return null;
  const id = line.slice(0, idCut).trim();
  const rest = line.slice(idCut + 1);

  if (rest.startsWith("['") || rest.startsWith('["')) {
    const quote = rest[1];
    const closer = `${quote}]`;
    const wrapEnd = rest.indexOf(closer, 2);
    if (wrapEnd < 0) return null;
    const tweet = unwrapArabicFloodsText(rest.slice(0, wrapEnd + 2));
    const after = rest.slice(wrapEnd + 2).replace(/^,/, "");
    const relevance = after.split(",")[0] ?? "";
    return { id, tweet, relevance };
  }

  const cols = parseRfcCsvLine(line);
  if (cols.length < 3) return null;
  return {
    id: cols[0] ?? "",
    tweet: unwrapArabicFloodsText(cols[1] ?? ""),
    relevance: cols[2] ?? "",
  };
}

function parseRfcCsvLine(line: string): string[] {
  const cols: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') inQuotes = false;
      else cur += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      cols.push(cur);
      cur = "";
    } else cur += ch;
  }
  cols.push(cur);
  return cols;
}

function looksLikeArabicFloods(path: string, firstChunk: string): boolean {
  const base = path.replace(/\\/g, "/").toLowerCase();
  if (base.endsWith(".csv") && base.includes("arabicflood")) return true;
  const head = firstChunk.replace(/^\uFEFF/, "").slice(0, 200).toLowerCase();
  return head.includes("tweet text") && head.includes("relevance");
}

/** IDRISI LMD Arabic train/dev only. Never LMR, never English. */
function looksLikeIdrisiLmdAr(path: string): boolean {
  const lower = path.replace(/\\/g, "/").toLowerCase();
  if (!lower.includes("/lmd/data/ar/")) return false;
  const name = basename(lower);
  return name === "train.jsonl" || name === "dev.jsonl";
}

function loadIdrisiJsonl(path: string): Item[] {
  const items: Item[] = [];
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    let row: { tweet_id?: unknown; text?: unknown };
    try {
      row = JSON.parse(line) as { tweet_id?: unknown; text?: unknown };
    } catch {
      continue;
    }
    const tweet = typeof row.text === "string" ? row.text : "";
    const id = digitId(String(row.tweet_id ?? ""));
    if (!tweet.trim() || !id) continue;
    items.push({ source: "idrisi", id, text: tweet, related: null });
  }
  return items;
}

function predicts(text: string, kind: "module" | "baseline"): boolean {
  return kind === "module"
    ? analyzeArabic(text).signals.length > 0
    : analyzeBaseline(text).signals.length > 0;
}

function pct1(n: number): string {
  return `${(n * 100).toFixed(1)}%`;
}

if (!existsSync(dataDir)) {
  console.error(`No data directory at ${dataDir}`);
  console.error("Clone ArabicFloods and IDRISI into eval/external/data/ (git-ignored).");
  process.exit(2);
}
if (!existsSync(splitPath)) {
  console.error(`Missing split file at ${splitPath}`);
  process.exit(2);
}

const split = JSON.parse(readFileSync(splitPath, "utf8")) as SplitFile;
const heldFloodsIds = new Set((split.heldout?.arabicfloods ?? []).map(digitId).filter(Boolean));
const heldIdrisiIds = new Set((split.heldout?.idrisi ?? []).map(digitId).filter(Boolean));
if (heldFloodsIds.size === 0 || heldIdrisiIds.size === 0) {
  console.error(`${splitPath} has no heldout.arabicfloods / heldout.idrisi IDs`);
  process.exit(2);
}

const files = walkFiles(dataDir).sort();
const floods: Item[] = [];
const idrisi: Item[] = [];
const used: string[] = [];

for (const file of files) {
  const chunk = readFileSync(file, "utf8").slice(0, 400);
  if (looksLikeArabicFloods(file, chunk)) {
    const rows = parseArabicFloodsCsv(readFileSync(file, "utf8"));
    floods.push(...rows);
    used.push(`${relative(dataDir, file)} (${rows.length} ArabicFloods rows)`);
  }
}
for (const file of files) {
  if (!looksLikeIdrisiLmdAr(file)) continue;
  const rows = loadIdrisiJsonl(file);
  if (rows.length === 0) continue;
  idrisi.push(...rows);
  used.push(`${relative(dataDir, file)} (${rows.length} IDRISI LMD/AR rows)`);
}

if (floods.length === 0 || idrisi.length === 0) {
  console.error(`Loaded ArabicFloods=${floods.length}, IDRISI=${idrisi.length} from ${dataDir}`);
  console.error("Need ArabicFloods.csv and idrisi/LMD/data/AR/*/train.jsonl + dev.jsonl");
  if (used.length) {
    console.error("Files that did load:");
    for (const u of used) console.error(`  ${u}`);
  }
  process.exit(2);
}

const combined = [...floods, ...idrisi];
const seen = new Set<string>();
const deduped: Item[] = [];
let droppedDup = 0;
for (const item of combined) {
  const key = dedupeKey(item.text);
  if (!key || seen.has(key)) {
    droppedDup++;
    continue;
  }
  seen.add(key);
  deduped.push(item);
}

const held: Item[] = [];
for (const item of deduped) {
  const bag = item.source === "arabicfloods" ? heldFloodsIds : heldIdrisiIds;
  if (bag.has(item.id)) held.push(item);
}

const heldFloods = held.filter((x) => x.source === "arabicfloods");
const heldIdrisi = held.filter((x) => x.source === "idrisi");

function floodsScores(kind: "module" | "baseline") {
  const c = { tp: 0, fp: 0, fn: 0, tn: 0 };
  for (const row of heldFloods) {
    const pred = predicts(row.text, kind);
    const gold = Boolean(row.related);
    if (pred && gold) c.tp++;
    else if (pred && !gold) c.fp++;
    else if (!pred && gold) c.fn++;
    else c.tn++;
  }
  return { ...c, ...score(c) };
}

function idrisiRecall(kind: "module" | "baseline"): { detected: number; total: number; recall: number } {
  let detected = 0;
  for (const row of heldIdrisi) if (predicts(row.text, kind)) detected++;
  return { detected, total: heldIdrisi.length, recall: heldIdrisi.length ? detected / heldIdrisi.length : 0 };
}

const moduleFloods = floodsScores("module");
const baseFloods = floodsScores("baseline");
const moduleIdrisi = idrisiRecall("module");
const baseIdrisi = idrisiRecall("baseline");

console.log(`data dir : ${dataDir}`);
console.log(`split    : ${splitPath}`);
console.log(`idrisi   : LMD/data/AR train.jsonl + dev.jsonl (not LMR, not English)`);
console.log(`files    :`);
for (const u of used) console.log(`  ${u}`);
console.log(
  `counts   : loaded ${combined.length} (ArabicFloods ${floods.length} + IDRISI ${idrisi.length}) → deduped ${deduped.length} (dropped ${droppedDup})`,
);
console.log(
  `held-out : ${held.length} tweets whose ID is in split-ids.json heldout (ArabicFloods ${heldFloods.length}, IDRISI ${heldIdrisi.length})`,
);
console.log(`          split-ids heldout lists ${heldFloodsIds.size} ArabicFloods IDs and ${heldIdrisiIds.size} IDRISI IDs`);
console.log("");
console.log("ArabicFloods held-out  (Related vs not; a hit is any lexicon signal)");
console.log(
  `  module   P ${moduleFloods.precision.toFixed(3)}  R ${moduleFloods.recall.toFixed(3)}  F1 ${moduleFloods.f1.toFixed(3)}` +
    `  (tp ${moduleFloods.tp}, fp ${moduleFloods.fp}, fn ${moduleFloods.fn}, tn ${moduleFloods.tn})`,
);
console.log(
  `  baseline P ${baseFloods.precision.toFixed(3)}  R ${baseFloods.recall.toFixed(3)}  F1 ${baseFloods.f1.toFixed(3)}` +
    `  (tp ${baseFloods.tp}, fp ${baseFloods.fp}, fn ${baseFloods.fn}, tn ${baseFloods.tn})`,
);
console.log("");
console.log("IDRISI held-out  (recall only — every tweet is a disaster-event post)");
console.log(`  module   recall ${pct1(moduleIdrisi.recall)}  (${moduleIdrisi.detected}/${moduleIdrisi.total})`);
console.log(`  baseline recall ${pct1(baseIdrisi.recall)}  (${baseIdrisi.detected}/${baseIdrisi.total})`);
console.log("");
console.log("The lexicon was extended on split-ids.json \"dev\" only. This run scores \"heldout\" once.");
console.log("Tweet text is not written anywhere; only these aggregate counts are for the report.");
