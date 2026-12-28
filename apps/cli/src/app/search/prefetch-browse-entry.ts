// =============================================================================
// prefetch-browse-entry.ts — warm what Enter on the rested row would pay.
//
// browse-shell fires this after a result has been highlighted ~500ms. The work
// mirrors the select→PlaybackPhase entry chain exactly, so pressing Enter on a
// rested row hits warm caches instead of cold network:
//
//   result ──(anime)──> mapAnimeDiscoveryResultToProviderNative
//         ──> titleInfoFromSearchResult ──> enrichSelectedTitleIdentity
//         ──> fetchTitleDetail (detail cache: poster rail, detail sheet)
//         ──> anime: provider.listEpisodes (Cloudflare-gated catalog, seconds)
//             tmdb : fetchSeriesData      (season + episode caches, incl. the
//                                        watched season for history resumes)
//
// Contract: silent (every failure is swallowed), abortable, no session-state
// writes, and never runs while offline — it exists only to make Enter fast.
// =============================================================================

import { episodeInfoFromSelection } from "@/app/bootstrap/episode-info-from-catalog";
import { titleInfoFromSearchResult } from "@/app/bootstrap/title-info";
import { mapAnimeDiscoveryResultToProviderNative } from "@/app/discover/anime-provider-mapping";
import { launchSkips } from "@/app/playback/playback-episode-marks";
import { playbackEpisodeCatalogLanguages } from "@/app/playback/playback-profile-context";
import { resolveTitleProviderPreferenceForTitle } from "@/app/playback/playback-provider-switch";
import { prepareEpisodeStream } from "@/app/playback/prepare-episode-stream";
import { chooseSearchResultTitle } from "@/app/search/browse-option-mappers";
import { enrichSelectedTitleIdentity } from "@/app/search/enrich-selected-title";
import { resolveShellModeForSearchResult } from "@/app/search/search-selection-routing";
import type { Container } from "@/container";
import { usesProviderNativeEpisodeCatalog } from "@/domain/media/provider-native-episodes";
import { providerLaneMatchesMode, resolveProviderLaneFromMetadata } from "@/domain/provider-lane";
import type { SearchResult, ShellMode, TitleInfo } from "@/domain/types";
import { fetchTitleDetail } from "@/services/catalog/TitleDetailService";
import { isFinished } from "@/services/continuation/history-progress";
import { fetchSeriesData } from "@/tmdb";
import { getYoutubeRateLimitRemainingMs } from "@kunai/providers/youtube";

export type BrowseEntryPrefetchContainer = Pick<
  Container,
  "connectivity" | "config" | "catalogIdentityService" | "providerRegistry" | "historyRepository"
> &
  Partial<Pick<Container, "playbackResolveWork" | "stateManager" | "episodeMarks">>;

/**
 * Injectable seam for tests — the codebase convention over `mock.module`,
 * whose process-wide stubs leak between suites. Defaults are the real loaders.
 */
export type BrowseEntryPrefetchLoaders = {
  readonly mapAnime: typeof mapAnimeDiscoveryResultToProviderNative;
  readonly enrich: typeof enrichSelectedTitleIdentity;
  readonly fetchDetail: typeof fetchTitleDetail;
  readonly fetchSeries: typeof fetchSeriesData;
  readonly youtubeRateLimitRemainingMs: () => number;
};

const DEFAULT_LOADERS: BrowseEntryPrefetchLoaders = {
  mapAnime: mapAnimeDiscoveryResultToProviderNative,
  enrich: enrichSelectedTitleIdentity,
  fetchDetail: fetchTitleDetail,
  fetchSeries: fetchSeriesData,
  youtubeRateLimitRemainingMs: getYoutubeRateLimitRemainingMs,
};

/**
 * Prefetch the select-path work for one rested result. Callers dedupe per
 * result id before calling; the returned promise resolves when the warm is
 * done and never rejects — fire and forget.
 */
