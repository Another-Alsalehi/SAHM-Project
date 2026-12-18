import { RAW_LEXICON, type ArabicSignal } from "../../src/lib/arabic";

export type { ArabicSignal };

/**
 * Derived from the module itself rather than hard-coded, so adding a category
 * to the lexicon cannot leave the evaluation silently measuring five of six.
 */
export const SIGNALS: ArabicSignal[] = Object.keys(RAW_LEXICON) as ArabicSignal[];
