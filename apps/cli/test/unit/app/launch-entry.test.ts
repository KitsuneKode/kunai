import { describe, expect, test } from "bun:test";

import {
  applyHistorySelectionProvider,
  continueTitleFromHistorySelection,
  episodeFromHistorySelection,
  prepareReplayTitleForProvider,
  selectContinueHistoryEntry,
  selectContinueHistoryEntryFromRecent,
  selectLocalContinueCandidate,
  titleFromHistorySelection,
} from "@/app/bootstrap/launch-entry";
import { upgradeTitleInfoStructure } from "@/domain/media/anilist-format";
import type { HistoryProgress } from "@kunai/storage";

function history(patch: Partial<HistoryProgress> = {}): HistoryProgress {
  return {
    key: "k",
    titleId: "demo",
    title: "Demo Show",
    mediaKind: "series",
    season: 1,
    episode: 2,
    positionSeconds: 600,
    durationSeconds: 1800,
    completed: false,
    providerId: "vidsrc",
    updatedAt: "2026-05-14T08:00:00.000Z",
    createdAt: "2026-05-14T08:00:00.000Z",
    ...patch,
  };
}

describe("launch entry helpers", () => {
  test("selectContinueHistoryEntry picks the newest unfinished local history target", () => {
    const selected = selectContinueHistoryEntry({
      "finished-newer": history({
        title: "Finished",
        completed: true,
        updatedAt: "2026-05-14T10:00:00.000Z",
      }),
      "unfinished-older": history({
        title: "Older",
        updatedAt: "2026-05-14T07:00:00.000Z",
      }),
      "unfinished-newer": history({
        title: "Newer",
        updatedAt: "2026-05-14T09:00:00.000Z",
      }),
    });

    expect(selected).toEqual({
      titleId: "unfinished-newer",
      entry: expect.objectContaining({ title: "Newer" }),
    });
  });

  test("selectContinueHistoryEntryFromRecent does not scan back to older abandoned episodes", () => {
    const selected = selectContinueHistoryEntryFromRecent([
      [
        "demo-show",
        history({
          title: "Demo Show",
          season: 1,
          episode: 6,
          positionSeconds: 1800,
          durationSeconds: 1800,
          completed: true,
          updatedAt: "2026-05-14T10:00:00.000Z",
        }),
      ],
      [
        "demo-show",
        history({
          title: "Demo Show",
          season: 1,
          episode: 7,
          positionSeconds: 600,
          durationSeconds: 1800,
          completed: false,
          updatedAt: "2026-05-14T09:00:00.000Z",
        }),
      ],
    ]);

    expect(selected).toBeNull();
  });

  test("titleFromHistorySelection rebuilds a playback title without provider work", () => {
    expect(
      titleFromHistorySelection({
        titleId: "tmdb:1399",
        entry: history({ title: "Game of Thrones", mediaKind: "series" }),
      }),
    ).toEqual({
      id: "tmdb:1399",
      type: "series",
      name: "Game of Thrones",
      launchSource: "history",
    });
  });

  test("titleFromHistorySelection marks anime history rows with isAnime", () => {
    expect(
      titleFromHistorySelection({
        titleId: "20431",
        entry: history({
          title: "Hozuki's Coolheadedness",
          mediaKind: "anime",
          externalIds: { anilistId: "20431" },
          providerId: "miruro",
        }),
      }),
    ).toEqual({
      id: "20431",
      type: "series",
      name: "Hozuki's Coolheadedness",
      externalIds: { anilistId: "20431" },
      launchSource: "history",
      isAnime: true,
    });
  });

  test("titleFromHistorySelection keeps anime theatrical films off the episode axis", () => {
    const selection = {
      titleId: "181053",
      entry: history({
        title: "Demon Slayer: Infinity Castle",
        mediaKind: "anime",
        season: undefined,
        episode: undefined,
        absoluteEpisode: undefined,
        externalIds: { anilistId: "181053" },
        providerId: "allanime",
      }),
    };
    expect(titleFromHistorySelection(selection)).toEqual({
      id: "181053",
      type: "movie",
      name: "Demon Slayer: Infinity Castle",
      externalIds: { anilistId: "181053" },
      launchSource: "history",
      isAnime: true,
    });
    expect(episodeFromHistorySelection(selection)).toBeUndefined();
  });

  test("catalog confirmation repairs a persisted anime-film S01E01 without flattening episodic anime", () => {
    const legacyFilm = titleFromHistorySelection({
      titleId: "181053",
      entry: history({
        title: "Demon Slayer: Infinity Castle",
        mediaKind: "anime",
        season: 1,
        episode: 1,
        externalIds: { anilistId: "181053" },
        providerId: "allanime",
      }),
    });
    expect(legacyFilm).toMatchObject({ type: "series", isAnime: true });
    expect(upgradeTitleInfoStructure(legacyFilm, "movie")).toMatchObject({
      type: "movie",
      isAnime: true,
      episodeCount: undefined,
    });

    const episodicAnime = titleFromHistorySelection({
      titleId: "52991",
      entry: history({
        title: "Frieren",
        mediaKind: "anime",
        season: 1,
        episode: 28,
        externalIds: { anilistId: "52991" },
        providerId: "allanime",
      }),
    });
    expect(upgradeTitleInfoStructure(episodicAnime, "series")).toBe(episodicAnime);
  });

  test("youtube replay keeps the continue launch source and explicit source answer", async () => {
    type YoutubeReplayState = {
      mode: "series" | "youtube";
      provider: string;
      defaultProviders: { series: string; anime: string; youtube: string };
    };
    let state: YoutubeReplayState = {
      mode: "series",
      provider: "vidking",
      defaultProviders: { series: "vidking", anime: "allanime", youtube: "youtube" },
    };
    const entry = history({
      mediaKind: "video",
      providerId: "youtube",
      titleId: "youtube:abc123",
      externalIds: { youtubeId: "abc123" },
    });
    const title: import("@/domain/types").TitleInfo = {
      ...continueTitleFromHistorySelection({ titleId: entry.titleId, entry }),
      playbackSourceOverride: "online",
    };

    // SAFETY: deliberately partial test stub — preparation only exercises the members below.
    const prepared = await prepareReplayTitleForProvider(
      {
        config: {} as never,
        historyRepository: {} as never,
        providerRegistry: { get: () => undefined },
        stateManager: {
          getState: () => state,
          dispatch: (transition: { type: string; mode?: "youtube"; provider?: string }) => {
            if (transition.type === "SET_MODE" && transition.mode && transition.provider) {
              state = { ...state, mode: transition.mode, provider: transition.provider };
            }
          },
        },
      } as never,
      title,
      entry,
    );

    expect(prepared).toMatchObject({
      launchSource: "continue",
      playbackSourceOverride: "online",
    });
  });

  test("anime replay keeps the explicit source answer through provider-native preparation", async () => {
    const state = {
      mode: "anime" as const,
      provider: "allanime",
      defaultProviders: { series: "vidking", anime: "allanime", youtube: "youtube" },
    };

    // SAFETY: deliberately partial test stub — preparation only exercises the members below.
    const prepared = await prepareReplayTitleForProvider(
      {
        config: { animeLanguageProfile: { audio: "original", subtitle: "en" } } as never,
        historyRepository: {} as never,
        providerRegistry: {
          get: () => ({ metadata: { catalogIdentity: "provider-native" } }),
        },
        stateManager: {
          getState: () => state,
          dispatch: () => {},
        },
      } as never,
      {
        id: "allanime-show-id",
        type: "series",
        name: "Anime",
        isAnime: true,
        launchSource: "continue",
        playbackSourceOverride: "online",
      },
    );

    expect(prepared).toMatchObject({
      id: "allanime-show-id",
      launchSource: "continue",
      playbackSourceOverride: "online",
    });
  });

  test("anime replay restores the anime default provider instead of the active YouTube source", async () => {
    const transitions: unknown[] = [];
    let state: {
      mode: "series" | "anime" | "youtube";
      provider: string;
      defaultProviders: { series: string; anime: string; youtube: string };
    } = {
      mode: "youtube",
      provider: "youtube",
      defaultProviders: { series: "vidking", anime: "allanime", youtube: "youtube" },
    };
    await prepareReplayTitleForProvider(
      {
        // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
        config: {} as never,
        // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
        historyRepository: {} as never,
        providerRegistry: {
          get: () => ({ metadata: { catalogIdentity: "anilist" } }),
        },
        stateManager: {
          getState: () => state,
          dispatch: (transition: { type: string; mode?: "anime"; provider?: string }) => {
            transitions.push(transition);
            if (transition.type === "SET_MODE" && transition.mode && transition.provider) {
              state = { ...state, mode: transition.mode, provider: transition.provider };
            }
          },
        },
      } as never,
      { id: "anilist:1", type: "series", name: "Anime", isAnime: true },
    );

    expect(transitions).toContainEqual({ type: "SET_MODE", mode: "anime", provider: "allanime" });
  });

  test("episodeFromHistorySelection prefers explicit continuation targets", () => {
    expect(
      episodeFromHistorySelection({
        titleId: "anilist:123",
        entry: history({ season: 1, episode: 6 }),
        targetEpisode: { season: 1, episode: 7, reason: "new-episode" },
      }),
    ).toEqual({ season: 1, episode: 7 });
  });

  test("applyHistorySelectionProvider prefers saved title provider over history", () => {
    const transitions: unknown[] = [];

    applyHistorySelectionProvider(
      {
        config: {
          getRaw() {
            return {
              titleProviderPreferences: { "tmdb:123": "vidking" },
            };
          },
        },
        providerRegistry: {
          get(providerId: string) {
            return {
              metadata: {
                id: providerId,
                isAnimeProvider: providerId === "allanime",
              },
            };
          },
        },
        stateManager: {
          getState() {
            return {
              provider: "rivestream",
              providerSwitchSeq: 0,
              defaultProviders: {
                series: "videasy",
                anime: "allanime",
                youtube: "youtube",
              },
            };
          },
          dispatch(transition: unknown) {
            transitions.push(transition);
          },
        },
      } as never,
      {
        titleId: "tmdb:123",
        entry: history({
          providerId: "rivestream",
          season: 1,
          episode: 5,
        }),
      },
    );

    expect(transitions).toContainEqual({
      type: "SET_MODE",
      mode: "series",
      provider: "vidking",
    });
    expect(transitions).not.toContainEqual({
      type: "SET_MODE",
      mode: "series",
      provider: "rivestream",
    });
  });

  test("applyHistorySelectionTurn sources on and off to anime mode for anime history rows", () => {
    const transitions: unknown[] = [];

    applyHistorySelectionProvider(
      {
        config: {
          getRaw() {
            return { titleProviderPreferences: {} };
          },
        },
        providerRegistry: {
          get(providerId: string) {
            return {
              metadata: {
                id: providerId,
                isAnimeProvider: providerId === "allanime" || providerId === "miruro",
              },
            };
          },
        },
        stateManager: {
          getState() {
            return {
              provider: "allanime",
              providerSwitchSeq: 1,
              mode: "series",
              defaultProviders: {
                series: "videasy",
                anime: "allanime",
                youtube: "youtube",
              },
            };
          },
          dispatch(transition: unknown) {
            transitions.push(transition);
          },
        },
      } as never,
      {
        titleId: "20431",
        entry: history({
          title: "Hozuki's Coolheadedness",
          mediaKind: "anime",
          externalIds: { anilistId: "20431" },
          providerId: "miruro",
        }),
      },
    );

    expect(transitions).toContainEqual({
      type: "SET_MODE",
      mode: "anime",
      provider: "allanime",
    });
  });

  test("applyHistorySelectionProvider never carries YouTube into anime history", () => {
    const transitions: unknown[] = [];

    applyHistorySelectionProvider(
      {
        config: {
          getRaw() {
            return { titleProviderPreferences: {} };
          },
        },
        providerRegistry: {
          get(providerId: string) {
            return {
              metadata: {
                id: providerId,
                isAnimeProvider: providerId === "allanime",
                isYoutubeProvider: providerId === "youtube",
              },
            };
          },
        },
        stateManager: {
          getState() {
            return {
              provider: "youtube",
              providerSwitchSeq: 1,
              mode: "anime",
              defaultProviders: {
                series: "videasy",
                anime: "allanime",
                youtube: "youtube",
              },
            };
          },
          dispatch(transition: unknown) {
            transitions.push(transition);
          },
        },
      } as never,
      {
        titleId: "anilist:123",
        entry: history({ providerId: "allanime", mediaKind: "anime" }),
      },
    );

    expect(transitions).toContainEqual({
      type: "SET_MODE",
      mode: "anime",
      provider: "allanime",
    });
  });

  test("applyHistorySelectionTurn sources on and off to youtube mode for youtube history rows", () => {
    const transitions: unknown[] = [];

    applyHistorySelectionProvider(
      {
        config: {
          getRaw() {
            return { titleProviderPreferences: {} };
          },
        },
        providerRegistry: {
          get(providerId: string) {
            return {
              metadata: {
                id: providerId,
                isAnimeProvider: false,
              },
            };
          },
        },
        stateManager: {
          getState() {
            return {
              provider: "videasy",
              providerSwitchSeq: 0,
              mode: "series",
              defaultProviders: { series: "videasy", anime: "allanime", youtube: "youtube" },
            };
          },
          dispatch(transition: unknown) {
            transitions.push(transition);
          },
        },
      } as never,
      {
        titleId: "youtube:abc123",
        entry: history({
          title: "Sample Video",
          mediaKind: "video",
          providerId: "youtube",
          externalIds: { youtubeId: "abc123" },
          season: undefined,
          episode: undefined,
        }),
      },
    );

    expect(transitions).toContainEqual({
      type: "SET_MODE",
      mode: "youtube",
      provider: "youtube",
    });
  });

  test("applyHistorySelectionProvider restores the explicit target episode", () => {
    const transitions: unknown[] = [];

    applyHistorySelectionProvider(
      {
        config: {
          getRaw() {
            return { titleProviderPreferences: {} };
          },
        },
        providerRegistry: {
          get() {
            return {
              metadata: {
                id: "allanime",
                isAnimeProvider: true,
              },
            };
          },
        },
        stateManager: {
          getState() {
            return {
              provider: "allanime",
              providerSwitchSeq: 0,
              defaultProviders: {
                series: "videasy",
                anime: "allanime",
                youtube: "youtube",
              },
            };
          },
          dispatch(transition: unknown) {
            transitions.push(transition);
          },
        },
      } as never,
      {
        titleId: "anilist:123",
        entry: history({
          providerId: "allanime",
          season: 1,
          episode: 6,
          completed: true,
        }),
        targetEpisode: { season: 1, episode: 7, reason: "new-episode" },
      },
    );

    expect(transitions).toContainEqual({
      type: "SET_MODE",
      mode: "anime",
      provider: "allanime",
    });
    expect(transitions).toContainEqual({
      type: "SELECT_EPISODE",
      episode: { season: 1, episode: 7 },
    });
  });

  test("selectLocalContinueCandidate only picks an exact ready local episode", () => {
    const selection = {
      titleId: "solo",
      entry: history({ title: "Solo Leveling", season: 1, episode: 4 }),
    };

    const picked = selectLocalContinueCandidate(selection, [
      {
        status: "ready",
        job: {
          id: "wrong-episode",
          titleId: "solo",
          titleName: "Solo Leveling",
          mediaKind: "series",
          providerId: "allanime",
          streamUrl: "https://example/wrong.m3u8",
          headers: {},
          status: "completed",
          progressPercent: 100,
          outputPath: "/downloads/solo-s01e03.mp4",
          tempPath: "/downloads/solo.tmp",
          retryCount: 0,
          attempt: 1,
          maxAttempts: 3,
          createdAt: "2026-05-01T00:00:00.000Z",
          updatedAt: "2026-05-01T00:00:00.000Z",
          season: 1,
          episode: 3,
        },
      },
      {
        status: "missing",
        job: {
          id: "broken",
          titleId: "solo",
          titleName: "Solo Leveling",
          mediaKind: "series",
          providerId: "allanime",
          streamUrl: "https://example/broken.m3u8",
          headers: {},
          status: "completed",
          progressPercent: 100,
          outputPath: "/downloads/solo-s01e04.mp4",
          tempPath: "/downloads/solo.tmp",
          retryCount: 0,
          attempt: 1,
          maxAttempts: 3,
          createdAt: "2026-05-01T00:00:00.000Z",
          updatedAt: "2026-05-01T00:00:00.000Z",
          season: 1,
          episode: 4,
        },
      },
      {
        status: "ready",
        job: {
          id: "ready",
          titleId: "solo",
          titleName: "Solo Leveling",
          mediaKind: "series",
          providerId: "allanime",
          streamUrl: "https://example/ready.m3u8",
          headers: {},
          status: "completed",
          progressPercent: 100,
          outputPath: "/downloads/solo-s01e04-ready.mp4",
          tempPath: "/downloads/solo.tmp",
          retryCount: 0,
          attempt: 1,
          maxAttempts: 3,
          createdAt: "2026-05-01T00:00:00.000Z",
          updatedAt: "2026-05-01T00:00:00.000Z",
          season: 1,
          episode: 4,
        },
      },
    ]);

    expect(picked?.job.id).toBe("ready");
  });

  test("selectLocalContinueCandidate matches an anime-kind job for a theatrical film", () => {
    const selection = {
      titleId: "181053",
      entry: history({
        title: "Infinity Castle",
        mediaKind: "anime",
        season: undefined,
        episode: undefined,
        absoluteEpisode: undefined,
        externalIds: { anilistId: "181053" },
      }),
    };

    const picked = selectLocalContinueCandidate(selection, [
      {
        status: "ready",
        job: {
          id: "film",
          titleId: "181053",
          titleName: "Infinity Castle",
          mediaKind: "anime",
          providerId: "allanime",
          streamUrl: "https://example/film.m3u8",
          headers: {},
          status: "completed",
          progressPercent: 100,
          outputPath: "/downloads/infinity-castle.mp4",
          tempPath: "/downloads/film.tmp",
          retryCount: 0,
          attempt: 1,
          maxAttempts: 3,
          createdAt: "2026-05-01T00:00:00.000Z",
          updatedAt: "2026-05-01T00:00:00.000Z",
        },
      },
    ]);

    expect(picked?.job.id).toBe("film");
  });
});
