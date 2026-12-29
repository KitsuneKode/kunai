import { describe, expect, test } from "bun:test";

import {
  audioPreferenceFromStreamCandidate,
  filterStreamsByAudioPreference,
  normalizeAudioPreferenceLanguage,
  streamMatchesAudioPreference,
} from "@/domain/media/audio-track-preference";

describe("audio-track-preference", () => {
  test("normalizes ISO-639-1, ISO-639-2, BCP-47, and anime audio modes", () => {
    expect(normalizeAudioPreferenceLanguage("fr")).toBe("fr");
    expect(normalizeAudioPreferenceLanguage("fr-FR")).toBe("fr");
    expect(normalizeAudioPreferenceLanguage("fre")).toBe("fr");
    expect(normalizeAudioPreferenceLanguage("fra")).toBe("fr");
    expect(normalizeAudioPreferenceLanguage("Japanese")).toBe("ja");
    expect(normalizeAudioPreferenceLanguage("dub")).toBe("dub");
    expect(normalizeAudioPreferenceLanguage("sub")).toBe("sub");
    expect(normalizeAudioPreferenceLanguage("original")).toBeUndefined();
    expect(normalizeAudioPreferenceLanguage("und")).toBeUndefined();
    expect(normalizeAudioPreferenceLanguage("")).toBeUndefined();
  });

  test("derives remembered audio token from language hint, audioLanguages, or presentation", () => {
    expect(
      audioPreferenceFromStreamCandidate({ audioLanguages: ["en"], presentation: "dub" }, "fre"),
    ).toBe("fr");
    expect(audioPreferenceFromStreamCandidate({ audioLanguages: ["es-419"] })).toBe("es");
    expect(audioPreferenceFromStreamCandidate({ presentation: "dub" })).toBe("dub");
    expect(audioPreferenceFromStreamCandidate({ presentation: "raw" })).toBeUndefined();
  });

  test("matches streams by language and falls back quietly when no stream matches", () => {
    const en = { id: "s-en", audioLanguages: ["en"], qualityRank: 1080 };
    const fr = { id: "s-fr", audioLanguages: ["fra"], qualityRank: 720 };
    const de = { id: "s-de", audioLanguages: ["de-DE"], qualityRank: 1080 };

    expect(streamMatchesAudioPreference(fr, "fr")).toBe(true);
    expect(streamMatchesAudioPreference(en, "fr")).toBe(false);
    expect(filterStreamsByAudioPreference([en, fr, de], "fr")).toEqual([fr]);
    // No Spanish track available -> quiet fallback to full candidate list.
    expect(filterStreamsByAudioPreference([en, fr, de], "es")).toEqual([en, fr, de]);
    expect(filterStreamsByAudioPreference([en, fr, de], "original")).toEqual([en, fr, de]);
  });
});
