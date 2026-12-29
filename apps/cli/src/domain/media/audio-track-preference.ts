export type PlaybackTrackPreferences = {
  readonly audio?: string;
  readonly subtitle?: string;
  readonly quality?: string;
};

const ISO_639_ALIASES = new Map<string, string>(
  Object.entries({
    eng: "en",
    english: "en",
    jpn: "ja",
    japanese: "ja",
    spa: "es",
    spanish: "es",
    fre: "fr",
    fra: "fr",
    french: "fr",
    ger: "de",
    deu: "de",
    german: "de",
    ita: "it",
    italian: "it",
    por: "pt",
    ptb: "pt",
    portuguese: "pt",
    rus: "ru",
    russian: "ru",
    kor: "ko",
    korean: "ko",
    zho: "zh",
    chi: "zh",
    chinese: "zh",
    ara: "ar",
    arabic: "ar",
    hin: "hi",
    hindi: "hi",
    tam: "ta",
    tamil: "ta",
    tel: "te",
    telugu: "te",
    nld: "nl",
    dut: "nl",
    dutch: "nl",
    pol: "pl",
    polish: "pl",
    tur: "tr",
    turkish: "tr",
    swe: "sv",
    swedish: "sv",
    dan: "da",
    danish: "da",
    fin: "fi",
    finnish: "fi",
    nor: "no",
    norwegian: "no",
    ces: "cs",
    cze: "cs",
    czech: "cs",
    hun: "hu",
    hungarian: "hu",
    ron: "ro",
    rum: "ro",
    romanian: "ro",
    tha: "th",
    thai: "th",
    vie: "vi",
    vietnamese: "vi",
    ind: "id",
    indonesian: "id",
    heb: "he",
    hebrew: "he",
    ukr: "uk",
    ukrainian: "uk",
    ell: "el",
    gre: "el",
    greek: "el",
  }),
);

const NON_LANGUAGE_AUDIO_VALUES = new Set(["", "und", "unknown", "none", "auto", "original"]);

/**
 * Normalize a picked audio language or anime audio mode (`sub`/`dub`) to a
 * stable comparison token. Returns `undefined` for unset or generic values.
 */
export function normalizeAudioPreferenceLanguage(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim().toLowerCase();
  if (!trimmed || NON_LANGUAGE_AUDIO_VALUES.has(trimmed)) return undefined;
  if (trimmed === "sub" || trimmed === "dub") return trimmed;
  const direct = ISO_639_ALIASES.get(trimmed);
  if (direct) return direct;
  const base = trimmed.split(/[-_]/)[0] ?? trimmed;
  if (!base || NON_LANGUAGE_AUDIO_VALUES.has(base)) return undefined;
  return ISO_639_ALIASES.get(base) ?? (/^[a-z]{2,3}$/.test(base) ? base : undefined);
}

export type AudioTrackCandidateLike = {
  readonly audioLanguages?: readonly string[];
  readonly presentation?: "sub" | "dub" | "raw";
};

/**
 * Derive the session audio language token to remember when the user picks a
 * concrete stream from Tracks or cycles audio.
 */
export function audioPreferenceFromStreamCandidate(
  candidate: AudioTrackCandidateLike | undefined,
  languageHint?: string,
): string | undefined {
  const hinted = normalizeAudioPreferenceLanguage(languageHint);
  if (hinted) return hinted;
  for (const lang of candidate?.audioLanguages ?? []) {
    const normalized = normalizeAudioPreferenceLanguage(lang);
    if (normalized) return normalized;
  }
  if (candidate?.presentation === "sub" || candidate?.presentation === "dub") {
    return candidate.presentation;
  }
  return undefined;
}

/** Whether a stream candidate satisfies a remembered per-title audio choice. */
export function streamMatchesAudioPreference(
  candidate: AudioTrackCandidateLike,
  audioPreference: string | undefined,
): boolean {
  const wanted = normalizeAudioPreferenceLanguage(audioPreference);
  if (!wanted) return false;
  const languages = (candidate.audioLanguages ?? [])
    .map(normalizeAudioPreferenceLanguage)
    .filter((value): value is string => Boolean(value));

  if (wanted === "dub") {
    return candidate.presentation === "dub" || languages.includes("en");
  }
  if (wanted === "sub") {
    return candidate.presentation === "sub" || languages.includes("ja");
  }
  if (languages.includes(wanted)) return true;
  if (languages.length === 0) {
    if (wanted === "en" && candidate.presentation === "dub") return true;
    if (wanted === "ja" && candidate.presentation === "sub") return true;
  }
  return false;
}

/**
 * Narrow stream candidates to those matching the title's remembered audio
 * choice. When nothing matches, fall back quietly to the full candidate list.
 */
export function filterStreamsByAudioPreference<T extends AudioTrackCandidateLike>(
  candidates: readonly T[],
  audioPreference: string | undefined,
): readonly T[] {
  if (candidates.length === 0 || !normalizeAudioPreferenceLanguage(audioPreference)) {
    return candidates;
  }
  const matching = candidates.filter((candidate) =>
    streamMatchesAudioPreference(candidate, audioPreference),
  );
  return matching.length > 0 ? matching : candidates;
}
