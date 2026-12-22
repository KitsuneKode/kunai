// "Original" audio is not a language, and a playlist rarely says which of its
// tracks is the original: a Spanish series can mark its English dub as the
// default. The catalog knows, so the player can be asked for Spanish by name.

import { resolveProvenNumericTmdbId } from "@/domain/catalog/tmdb-identity";
import type { TitleInfo } from "@/domain/types";
import { resolveOriginalLanguage } from "@/tmdb";

/** The language is nearly always known by now; a slow catalog must not hold up a film. */
const LAST_WAIT_MS = 700;

type OriginalAudioInput = {
  readonly mode: string;
  readonly title: TitleInfo;
  readonly audioPreference: string;
};

type LookUp = typeof resolveOriginalLanguage;

function lookUpFor(input: OriginalAudioInput, lookUp: LookUp): Promise<string | null> | null {
  if (input.mode !== "series" || input.audioPreference !== "original") return null;
  const tmdbId = resolveProvenNumericTmdbId(input.title, "series");
  return tmdbId ? lookUp(input.title.type === "movie" ? "movie" : "tv", tmdbId) : null;
}

/** Start the lookup while a stream is still being found, so playing waits for nothing. */
export function warmOriginalAudio(
  input: OriginalAudioInput,
  lookUp: LookUp = resolveOriginalLanguage,
): void {
  void lookUpFor(input, lookUp);
}

/** What to ask the player for: the original language by name when the catalog knows it. */
export async function playerAudioPreference(
  input: OriginalAudioInput,
  lookUp: LookUp = resolveOriginalLanguage,
  waitMs = LAST_WAIT_MS,
): Promise<string> {
  const language = lookUpFor(input, lookUp);
  if (!language) return input.audioPreference;
  const { promise: gaveUp, resolve } = Promise.withResolvers<null>();
  const timer = setTimeout(resolve, waitMs, null);
  try {
    return (await Promise.race([language, gaveUp])) ?? input.audioPreference;
  } finally {
    clearTimeout(timer);
  }
}
