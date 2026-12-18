import { dictionaries, type Key, type Lang } from "../i18n/dictionary";
import type { HazardType } from "./types";

/** Android Expo Go often returns an empty voice list until the TTS engine is ready. */
export const VOICE_RETRY_TRIES = 5;
export const VOICE_RETRY_DELAY_MS = 400;

export interface SpeechVoice {
  language: string;
}

export function speechPhraseKey(hazard: HazardType): Key {
  return `confirm.speech.${hazard}` as Key;
}

/** Phrase for the current app language. Looked up on each speak — nothing is cached. */
export function speechPhrase(hazard: HazardType, lang: Lang): string {
  return dictionaries[lang][speechPhraseKey(hazard)];
}

/** One-tap skips the confirm screen, so its phrase must not ask the user to tap Send. */
export function oneTapSpeechPhraseKey(hazard: HazardType): Key {
  return `home.speech.${hazard}` as Key;
}

export function oneTapSpeechPhrase(hazard: HazardType, lang: Lang): string {
  return dictionaries[lang][oneTapSpeechPhraseKey(hazard)];
}

/** Missing key → ON (default). Only the stored value "0" turns it off. */
export function parseSpeakHazardSetting(value: string | null | undefined): boolean {
  return value !== "0";
}

function normalizeVoiceLanguage(code: string): string {
  return code.trim().toLowerCase().replace(/_/g, "-");
}

/**
 * Android language codes: Arabic = "ar", "ara", "ar-XX"; English = "en", "eng", "en-XX".
 */
export function voiceMatchesLanguage(voiceLanguage: string, language: Lang): boolean {
  const code = normalizeVoiceLanguage(voiceLanguage);
  const primary = code.split("-")[0] ?? "";
  if (language === "ar") return primary === "ar" || primary === "ara";
  return primary === "en" || primary === "eng";
}

export function hasVoiceForLanguage(voices: readonly SpeechVoice[], language: Lang): boolean {
  return voices.some((v) => voiceMatchesLanguage(v.language, language));
}

export function shouldSpeak(
  setting: boolean,
  voices: readonly SpeechVoice[],
  language: Lang,
): boolean {
  return setting === true && hasVoiceForLanguage(voices, language);
}

export async function waitForVoices(options: {
  getVoices: () => Promise<readonly SpeechVoice[]>;
  delay?: (ms: number) => Promise<void>;
  tries?: number;
  intervalMs?: number;
}): Promise<readonly SpeechVoice[]> {
  const tries = options.tries ?? VOICE_RETRY_TRIES;
  const intervalMs = options.intervalMs ?? VOICE_RETRY_DELAY_MS;
  const delay = options.delay ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  let last: readonly SpeechVoice[] = [];
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      last = await options.getVoices();
    } catch {
      last = [];
    }
    if (last.length > 0) return last;
    if (attempt < tries - 1) await delay(intervalMs);
  }
  return last;
}
