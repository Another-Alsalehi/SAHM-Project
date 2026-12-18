import { dictionaries, type Key } from "../i18n/dictionary";
import { HAZARDS, MAX_DESCRIPTION, type HazardType } from "./types";

/**
 * i18n keys for the optional Confirm-screen chips, grouped by hazard.
 * The visible text lives only in the dictionaries — never hardcode phrases in UI.
 */
export const PHRASE_KEYS: Record<HazardType, readonly Key[]> = {
  flood: [
    "confirm.phrase.flood.trappedWadi",
    "confirm.phrase.flood.drowning",
    "confirm.phrase.flood.flashFlood",
    "confirm.phrase.flood.onRoof",
    "confirm.phrase.flood.carSubmerged",
    "confirm.phrase.flood.waterInHouse",
    "confirm.phrase.flood.risingLevel",
    "confirm.phrase.flood.roadCovered",
    "confirm.phrase.flood.heavyRain",
  ],
  storm: [
    "confirm.phrase.storm.trapped",
    "confirm.phrase.storm.trappedByRain",
    "confirm.phrase.storm.trappedByLightning",
    "confirm.phrase.storm.rainIntensifying",
    "confirm.phrase.storm.largeHail",
    "confirm.phrase.storm.strongWinds",
    "confirm.phrase.storm.roofGone",
    "confirm.phrase.storm.downedWires",
    "confirm.phrase.storm.debris",
    "confirm.phrase.storm.fallingTrees",
    "confirm.phrase.storm.crackedHouse",
    "confirm.phrase.storm.injured",
  ],
  landslide: [
    "confirm.phrase.landslide.underRubble",
    "confirm.phrase.landslide.trapped",
    "confirm.phrase.landslide.buildingDown",
    "confirm.phrase.landslide.houseFromSlide",
    "confirm.phrase.landslide.needRescue",
    "confirm.phrase.landslide.roadCollapse",
    "confirm.phrase.landslide.soilSlide",
    "confirm.phrase.landslide.groundCracks",
    "confirm.phrase.landslide.washaway",
  ],
  fire: [
    "confirm.phrase.fire.trapped",
    "confirm.phrase.fire.childrenTrapped",
    "confirm.phrase.fire.smokeChoking",
    "confirm.phrase.fire.gasLeak",
    "confirm.phrase.fire.building",
    "confirm.phrase.fire.smoke",
    "confirm.phrase.fire.flames",
    "confirm.phrase.fire.carFire",
  ],
  medical: [
    "confirm.phrase.medical.unconscious",
    "confirm.phrase.medical.bleeding",
    "confirm.phrase.medical.choking",
    "confirm.phrase.medical.noPulse",
    "confirm.phrase.medical.chestPain",
    "confirm.phrase.medical.seizure",
    "confirm.phrase.medical.burns",
    "confirm.phrase.medical.fracture",
    "confirm.phrase.medical.ambulance",
  ],
  other: [
    "confirm.phrase.other.trapped",
    "confirm.phrase.other.explosion",
    "confirm.phrase.other.needRescue",
    "confirm.phrase.other.gasLeak",
    "confirm.phrase.other.hitByVehicle",
    "confirm.phrase.other.missing",
    "confirm.phrase.other.distress",
    "confirm.phrase.other.injured",
    "confirm.phrase.other.cyclone",
    "confirm.phrase.other.sandstorm",
    "confirm.phrase.other.flashFloods",
    "confirm.phrase.other.heavyRain",
    "confirm.phrase.other.heatwave",
    "confirm.phrase.other.highWaves",
  ],
};

export function phrasesFor(hazard: HazardType): readonly Key[] {
  return PHRASE_KEYS[hazard];
}

