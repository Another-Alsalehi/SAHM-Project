/**
 * The weather sentence in the priority explanation.
 * Same words for every hazard type. Points are printed, not decided, here.
 * A stored level word is kept. This does not re-score the row.
 */
import { formatThousandths, rainRateThousandthsPerHour, rainWindowMinutes } from "./weatherBands";

export type WeatherLang = "en" | "ar";

export type WeatherKind = "normal" | "strong" | "severe" | "unavailable" | "nolocation" | "unrecorded";

export interface WeatherSentence {
  /** The measurement line, including the points. */
  line: string;
  /** Present for strong weather, severe weather and an unavailable feed. Never for normal weather. */
  note: string | null;
  /** How the reading is classed. The line above stays the stored wording. */
  kind: WeatherKind;
  rain: string | null;
  /** Hourly rate derived for display, in mm/h. Null when there is no rain reading. */
  rate: string | null;
  wind: string | null;
  points: number;
}

const NOTE: Record<WeatherLang, string> = {
  en: "Weather may delay responders",
  ar: "الطقس قد يؤخر المستجيبين",
};

const AR_LEVEL: Record<"normal" | "strong" | "severe", string> = {
  normal: "عادي",
  strong: "قوي",
  severe: "شديد",
};

type LevelName = "normal" | "strong" | "severe";
type Kind = LevelName | "unavailable" | "nolocation" | "legacy" | "unknown";

interface Measured {
  kind: LevelName;
  rain: string;
  wind: string;
  rate?: string;
  windowMin?: string;
}

function classify(label: string): { kind: Kind; measured?: Measured } {
  const next = /^Weather: (normal|strong|severe): ([\d.]+) mm rain \(last (\d+) min, about ([\d.]+) mm\/h\), wind ([\d.]+) km\/h$/.exec(label);
  if (next) {
    return {
      kind: next[1] as LevelName,
      measured: { kind: next[1] as LevelName, rain: next[2], windowMin: next[3], rate: next[4], wind: next[5] },
    };
  }

  const plain = /^Weather: (normal|strong|severe): ([\d.]+) mm rain, wind ([\d.]+) km\/h$/.exec(label);
  if (plain) return { kind: plain[1] as LevelName, measured: { kind: plain[1] as LevelName, rain: plain[2], wind: plain[3] } };

  const confirming = /^(Severe|Strong|Normal) weather: ([\d.]+) mm rain, ([\d.]+) km\/h wind$/.exec(label);
  if (confirming) {
    const kind = confirming[1].toLowerCase() as LevelName;
    return { kind, measured: { kind, rain: confirming[2], wind: confirming[3] } };
  }

  const delay = /^(Severe|Strong|Normal) weather \(([\d.]+) mm rain, ([\d.]+) km\/h wind\) may delay responders$/.exec(label);
  if (delay) {
    const kind = delay[1].toLowerCase() as LevelName;
    return { kind, measured: { kind, rain: delay[2], wind: delay[3] } };
  }

  if (label.startsWith("Weather feed unavailable") || label.startsWith("Weather: data unavailable")) return { kind: "unavailable" };
  if (label.startsWith("No location")) return { kind: "nolocation" };
  if (label.startsWith("Weather not a factor")) return { kind: "legacy" };
  return { kind: "unknown" };
}

function rateText(rain: string, given?: string): string {
  if (given != null) return given;
  const value = Number(rain);
  if (!Number.isFinite(value)) return "0";
  return formatThousandths(rainRateThousandthsPerHour(value));
}

function measured(row: Measured, points: number, lang: WeatherLang): string {
  const windowMin = row.windowMin ?? rainWindowMinutes();
  const rate = rateText(row.rain, row.rate);
  if (lang === "ar") {
    return `الطقس: ${AR_LEVEL[row.kind]}: ${row.rain} ملم مطر (آخر ${windowMin} دقيقة، نحو ${rate} ملم/س)، رياح ${row.wind} كم/س: +${points}`;
  }
  return `Weather: ${row.kind}: ${row.rain} mm rain (last ${windowMin} min, about ${rate} mm/h), wind ${row.wind} km/h: +${points}`;
}

function parts(
  line: string,
  note: string | null,
  kind: WeatherKind,
  points: number,
  rain: string | null = null,
  wind: string | null = null,
  rate: string | null = null,
): WeatherSentence {
  return { line, note, kind, rain, wind, rate, points };
}

/** One weather line, and the delay note when the case calls for it. */
export function weatherExplanation(label: string, points: number, lang: WeatherLang = "en"): WeatherSentence {
  const parsed = classify(label);
  if (parsed.measured) {
    const row = parsed.measured;
    const note = row.kind === "normal" ? null : NOTE[lang];
    return parts(measured(row, points, lang), note, row.kind, points, row.rain, row.wind, rateText(row.rain, row.rate));
  }
  if (parsed.kind === "unavailable") {
    return parts(
      lang === "ar" ? `الطقس: البيانات غير متاحة (احتياط): +${points}` : `Weather: data unavailable (precaution): +${points}`,
      NOTE[lang],
      "unavailable",
      points,
    );
  }
  if (parsed.kind === "nolocation") {
    return parts(
      lang === "ar" ? `لا يوجد موقع — لم يُفحص الطقس: +${points}` : `No location — weather not checked: +${points}`,
      null,
      "nolocation",
      points,
    );
  }
  // A skipped or unreadable label has no reading from the time of the report. Do not call it normal.
  return parts(
    lang === "ar" ? `الطقس: غير مسجّل لهذا البلاغ: +${points}` : `Weather: not recorded for this report: +${points}`,
    null,
    "unrecorded",
    points,
  );
}
