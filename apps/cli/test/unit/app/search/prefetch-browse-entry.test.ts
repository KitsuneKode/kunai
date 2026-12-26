// =============================================================================
// prefetch-browse-entry.test.ts — the dwell prefetch gating contract.
//
// The seam exists to make Enter cheap; it must never pay work Enter wouldn't,
// never touch the network offline, and never surface a failure. Loaders are
// injected (codebase convention over mock.module) so no real fetch can run.
// =============================================================================

import { describe, expect, test } from "bun:test";

import {
  prefetchBrowseEntrySelection,
  type BrowseEntryPrefetchContainer,
  type BrowseEntryPrefetchLoaders,
} from "@/app/search/prefetch-browse-entry";
import type { SearchResult, TitleInfo } from "@/domain/types";
import type { HistoryProgress } from "@kunai/storage";
import type { ProviderEpisodeOption } from "@kunai/types";

function searchResult(overrides: Partial<SearchResult> = {}): SearchResult {
  return {
    id: "tmdb:42",
    type: "series",
    title: "Example Show",
    year: "2024",
    overview: "",
    posterPath: null,
    ...overrides,
  };
}

type StreamPrefetchFn = NonNullable<
  BrowseEntryPrefetchContainer["playbackResolveWork"]
>["prefetch"];
type StreamPrefetchInput = Parameters<StreamPrefetchFn>[0];
type StreamPrefetchRequest = Parameters<StreamPrefetchFn>[1];

function makeContainer(args: {
  readonly online?: boolean;
  readonly historySeason?: number;
  readonly history?: Partial<HistoryProgress>;
  readonly onListEpisodes?: (title: TitleInfo) => Promise<readonly ProviderEpisodeOption[] | null>;
  readonly onPrefetchStream?: (
    input: StreamPrefetchInput,
    request: StreamPrefetchRequest,
  ) => Promise<null>;
}): BrowseEntryPrefetchContainer {
  const listCalls: TitleInfo[] = [];
  const onListEpisodes = args.onListEpisodes;
  const provider = {
    metadata: { id: "allanime", mediaKinds: ["series", "anime"] },
    listEpisodes: onListEpisodes
      ? async ({ title }: { title: TitleInfo }) => {
          listCalls.push(title);
          return onListEpisodes(title);
        }
      : undefined,
  };
  const rawConfig = {
    animeLanguageProfile: { audio: "ja", subtitle: "en", quality: "1080p" },
    seriesLanguageProfile: { audio: "en", subtitle: "en", quality: "1080p" },
    movieLanguageProfile: { audio: "en", subtitle: "en", quality: "1080p" },
    youtubeLanguageProfile: { audio: "en", subtitle: "en", quality: "1080p" },
    titleProviderPreferences: {},
  };
  // SAFETY: deliberately partial stub — prefetch reads only the members
  // defined here; the rest of the container is unused in these tests.
  return {
    connectivity: { isOnline: () => args.online !== false },
    config: {
      animeLanguageProfile: rawConfig.animeLanguageProfile,
      animeTitlePreference: "provider",
      startupPriority: "balanced",
      recoveryMode: "guided",
      getRaw: () => rawConfig,
    },
    catalogIdentityService: { enrich: async () => ({}) },
    providerRegistry: {
      getDefault: () => provider,
      get: () => provider,
    },
    historyRepository: {
      getLatestForTitleIdentity: () =>
        args.history ??
        (args.historySeason !== undefined ? { season: args.historySeason } : undefined),
    },
    stateManager: { getState: () => ({ currentTitle: null }) },
    playbackResolveWork: args.onPrefetchStream ? { prefetch: args.onPrefetchStream } : undefined,
  } as never;
}

