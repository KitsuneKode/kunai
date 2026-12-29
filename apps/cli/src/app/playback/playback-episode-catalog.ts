// =============================================================================
// Provider-native episode catalog for playback
//
// Loads the provider's episode list (anime/YouTube series) with the same
// language context the resolve uses, cached per provider/title/audio for the
// phase. Failed or aborted loads are never cached.
// =============================================================================

import { animeEpisodeCatalogCacheKey } from "@/app/playback/playback-episode-picker";
import { type EpisodeCatalogLanguagePreferences } from "@/app/playback/playback-profile-context";
import type { EpisodePickerOption, ShellMode, TitleInfo } from "@/domain/types";
import type { Provider } from "@/services/providers/Provider";

/** How long to look for another source's list. Playing waits for this one. */
const BORROWED_LIST_MS = 3_000;

export async function getAnimeEpisodeOptions({
  title,
  mode,
  provider,
  others = [],
  cache,
  languages,
  signal,
}: {
  title: TitleInfo;
  mode: ShellMode;
  provider: Provider | undefined;
  /** In the user's order. One of these lists the episodes when `provider` cannot. */
  others?: readonly Provider[];
  cache: Map<string, readonly EpisodePickerOption[] | undefined>;
  languages: EpisodeCatalogLanguagePreferences;
  signal?: AbortSignal;
}): Promise<readonly EpisodePickerOption[] | undefined> {
  const cacheKey = animeEpisodeCatalogCacheKey({
    providerId: provider?.metadata.id,
    titleId: title?.id,
    audioPreference: languages.audioPreference,
  });
  if (cacheKey && cache.has(cacheKey)) {
    return cache.get(cacheKey);
  }

  const own = await loadAnimeEpisodeOptions(title, mode, provider, languages, signal);
  const result = own?.length
    ? own
    : ((await borrowEpisodeOptions(title, mode, provider, others, languages, signal)) ?? own);
  // Never cache a failed/aborted load: a cancelled resolve would otherwise
  // pin the episode picker to its 1-entry fallback for the whole session.
  if (cacheKey && result !== undefined) {
    cache.set(cacheKey, result);
  }
  return result;
}

/** Some sources play episodes and cannot list them, so the list comes from one that can. */
async function borrowEpisodeOptions(
  title: TitleInfo,
  mode: ShellMode,
  provider: Provider | undefined,
  others: readonly Provider[],
  languages: EpisodeCatalogLanguagePreferences,
  signal?: AbortSignal,
): Promise<readonly EpisodePickerOption[] | undefined> {
  if (mode !== "anime") return undefined;
  const limit = AbortSignal.timeout(BORROWED_LIST_MS);
  const until = signal ? AbortSignal.any([signal, limit]) : limit;
  for (const other of others) {
    if (until.aborted) return undefined;
    if (!other.listEpisodes || other.metadata.id === provider?.metadata.id) continue;
    const found = await loadAnimeEpisodeOptions(title, mode, other, languages, until);
    // Only the source that made an episode's own id can use it.
    if (found?.length) return found.map(({ providerEpisodeIdentity: _own, ...row }) => row);
  }
  return undefined;
}

async function loadAnimeEpisodeOptions(
  title: TitleInfo,
  mode: ShellMode,
  provider: Provider | undefined,
  languages: EpisodeCatalogLanguagePreferences,
  signal?: AbortSignal,
): Promise<readonly EpisodePickerOption[] | undefined> {
  if (
    (mode !== "anime" && mode !== "youtube") ||
    title.type !== "series" ||
    !provider?.listEpisodes
  ) {
    return undefined;
  }

  try {
    // Same language context `resolve` gets. Omitting it made AllAnime's
    // `resolveAnimeAudioIntent` fall back to sub, so dub users browsed a sub
    // episode list and then played dub — mismatched counts and labels.
    return (
      (await provider.listEpisodes(
        {
          title,
          audioPreference: languages.audioPreference,
          subtitlePreference: languages.subtitlePreference,
        },
        signal,
      )) ?? undefined
    );
  } catch {
    return undefined;
  }
}
