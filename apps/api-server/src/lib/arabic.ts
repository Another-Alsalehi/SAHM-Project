/**
 * Lightweight keyword-based Arabic hazard-context module (proposal §3, core contribution).
 *
 * Design rules
 *  - Pure function, no I/O: it can never block or delay report delivery.
 *  - Text is normalised first (diacritics, tatweel, hamza/alef forms, ya/alef-maqsura, ta-marbuta)
 *    so "إصابة", "اصابة" and "إصابَة" all match.
 *  - A token matches a lexicon stem if, after removing one common clitic prefix
 *    (و ف ب ل ك ال وال بال فال لل كال), it equals the stem plus an allowed suffix.
 *    Whole-token matching avoids false hits such as "نار" inside "نارنج".
 *
 * ⚠ The lexicon below is a starting point and must be reviewed with the supervisor
 *   (Arabic NLP expertise) and evaluated on Kawarith — see eval/eval-arabic.ts.
 */

export type ArabicSignal = "flooding" | "fire" | "injury" | "trapped" | "danger" | "collapse";

/**
 * Exported so the evaluation baseline can score the same vocabulary without duplicating it.
 * RAW_LEXICON is FROZEN: frozen before the final evaluation; later changes are exploratory only.
 */
export const RAW_LEXICON: Record<ArabicSignal, string[]> = {
  flooding: ["غرق", "غارق", "غرقان", "فيضان", "فيضانات", "سيل", "سيول", "غمر", "تغمر", "يغمر", "غمرت", "مياه", "ماء", "وادي", "تغرق", "غرقت", "غرقوا", "يغرق", "غارقه", "سيول", "جرفت", "جرف", "طفح", "طفوح", "امطار", "أمطار", "هطول", "غزيرة", "غزيره", "ماي", "الماي", "طافح", "طافحين", "يتدفق", "تدفق", "منسوب"],
  fire: ["حريق", "حرائق", "نار", "دخان", "اشتعال", "يحترق", "احتراق", "لهب", "مشتعل", "شب", "اندلع", "اندلاع", "تحترق", "احترق", "احترقت", "دخاخين", "دخن", "شرار", "شعلة"],
  injury: ["إصابة", "إصابات", "مصاب", "مصابين", "جريح", "جرحى", "نزيف", "ينزف", "إغماء", "مغمى", "اختناق", "كسر", "وفاة", "وفيات", "متوفي", "غريق", "جثة", "جثه", "قتيل", "قتلي", "ضحايا", "ضحية", "مفقود", "مفقودين", "اغمى", "ينبض", "نبض", "جلطة", "تشنج", "حروق", "مغشيا", "اسعاف", "دهس"],
  trapped: ["محاصر", "محاصرين", "محاصرون", "عالق", "عالقين", "عالقون", "محتجز", "محتجزين", "محصور", "محصورين", "محجوز", "محجوزين", "محبوس", "محبوسين", "محشور", "محشورين", "معزول", "معزولين", "علقت", "انحصرت", "حجزنا"],
  danger: ["خطر", "خطير", "خطيرة", "طوارئ", "طارئ", "طارئة", "استغاثة", "أنقذوا", "إنقاذ", "نجدة", "انفجار", "تفجير", "كارثة", "تكفون", "دخيلكم", "ارحمونا", "لحقوا", "لحقونا", "الحقونا", "فزعة", "انقذونا", "ينقذنا", "مأزق", "ورطة", "تسرب"],
  collapse: ["انهيار", "منهار", "انهار", "انهارت", "سقوط", "سقط", "سقطت", "انزلاق", "تصدع", "هبوط", "انجراف", "تهدم", "تهدمت", "ركام", "انخسف", "تشققات", "تشقق"],
};

export function normalizeArabic(input: string): string {
  return input
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, "") // harakat / Quranic marks
    .replace(/\u0640/g, "") // tatweel
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ئ/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ة/g, "ه")
    .replace(/\u06CC/g, "ي") // Persian ya
    .replace(/\u06A9/g, "ك") // Persian kaf
    .toLowerCase();
}

const PREFIXES = ["", "ال", "و", "وال", "ف", "فال", "ب", "بال", "ل", "لل", "ك", "كال"];
const SUFFIXES = ["", "ه", "ها", "هم", "ات", "ين", "ون", "ان", "ا"];

const LEXICON: Array<{ signal: ArabicSignal; stem: string; raw: string }> = [];
for (const [signal, words] of Object.entries(RAW_LEXICON) as Array<[ArabicSignal, string[]]>) {
  for (const raw of words) LEXICON.push({ signal, stem: normalizeArabic(raw), raw });
}

function tokenize(text: string): string[] {
  return normalizeArabic(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

function tokenMatchesStem(token: string, stem: string): boolean {
  for (const prefix of PREFIXES) {
    if (!token.startsWith(prefix)) continue;
    const rest = token.slice(prefix.length);
    for (const suffix of SUFFIXES) if (rest === stem + suffix) return true;
  }
  return false;
}

export interface ArabicMatch {
  signal: ArabicSignal;
  keyword: string;
  token: string;
}

export interface ArabicAnalysis {
  /** Unique hazard-context categories found, in lexicon order. */
  signals: ArabicSignal[];
  /** Which words triggered which category (for the responder's explanation and for evaluation). */
  matches: ArabicMatch[];
  /** Lexicon hits dropped by the optional negation rule. Empty when negation is off. */
  negated: ArabicMatch[];
}

export type AnalyzeArabicOptions = {
  /**
   * Drop a lexicon match when one of the two tokens immediately before it is a
   * negator. Default OFF so existing evaluation numbers reproduce exactly.
   * Production intake (`createReport`) turns this ON.
   */
  negation?: boolean;
};

const NEGATORS = new Set(
  ["لا", "ما", "ماله", "مافي", "مافيه", "بدون", "ولا", "لم", "لن", "ليس", "غير", "عدم"].map(normalizeArabic),
);
/** Absence itself is the injury signal — do not drop these when negated. */
const NEGATION_EXEMPT = new Set(["ينبض", "نبض"].map(normalizeArabic));

const emptyAnalysis = (): ArabicAnalysis => ({ signals: [], matches: [], negated: [] });

function hasPrecedingNegator(tokens: string[], index: number): boolean {
  for (let back = 1; back <= 2; back++) {
    const prev = tokens[index - back];
    if (prev && NEGATORS.has(prev)) return true;
  }
  return false;
}

export function analyzeArabic(text: string | null | undefined, options: AnalyzeArabicOptions = {}): ArabicAnalysis {
  if (!text || !text.trim()) return emptyAnalysis();
  const tokens = tokenize(text);
  const matches: ArabicMatch[] = [];
  const negated: ArabicMatch[] = [];
  const useNegation = options.negation === true;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    for (const entry of LEXICON) {
      if (!tokenMatchesStem(token, entry.stem)) continue;
      const hit: ArabicMatch = { signal: entry.signal, keyword: entry.raw, token };
      const exempt = NEGATION_EXEMPT.has(entry.stem) || NEGATION_EXEMPT.has(normalizeArabic(entry.raw));
      if (useNegation && !exempt && hasPrecedingNegator(tokens, i)) {
        negated.push(hit);
        continue;
      }
      matches.push(hit);
    }
  }
  const signals = (Object.keys(RAW_LEXICON) as ArabicSignal[]).filter((s) => matches.some((m) => m.signal === s));
  return { signals, matches, negated };
}