function noopLoaders() {
  type PrefetchCalls = {
    mapAnime: number;
    enrich: number;
    fetchDetail: { id: string; type: string }[];
    fetchSeries: { id: string; season?: number }[];
  };
  const calls: PrefetchCalls = {
    mapAnime: 0,
    enrich: 0,
    fetchDetail: [],
    fetchSeries: [],
  };
  return {
    calls,
    // SAFETY: call-counting stubs — each loader is cast to the real
    // signature via `never` so the stubs stay minimal; the prefetch path
    // only checks they ran.
    loaders: {
      mapAnime: (async (result: SearchResult) => {
        calls.mapAnime += 1;
        return result;
      }) as never,
      enrich: (async (
        _svc: Parameters<BrowseEntryPrefetchLoaders["enrich"]>[0],
        title: TitleInfo,
      ) => {
        calls.enrich += 1;
        return title;
      }) as never,
      fetchDetail: (async (id: string, type: "movie" | "series") => {
        calls.fetchDetail.push({ id, type });
        return {};
      }) as never,
      fetchSeries: (async (id: string, season?: number) => {
        calls.fetchSeries.push({ id, season });
        return { seasons: [1], episodes: [] };
      }) as never,
      youtubeRateLimitRemainingMs: () => 0,
    },
  };
}

const signal = () => new AbortController().signal;

