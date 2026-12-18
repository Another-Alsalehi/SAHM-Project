/** Left-to-right isolate — keeps "+45" and "30.09 km" from flipping in RTL runs. */
export const LRI = "\u2066";
/** First-strong isolate — lets a facility name or citizen note keep its own direction. */
export const FSI = "\u2068";
/** Pop directional isolate. */
export const PDI = "\u2069";

/** Strip bidi isolates so tests can check the visible characters. */
export function stripBidiIsolates(text: string): string {
  return text.replace(/[\u2066\u2067\u2068\u2069]/g, "");
}

export function pdfLtrIsolate(text: string): string {
  return `${LRI}${text}${PDI}`;
}

/** Isolate a name or note so neighbouring numbers/units stay in place. */
export function pdfAutoIsolate(text: string): string {
  return `${FSI}${text}${PDI}`;
}

/**
 * Signed breakdown points for the PDF.
 * English stays "+45" (or "0" when the component is zero). Arabic wraps the same characters in an LTR isolate so the plus stays before the digits.
 */
export function pdfSignedPoints(points: number, dir: "rtl" | "ltr"): string {
  const body = points ? `+${points}` : "0";
  return dir === "rtl" ? pdfLtrIsolate(body) : body;
}

/** Always includes the plus, including "+0" on the weather line. */
export function pdfPlusPoints(points: number, dir: "rtl" | "ltr"): string {
  const body = `+${points}`;
  return dir === "rtl" ? pdfLtrIsolate(body) : body;
}

/** Header score, always "87 / 100" with the slash in LTR order. */
export function pdfScoreOutOf(score: number, dir: "rtl" | "ltr"): string {
  const body = `${score} / 100`;
  return dir === "rtl" ? pdfLtrIsolate(body) : body;
}

/** Percent values such as "12%" so the percent sign cannot move in Arabic. */
export function pdfPercent(n: number, dir: "rtl" | "ltr"): string {
  const body = `${n}%`;
  return dir === "rtl" ? pdfLtrIsolate(body) : body;
}

/** Distance + unit for the PDF. Arabic uses كم; English keeps km. */
export function pdfDistanceUnit(km: number, dir: "rtl" | "ltr"): string {
  const n = Number.isFinite(km) ? km : 0;
  const unit = dir === "rtl" ? "كم" : "km";
  return pdfLtrIsolate(`${n} ${unit}`);
}

/**
 * Value after "Nearest facility ·" / "أقرب مرفق ·".
 * The facility name is auto-isolated; the distance and unit stay together after it.
 */
export function pdfFacilityValue(name: string, km: number, dir: "rtl" | "ltr"): string {
  return `${pdfAutoIsolate(name)} · ${pdfDistanceUnit(km, dir)}`;
}

/** Weather summary without the trailing signed points. */
export function pdfWeatherLead(parts: {
  weatherLabel: string;
  kindLabel: string;
  rainWind?: string | null;
}): string {
  if (parts.rainWind) {
    return `${parts.weatherLabel} · ${parts.kindLabel} · ${parts.rainWind}`;
  }
  return `${parts.weatherLabel} · ${parts.kindLabel}`;
}

/** Weather summary line, including the trailing signed points. */
export function pdfWeatherLine(parts: {
  weatherLabel: string;
  kindLabel: string;
  rainWind?: string | null;
  points: number;
  dir: "rtl" | "ltr";
}): string {
  const signed = pdfPlusPoints(parts.points, parts.dir);
  return `${pdfWeatherLead(parts)} · ${signed}`;
}

/** Citizen note (or the empty-note placeholder) isolated from surrounding layout. */
export function pdfNoteText(note: string): string {
  return pdfAutoIsolate(note);
}
