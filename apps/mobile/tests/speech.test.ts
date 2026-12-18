import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  oneTapSpeechPhrase,
  parseSpeakHazardSetting,
  shouldSpeak,
  speechPhrase,
  speechPhraseKey,
  voiceMatchesLanguage,
  waitForVoices,
  VOICE_RETRY_DELAY_MS,
  VOICE_RETRY_TRIES,
} from "../src/core/speech";
import { HAZARDS } from "../src/core/types";
import { dictionaries } from "../src/i18n/dictionary";

describe("confirm speech phrases", () => {
  it("has a phrase for every hazard in both languages", () => {
    for (const hazard of HAZARDS) {
      const key = speechPhraseKey(hazard);
      const en = dictionaries.en[key];
      const ar = dictionaries.ar[key];
      assert.ok(en.length > 0, `en ${key}`);
      assert.ok(ar.length > 0, `ar ${key}`);
      assert.ok(en.startsWith(dictionaries.en[`hazard.${hazard}`]), `en ${hazard} matches hazard label`);
      assert.ok(ar.startsWith(dictionaries.ar[`hazard.${hazard}`]), `ar ${hazard} matches hazard label`);
      assert.match(en, /Tap Send to report\.$/);
      assert.match(ar, /اضغط إرسال للإبلاغ\.$/);
    }
  });

  it("uses the current language (no cached phrase)", () => {
    assert.equal(speechPhrase("flood", "en"), "Flood. Tap Send to report.");
    assert.equal(speechPhrase("flood", "ar"), "فيضان. اضغط إرسال للإبلاغ.");
    assert.equal(speechPhrase("medical", "en"), "Medical emergency. Tap Send to report.");
    assert.equal(speechPhrase("medical", "ar"), "حالة طبية طارئة. اضغط إرسال للإبلاغ.");
  });
});

describe("one-tap speech phrases", () => {
  it("names every hazard in both languages and says the report is going out, never asks for Send", () => {
    for (const hazard of HAZARDS) {
      for (const lang of ["en", "ar"] as const) {
        const phrase = oneTapSpeechPhrase(hazard, lang);
        assert.ok(phrase.startsWith(dictionaries[lang][`hazard.${hazard}`]), `${lang} ${hazard} matches hazard label`);
        assert.notEqual(phrase, speechPhrase(hazard, lang), `${lang} ${hazard} differs from the confirm phrase`);
      }
      assert.match(oneTapSpeechPhrase(hazard, "en"), /Sending your report\.$/);
      assert.match(oneTapSpeechPhrase(hazard, "ar"), /جارٍ إرسال بلاغك\.$/);
      assert.doesNotMatch(oneTapSpeechPhrase(hazard, "en"), /Tap Send/);
      assert.doesNotMatch(oneTapSpeechPhrase(hazard, "ar"), /اضغط إرسال/);
    }
  });
});

describe("shouldSpeak", () => {
  const arVoice = [{ language: "ar-SA" }];
  const enVoice = [{ language: "en-US" }];

  it("is false when the setting is off, even if a voice exists", () => {
    assert.equal(shouldSpeak(false, arVoice, "ar"), false);
    assert.equal(shouldSpeak(false, enVoice, "en"), false);
  });

  it("is false when no voice exists for the current language", () => {
    assert.equal(shouldSpeak(true, [], "ar"), false);
    assert.equal(shouldSpeak(true, enVoice, "ar"), false);
    assert.equal(shouldSpeak(true, arVoice, "en"), false);
    assert.equal(shouldSpeak(true, [{ language: "fr-FR" }], "en"), false);
  });

  it("is true when the setting is on and a matching voice exists", () => {
    assert.equal(shouldSpeak(true, arVoice, "ar"), true);
    assert.equal(shouldSpeak(true, enVoice, "en"), true);
  });
});

describe("voice matching", () => {
  it("accepts Android Arabic codes ar, ara, and ar-XX", () => {
    for (const code of ["ar", "ara", "ar-SA", "ar-EG", "AR", "AR-SA", "ar_SA"]) {
      assert.equal(voiceMatchesLanguage(code, "ar"), true, code);
    }
    for (const code of ["en", "eng", "en-US", "fr", "fr-FR", ""]) {
      assert.equal(voiceMatchesLanguage(code, "ar"), false, code);
    }
  });

  it("accepts Android English codes en, eng, and en-XX", () => {
    for (const code of ["en", "eng", "en-US", "en-GB", "EN", "en_US"]) {
      assert.equal(voiceMatchesLanguage(code, "en"), true, code);
    }
    for (const code of ["ar", "ara", "ar-SA", "fr-FR", ""]) {
      assert.equal(voiceMatchesLanguage(code, "en"), false, code);
    }
  });
});

describe("voice list retry (Android empty list)", () => {
  it("stops as soon as voices appear", async () => {
    let calls = 0;
    const delays: number[] = [];
    const voices = await waitForVoices({
      getVoices: async () => {
        calls += 1;
        return calls === 1 ? [] : [{ language: "ar-SA" }];
      },
      delay: async (ms) => {
        delays.push(ms);
      },
      tries: VOICE_RETRY_TRIES,
      intervalMs: VOICE_RETRY_DELAY_MS,
    });
    assert.equal(calls, 2);
    assert.deepEqual(delays, [VOICE_RETRY_DELAY_MS]);
    assert.equal(voices.length, 1);
  });

  it("gives up after the last try", async () => {
    let calls = 0;
    const delays: number[] = [];
    const voices = await waitForVoices({
      getVoices: async () => {
        calls += 1;
        return [];
      },
      delay: async (ms) => {
        delays.push(ms);
      },
      tries: VOICE_RETRY_TRIES,
      intervalMs: VOICE_RETRY_DELAY_MS,
    });
    assert.equal(calls, VOICE_RETRY_TRIES);
    assert.equal(delays.length, VOICE_RETRY_TRIES - 1);
    assert.deepEqual(delays, Array(VOICE_RETRY_TRIES - 1).fill(VOICE_RETRY_DELAY_MS));
    assert.deepEqual(voices, []);
  });
});

describe("speakHazard setting", () => {
  it("defaults ON; only the stored value 0 turns it off", () => {
    assert.equal(parseSpeakHazardSetting(null), true);
    assert.equal(parseSpeakHazardSetting(undefined), true);
    assert.equal(parseSpeakHazardSetting("1"), true);
    assert.equal(parseSpeakHazardSetting("0"), false);
  });
});