describe("prefetchBrowseEntrySelection", () => {
  test("offline is a hard no-op — prefetch exists to make Enter fast, not to pay anyway", async () => {
    const { calls, loaders } = noopLoaders();
    await prefetchBrowseEntrySelection({
      container: makeContainer({ online: false }),
      result: searchResult(),
      fallbackMode: "series",
      providerId: "vidking",
      signal: signal(),
      warmedAnimeEpisodeCaches: new Set(),
      loaders,
    });
    expect(calls.mapAnime).toBe(0);
    expect(calls.enrich).toBe(0);
    expect(calls.fetchDetail).toHaveLength(0);
  });

  test("youtube video and Short rows warm playback resolve on dwell without catalog calls", async () => {
    const { calls, loaders } = noopLoaders();
    const streamPrefetches: { input: StreamPrefetchInput; lane: string }[] = [];
    const controller = new AbortController();
    await prefetchBrowseEntrySelection({
      container: makeContainer({
        onPrefetchStream: async (input, request) => {
          streamPrefetches.push({ input, lane: request.budgetLane });
          return null;
        },
      }),
      result: searchResult({
        id: "youtube:dQw4w9WgXcQ",
        type: "movie",
        title: "Example Video",
        resultKind: "video",
        externalIds: { youtubeId: "dQw4w9WgXcQ" },
      }),
      fallbackMode: "youtube",
      providerId: "youtube",
      signal: controller.signal,
      warmedAnimeEpisodeCaches: new Set(),
      loaders,
    });
    expect(calls.enrich).toBe(0);
    expect(calls.fetchDetail).toHaveLength(0);
    expect(streamPrefetches).toHaveLength(1);
    expect(streamPrefetches[0]?.lane).toBe("background");
    expect(streamPrefetches[0]?.input).toMatchObject({
      episode: { season: 1, episode: 1 },
      mode: "youtube",
      providerId: "youtube",
      audioPreference: "en",
      subtitlePreference: "en",
      qualityPreference: "1080p",
      signal: controller.signal,
    });
  });

  test("track choices made for another title are left out of the preparation", async () => {
    const audioFor = async (currentTitleId: string) => {
      const inputs: StreamPrefetchInput[] = [];
      await prefetchBrowseEntrySelection({
        container: {
          ...makeContainer({
            onPrefetchStream: async (input) => {
              inputs.push(input);
              return null;
            },
          }),
          // SAFETY: only these two parts of the state are read.
          stateManager: {
            getState: () => ({
              currentTitle: { id: currentTitleId },
              playbackTrackPreferences: { audio: "fr" },
            }),
          } as never,
        },
        result: searchResult({ id: "youtube:dQw4w9WgXcQ", type: "movie", resultKind: "video" }),
        fallbackMode: "youtube",
        providerId: "youtube",
        signal: signal(),
        warmedAnimeEpisodeCaches: new Set(),
        loaders: noopLoaders().loaders,
      });
      return inputs[0]?.audioPreference;
    };
    expect(await audioFor("youtube:another")).toBe("en");
    expect(await audioFor("youtube:dQw4w9WgXcQ")).toBe("fr");
  });

  test("youtube channels, playlists, premieres, paid videos, and rate-limited sessions skip dwell prefetch", async () => {
    const { loaders } = noopLoaders();
    let prefetches = 0;
    const container = makeContainer({
      onPrefetchStream: async () => {
        prefetches += 1;
        return null;
      },
    });
    const skipped: Partial<SearchResult>[] = [
      { id: "youtube:channel:UC123", resultKind: "channel" },
      { id: "youtube:playlist:PL123", resultKind: "playlist" },
      { id: "youtube:abc", resultKind: "video", liveStatus: "upcoming" },
      { id: "youtube:def", resultKind: "video", paid: true },
    ];
    for (const entry of skipped) {
      await prefetchBrowseEntrySelection({
        container,
        result: searchResult(entry),
        fallbackMode: "youtube",
        providerId: "youtube",
        signal: signal(),
        warmedAnimeEpisodeCaches: new Set(),
        loaders,
      });
    }
    await prefetchBrowseEntrySelection({
      container,
      result: searchResult({ id: "youtube:ghi", resultKind: "video" }),
      fallbackMode: "youtube",
      providerId: "youtube",
      signal: signal(),
      warmedAnimeEpisodeCaches: new Set(),
      loaders: { ...loaders, youtubeRateLimitRemainingMs: () => 5_000 },
    });
    expect(prefetches).toBe(0);
  });

  test("an already-aborted signal exits before any work", async () => {
    const { calls, loaders } = noopLoaders();
    const controller = new AbortController();
    controller.abort();
    await prefetchBrowseEntrySelection({
      container: makeContainer({}),
      result: searchResult(),
      fallbackMode: "series",
      providerId: "vidking",
      signal: controller.signal,
      warmedAnimeEpisodeCaches: new Set(),
      loaders,
    });
    expect(calls.enrich).toBe(0);
  });

  test("tmdb series warms detail + the watched season's episode rows", async () => {
    const { calls, loaders } = noopLoaders();
    await prefetchBrowseEntrySelection({
      container: makeContainer({ historySeason: 3 }),
      result: searchResult(),
      fallbackMode: "series",
      providerId: "vidking",
      signal: signal(),
      warmedAnimeEpisodeCaches: new Set(),
      loaders,
    });
    expect(calls.enrich).toBe(1);
    expect(calls.fetchDetail).toEqual([{ id: "tmdb:42", type: "series" }]);
    // The watched season, not blindly S1 — the finished→next resolution reads it.
    expect(calls.fetchSeries).toEqual([{ id: "tmdb:42", season: 3 }]);
    expect(calls.mapAnime).toBe(0);
  });

  test("movies warm detail and background stream cache — no season/episode axis exists", async () => {
    const { calls, loaders } = noopLoaders();
    const streamPrefetches: { input: StreamPrefetchInput; lane: string }[] = [];
    const controller = new AbortController();
    await prefetchBrowseEntrySelection({
      container: makeContainer({
        onPrefetchStream: async (input, request) => {
          streamPrefetches.push({ input, lane: request.budgetLane });
          return null;
        },
      }),
      result: searchResult({ type: "movie" }),
      fallbackMode: "series",
      providerId: "vidlink",
      signal: controller.signal,
      warmedAnimeEpisodeCaches: new Set(),
      loaders,
    });
    expect(calls.fetchDetail).toEqual([{ id: "tmdb:42", type: "movie" }]);
    expect(calls.fetchSeries).toHaveLength(0);
    expect(streamPrefetches).toHaveLength(1);
    expect(streamPrefetches[0]?.lane).toBe("background");
    expect(streamPrefetches[0]?.input).toMatchObject({
      episode: { season: 1, episode: 1 },
      mode: "series",
      providerId: "vidlink",
      audioPreference: "en",
      subtitlePreference: "en",
      qualityPreference: "1080p",
      signal: controller.signal,
    });
  });

  test("series and anime movies do not trigger speculative TMDB movie stream prefetch", async () => {
    const { loaders } = noopLoaders();
    let prefetches = 0;
    const container = makeContainer({
      onPrefetchStream: async () => {
        prefetches += 1;
        return null;
      },
    });
    await prefetchBrowseEntrySelection({
      container,
      result: searchResult({ type: "series" }),
      fallbackMode: "series",
      providerId: "vidlink",
      signal: signal(),
      warmedAnimeEpisodeCaches: new Set(),
      loaders,
    });
    await prefetchBrowseEntrySelection({
      container,
      result: searchResult({ type: "movie", isAnime: true }),
      fallbackMode: "anime",
      providerId: "hianime",
      signal: signal(),
      warmedAnimeEpisodeCaches: new Set(),
      loaders,
    });
    expect(prefetches).toBe(0);
  });

  test("a series left halfway has its episode ready, a new one asks for nothing", async () => {
    const prepared: StreamPrefetchInput[] = [];
    const rest = (history?: Partial<HistoryProgress>) =>
      prefetchBrowseEntrySelection({
        container: makeContainer({
          history,
          onPrefetchStream: async (input) => {
            prepared.push(input);
            return null;
          },
        }),
        result: searchResult({ id: "42" }),
        fallbackMode: "series",
        providerId: "vidlink",
        signal: signal(),
        warmedAnimeEpisodeCaches: new Set(),
        loaders: noopLoaders().loaders,
      });
    await rest();
    expect(prepared).toHaveLength(0);
    await rest({ season: 2, episode: 5, positionSeconds: 600, durationSeconds: 2_700 });
    expect(prepared.map(({ episode }) => episode)).toMatchObject([{ season: 2, episode: 5 }]);
  });

  test("stream prefetch failure is swallowed silently", async () => {
    const { loaders } = noopLoaders();
    await expect(
      prefetchBrowseEntrySelection({
        container: makeContainer({
          onPrefetchStream: () => Promise.reject(new Error("provider down")),
        }),
        result: searchResult({ type: "movie" }),
        fallbackMode: "series",
        providerId: "vidlink",
        signal: signal(),
        warmedAnimeEpisodeCaches: new Set(),
        loaders,
      }),
    ).resolves.toBeUndefined();
  });

  test("anime rows warm the provider-native episode catalog once per session", async () => {
    const listed: string[] = [];
    const { calls, loaders } = noopLoaders();
    const container = makeContainer({
      onListEpisodes: async (title) => {
        listed.push(title.id);
        return [];
      },
    });
    const warmed = new Set<string>();
    const args = {
      container,
      result: searchResult({ isAnime: true }),
      fallbackMode: "anime" as const,
      providerId: "allanime",
      signal: signal(),
      warmedAnimeEpisodeCaches: warmed,
      loaders,
    };
    await prefetchBrowseEntrySelection(args);
    await prefetchBrowseEntrySelection(args);

    expect(calls.mapAnime).toBe(2); // mapping mirrors Enter every dwell
    expect(listed).toEqual(["tmdb:42"]); // listEpisodes deduped via warmed set
    expect(calls.fetchDetail).toEqual([
      { id: "tmdb:42", type: "series" },
      { id: "tmdb:42", type: "series" },
    ]);
  });

  test("loader failures never surface — the warm is silent by contract", async () => {
    const { loaders } = noopLoaders();
    // SAFETY: the rejection stub is cast to the real loader signature — the
    // test only asserts the failure path runs.
    loaders.fetchDetail = (() => Promise.reject(new Error("tmdb down"))) as never;
    await expect(
      prefetchBrowseEntrySelection({
        container: makeContainer({}),
        result: searchResult(),
        fallbackMode: "series",
        providerId: "vidking",
        signal: signal(),
        warmedAnimeEpisodeCaches: new Set(),
        loaders,
      }),
    ).resolves.toBeUndefined();
  });
});