/** Life-threatening or immediate-danger chips get a light danger wash on the confirm screen. */
const DANGER_PHRASE_KEYS = new Set<Key>([
  "confirm.phrase.flood.trappedWadi",
  "confirm.phrase.flood.drowning",
  "confirm.phrase.flood.flashFlood",
  "confirm.phrase.flood.onRoof",
  "confirm.phrase.flood.carSubmerged",
  "confirm.phrase.storm.trapped",
  "confirm.phrase.storm.trappedByRain",
  "confirm.phrase.storm.trappedByLightning",
  "confirm.phrase.storm.largeHail",
  "confirm.phrase.storm.roofGone",
  "confirm.phrase.storm.downedWires",
  "confirm.phrase.storm.debris",
  "confirm.phrase.landslide.underRubble",
  "confirm.phrase.landslide.trapped",
  "confirm.phrase.landslide.buildingDown",
  "confirm.phrase.landslide.houseFromSlide",
  "confirm.phrase.landslide.needRescue",
  "confirm.phrase.fire.trapped",
  "confirm.phrase.fire.childrenTrapped",
  "confirm.phrase.fire.smokeChoking",
  "confirm.phrase.fire.gasLeak",
  "confirm.phrase.fire.building",
  "confirm.phrase.medical.unconscious",
  "confirm.phrase.medical.bleeding",
  "confirm.phrase.medical.choking",
  "confirm.phrase.medical.noPulse",
  "confirm.phrase.medical.chestPain",
  "confirm.phrase.medical.ambulance",
  "confirm.phrase.other.trapped",
  "confirm.phrase.other.explosion",
  "confirm.phrase.other.needRescue",
  "confirm.phrase.other.gasLeak",
  "confirm.phrase.other.hitByVehicle",
  "confirm.phrase.other.missing",
  "confirm.phrase.other.distress",
  "confirm.phrase.other.cyclone",
  "confirm.phrase.other.sandstorm",
  "confirm.phrase.other.flashFloods",
  "confirm.phrase.other.heatwave",
  "confirm.phrase.other.highWaves",
]);

export function isDangerPhrase(key: Key): boolean {
  return DANGER_PHRASE_KEYS.has(key);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Arabic comma + space, or a Latin comma in English. */
export function phraseSeparator(lang: "ar" | "en"): string {
  return lang === "en" ? ", " : "، ";
}

const PHRASE_EDGE = "[\\s،,;؛]";

/** Whole phrase only: start, middle, or end — not a substring inside another word. */
function phrasePattern(phrase: string, flags = ""): RegExp {
  const escaped = escapeRegExp(phrase);
  return new RegExp(`(?:^|${PHRASE_EDGE})${escaped}(?=${PHRASE_EDGE}|$)`, flags);
}

export function noteHasPhrase(note: string, phrase: string): boolean {
  return phrase.length > 0 && phrasePattern(phrase).test(note);
}

function tidyNote(note: string): string {
  return note
    .replace(/\s+/g, " ")
    .replace(/\s*[،,]\s*[،,]+\s*/g, (chunk) => (chunk.includes("،") ? "، " : ", "))
    .replace(/\s+([،,])/g, "$1")
    .replace(/^[،,\s]+/, "")
    .replace(/[،,\s]+$/, "")
    .trim();
}

/**
 * Tap a chip: append the phrase with a comma between sentences (no leading
 * separator on an empty note) or remove that whole phrase if it is already
 * present. Never cut a phrase to fit the cap.
 */
export function togglePhrase(
  note: string,
  phrase: string,
  maxLength = MAX_DESCRIPTION,
  separator = phraseSeparator("ar"),
): string {
  if (!phrase) return note;
  if (noteHasPhrase(note, phrase)) {
    return tidyNote(note.replace(phrasePattern(phrase, "g"), " "));
  }
  if (note.trim() === "") {
    return phrase.length <= maxLength ? phrase : note;
  }
  const trimmed = note.trimEnd();
  const next = /[،,;؛.]$/.test(trimmed) ? `${trimmed} ${phrase}` : `${trimmed}${separator}${phrase}`;
  return next.length <= maxLength ? next : note;
}

export function chipPhrases(lang: keyof typeof dictionaries = "ar"): Array<{ hazard: HazardType; key: Key; phrase: string }> {
  return HAZARDS.flatMap((hazard) =>
    PHRASE_KEYS[hazard].map((key) => ({ hazard, key, phrase: dictionaries[lang][key] })),
  );
}
