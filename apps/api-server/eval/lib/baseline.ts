/**
 * The "plain keyword baseline" the proposal (§4.1) measures the real module against.
 *
 * It reuses the exact same lexicon as src/lib/arabic.ts and differs only in how
 * it matches, so the comparison isolates the module's actual contribution —
 * normalisation plus clitic-aware whole-token matching — rather than vocabulary:
 *
 *   baseline : raw substring search on the untouched text
 *   module   : normalise, tokenise, then match whole tokens modulo one clitic
 *              prefix and one inflectional suffix
 *
 * The baseline is therefore expected to lose recall on spelling variants
 * ("إصابة" vs "اصابة") and to lose precision on words that merely contain a
 * keyword ("نار" inside "نارنج").
 */
import { RAW_LEXICON, type ArabicSignal } from "../../src/lib/arabic";

export interface BaselineAnalysis {
  signals: ArabicSignal[];
  matches: Array<{ signal: ArabicSignal; keyword: string }>;
}

const ENTRIES: Array<{ signal: ArabicSignal; keyword: string }> = Object.entries(RAW_LEXICON).flatMap(
  ([signal, words]) => words.map((keyword) => ({ signal: signal as ArabicSignal, keyword })),
);

export function analyzeBaseline(text: string | null | undefined): BaselineAnalysis {
  if (!text || !text.trim()) return { signals: [], matches: [] };
  const matches = ENTRIES.filter((e) => text.includes(e.keyword));
  const order = Object.keys(RAW_LEXICON) as ArabicSignal[];
  return { signals: order.filter((s) => matches.some((m) => m.signal === s)), matches };
}