export async function prefetchBrowseEntrySelection(args: {
  readonly container: BrowseEntryPrefetchContainer;
  readonly result: SearchResult;
  /** Session mode at fire time — the same fallback Enter's routing uses. */
  readonly fallbackMode: ShellMode;
  /** Session provider — the same id Enter's anime mapping routes through. */
  readonly providerId: string;
  readonly signal: AbortSignal;
  /** Shared session dedupe for the provider-native episode catalog fetch. */
  readonly warmedAnimeEpisodeCaches: Set<string>;
  readonly loaders?: Partial<BrowseEntryPrefetchLoaders>;
}): Promise<void> {
  const { container, result, signal } = args;
  if (signal.aborted || !container.connectivity.isOnline()) return;

  const loaders: BrowseEntryPrefetchLoaders = { ...DEFAULT_LOADERS, ...args.loaders };

  const selectionMode = resolveShellModeForSearchResult(result, args.fallbackMode);
  if (selectionMode === "youtube") {
    // Only playable single-video/Short rows go straight into playback on Enter;
    // channels, playlists, premieres, paid videos, and rate-limited sessions stay untouched.
    if (
      result.resultKind === "channel" ||
      result.resultKind === "playlist" ||
      result.liveStatus === "upcoming" ||
      result.paid === true ||
      loaders.youtubeRateLimitRemainingMs() > 0 ||
      !container.playbackResolveWork ||
      !container.stateManager
    ) {
      return;
    }
    const { playbackResolveWork, stateManager } = container;
    await prepareEpisodeStream(
      { ...container, playbackResolveWork, stateManager },
      {
        title: titleInfoFromSearchResult(result, result.title),
        episode: { season: 1, episode: 1 },
        mode: "youtube",
        providerId: "youtube",
        signal,
      },
    );
    return;
  }

  try {
    const selected =
      selectionMode === "anime"
        ? await loaders.mapAnime(result, {
            mode: selectionMode,
            providerId: args.providerId,
            animeLanguageProfile: container.config.animeLanguageProfile,
            providerRegistry: container.providerRegistry,
            signal,
          })
        : result;
    if (signal.aborted) return;

    const title = await loaders.enrich(
      container.catalogIdentityService,
      titleInfoFromSearchResult(
        selected,
        chooseSearchResultTitle(selected, container.config.animeTitlePreference),
      ),
      selectionMode,
      signal,
    );
    if (signal.aborted) return;

    const isAnime = selectionMode === "anime" || title.isAnime === true;
    const { playbackResolveWork, stateManager } = container;
    const sessionProviderId = (anime: boolean) =>
      selectionMode === args.fallbackMode
        ? args.providerId
        : (container.providerRegistry.getDefault(anime)?.metadata.id ?? args.providerId);
    const tasks: Promise<unknown>[] = [
      loaders.fetchDetail(title.id, title.type, signal, {
        externalIds: title.externalIds,
        isAnime,
      }),
    ];

    if (title.type === "series") {
      if (usesProviderNativeEpisodeCatalog(selectionMode, title.id)) {
        // Same provider + language context PlaybackPhase's episode catalog
        // reads, so the warmed entry is the one Enter reuses. The shared
        // dedupe set records raw result ids (the top-result warm) and enriched
        // title ids (this path) — check both before re-paying the gated fetch.
        const provider = container.providerRegistry.getDefault(true);
        const alreadyWarmed =
          args.warmedAnimeEpisodeCaches.has(title.id) ||
          args.warmedAnimeEpisodeCaches.has(result.id);
        if (provider?.listEpisodes && !alreadyWarmed) {
          args.warmedAnimeEpisodeCaches.add(title.id);
          args.warmedAnimeEpisodeCaches.add(result.id);
          tasks.push(
            provider.listEpisodes(
              {
                title,
                audioPreference: container.config.animeLanguageProfile.audio,
                subtitlePreference: container.config.animeLanguageProfile.subtitle,
              },
              signal,
            ),
          );
        }
      } else {
        // fetchSeriesData warms both the season list (the seasonCount gate
        // Enter always pays) and the watched season's episode rows (what a
        // finished history's next-episode resolution reads).
        const historySeason = container.historyRepository.getLatestForTitleIdentity({
          id: title.id,
          kind: isAnime ? "anime" : "series",
          externalIds: title.externalIds,
        })?.season;
        tasks.push(loaders.fetchSeries(title.id, historySeason));
      }
    } else if (title.type === "movie" && !isAnime && playbackResolveWork && stateManager) {
      // Movies go straight from Enter to playback with no episode picker in
      // between, so the stream itself can be ready when Enter lands.
      tasks.push(
        prepareEpisodeStream(
          { ...container, playbackResolveWork, stateManager },
          {
            title,
            episode: { season: 1, episode: 1 },
            mode: selectionMode,
            providerId: sessionProviderId(false),
            signal,
          },
        ),
      );
    }

    await Promise.allSettled(tasks);

    if (title.type === "series" && playbackResolveWork && stateManager && !signal.aborted) {
      await prepareNextToWatch({
        container: { ...container, playbackResolveWork, stateManager },
        title,
        isAnime,
        mode: selectionMode,
        providerId: sessionProviderId(isAnime),
        signal,
      });
    }
  } catch {
    // A prefetch exists to make Enter fast — every failure is silent and the
    // real path retries what it still needs.
  }
}

