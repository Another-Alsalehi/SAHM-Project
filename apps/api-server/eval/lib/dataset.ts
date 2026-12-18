/**
 * Dataset loading for the evaluation harnesses.
 *
 * The on-disk format is JSON Lines, one object per row, matching what
 * eval-arabic.ts already expects, and the Gemini / WhatsApp sets:
 *
 *   {"id": "fb-001", "text": "...", "labels": ["flooding", "trapped"]}
 *
 * `labels` uses the six SAHM categories plus "none" (never together with
 * another label). An identity label map (`flooding`→`flooding`, `none`→`none`)
 * is enough for those two sets.
 *
 * A row with no hazard signal must say so explicitly with a label that maps to
 * "none" (e.g. ["none"]). An empty label list is treated as "not annotated" and
 * skipped, so silently omitting labels would quietly drop every true negative
 * and make precision unmeasurable.
 */
import { readFileSync } from "node:fs";
import { SIGNALS, type ArabicSignal } from "./signals";

export interface RawRow {
  id?: string;
  [key: string]: unknown;
}

export interface EvalRow {
  id: string;
  text: string;
  gold: Set<ArabicSignal>;
}

export interface LoadResult {
  rows: EvalRow[];
  /** Rows whose labels were all absent from the map — reported, never silently dropped. */
  skipped: number;
  skippedLabels: Map<string, number>;
}

export function readJsonl(path: string): RawRow[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line, i) => {
      try {
        return JSON.parse(line) as RawRow;
      } catch (cause) {
        throw new Error(`${path}: line ${i + 1} is not valid JSON`, { cause });
      }
    });
}

export interface LoadOptions {
  textField?: string;
  labelField?: string;
}

export function loadDataset(dataPath: string, labelMapPath: string, options: LoadOptions = {}): LoadResult {
  const textField = options.textField ?? "text";
  const labelField = options.labelField ?? "labels";
  const labelMap = JSON.parse(readFileSync(labelMapPath, "utf8")) as Record<string, string>;

  const rows: EvalRow[] = [];
  const skippedLabels = new Map<string, number>();
  let skipped = 0;

  readJsonl(dataPath).forEach((raw, i) => {
    const labels = ([] as string[]).concat((raw[labelField] as string | string[] | undefined) ?? []);
    const gold = new Set<ArabicSignal>();
    let mappedAny = false;

    for (const label of labels) {
      const mapped = labelMap[label];
      if (mapped === undefined) {
        skippedLabels.set(label, (skippedLabels.get(label) ?? 0) + 1);
        continue;
      }
      mappedAny = true;
      if (mapped !== "none") {
        if (!SIGNALS.includes(mapped as ArabicSignal)) {
          throw new Error(`${labelMapPath}: "${label}" maps to unknown signal "${mapped}"`);
        }
        gold.add(mapped as ArabicSignal);
      }
    }

    if (!mappedAny) {
      skipped++;
      return;
    }

    // Text may legitimately be absent (an un-hydrated Kawarith row); the module
    // must treat that as "no signal" rather than throwing.
    const value = raw[textField];
    rows.push({ id: String(raw.id ?? i + 1), text: value == null ? "" : String(value), gold });
  });

  return { rows, skipped, skippedLabels };
}
