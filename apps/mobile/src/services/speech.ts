import * as Speech from "expo-speech";
import { waitForVoices, type SpeechVoice } from "../core/speech";
import type { Lang } from "../i18n/dictionary";

function swallow(result: unknown): void {
  if (result && typeof (result as Promise<unknown>).catch === "function") {
    void (result as Promise<unknown>).catch(() => {});
  }
}

/** Retry because Android Expo Go can return [] until the TTS engine is ready. */
export async function loadAvailableVoices(): Promise<readonly SpeechVoice[]> {
  return waitForVoices({
    getVoices: async () => {
      const voices = await Speech.getAvailableVoicesAsync();
      return voices.map((v) => ({ language: v.language ?? "" }));
    },
  });
}

export function speakText(text: string, language: Lang): void {
  try {
    swallow(Speech.stop());
    Speech.speak(text, { language: language === "ar" ? "ar" : "en" });
  } catch {
    // Missing voice or engine failure stays silent and never blocks Send.
  }
}

export function stopSpeech(): void {
  try {
    swallow(Speech.stop());
  } catch {
    // never block
  }
}