/**
 * A series with saved progress plays straight from Enter: the episode left
 * unfinished, or the one after a finished one. That stream can be ready too.
 */
async function prepareNextToWatch(args: {
  readonly container: BrowseEntryPrefetchContainer &
    Pick<Container, "playbackResolveWork" | "stateManager">;
  readonly title: TitleInfo;
  readonly isAnime: boolean;
  readonly mode: ShellMode;
  readonly providerId: string;
  readonly signal: AbortSignal;
}): Promise<void> {
  const { container, title, mode, signal } = args;
  const history = container.historyRepository.getLatestForTitleIdentity({
    id: title.id,
    kind: args.isAnime ? "anime" : "series",
    externalIds: title.externalIds,
  });
  if (!history) return;
  const finished = isFinished(history);
  if (!finished && !(history.positionSeconds > 0)) return;

  const preferredId = resolveTitleProviderPreferenceForTitle(
    container.config.getRaw(),
    title,
    mode,
  );
  const preferred = preferredId ? container.providerRegistry.get(preferredId) : undefined;
  const provider =
    preferred && providerLaneMatchesMode(resolveProviderLaneFromMetadata(preferred.metadata), mode)
      ? preferred
      : container.providerRegistry.get(args.providerId);
  if (!provider) return;

  const native = usesProviderNativeEpisodeCatalog(mode, title.id);
  const animeEpisodes = native
    ? ((await provider.listEpisodes?.(
        {
          title,
          ...playbackEpisodeCatalogLanguages({ mode, title, config: container.config }),
        },
        signal,
      )) ?? undefined)
    : undefined;
  const { episodeMarks } = container;
  const watched = history.episode ?? history.absoluteEpisode;
  const at = finished
    ? await (
        await import("@/session-flow")
      ).resolveNextHistoryEpisode({
        currentId: title.id,
        isAnime: native,
        history,
        animeEpisodeCount: title.episodeCount,
        animeEpisodes,
        applySkips: episodeMarks
          ? launchSkips({ ...container, episodeMarks }, title, animeEpisodes).apply
          : undefined,
      })
    : watched !== undefined
      ? { season: native ? 1 : (history.season ?? 1), episode: watched }
      : null;
  if (!at || signal.aborted) return;
  await prepareEpisodeStream(container, {
    title,
    episode: episodeInfoFromSelection({
      season: at.season,
      episode: at.episode,
      isAnime: native,
      titleId: title.id,
      animeEpisodes,
    }),
    mode,
    providerId: provider.metadata.id,
    signal,
  });
}

/** Prepares a row once. One that was left before it was ready may be prepared again. */
export function prefetchRestedRow(
  prepared: Set<string>,
  args: Parameters<typeof prefetchBrowseEntrySelection>[0],
): void {
  const { result, signal } = args;
  if (prepared.has(result.id)) return;
  prepared.add(result.id);
  const leave = () => prepared.delete(result.id);
  signal.addEventListener("abort", leave, { once: true });
  void prefetchBrowseEntrySelection(args).finally(() => signal.removeEventListener("abort", leave));
}
