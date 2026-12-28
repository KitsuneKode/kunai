import { describe, expect, test } from "bun:test";

import {
  applyProviderPickerSelection,
  applyTitleProviderPreferenceToSession,
  applyUserProviderSwitch,
  clearTitleProviderPreference,
  resolveTitleProviderPreferenceForTitle,
} from "@/app/playback/playback-provider-switch";
import {
  createInitialState,
  reduceState,
  type SessionState,
  type StateTransition,
} from "@/domain/session/SessionState";
import type { KitsuneConfig } from "@/services/persistence/ConfigService";

import { createTestStateManager } from "../../helpers/session-state";

const config = {
  animeLanguageProfile: { audio: "original", subtitle: "en", quality: "auto" },
  seriesLanguageProfile: { audio: "original", subtitle: "none", quality: "auto" },
  movieLanguageProfile: { audio: "original", subtitle: "en", quality: "auto" },
  startupPriority: "balanced",
} as KitsuneConfig;

describe("playback provider switch", () => {
  test("SET_PROVIDER with forceFreshResolve clears stream and bumps providerSwitchSeq", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: config.animeLanguageProfile,
      series: config.seriesLanguageProfile,
      movie: config.movieLanguageProfile,
    });
    state = reduceState(state, {
      type: "SET_STREAM",
      // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
      stream: { url: "https://example/stream.m3u8" } as never,
    });

    state = reduceState(state, {
      type: "SET_PROVIDER",
      provider: "rivestream",
      forceFreshResolve: true,
    });

    expect(state.provider).toBe("rivestream");
    expect(state.stream).toBeNull();
    expect(state.providerSwitchSeq).toBe(1);
  });

  test("applyUserProviderSwitch invalidates only the switched providers", async () => {
    const deletedProviders: string[] = [];
    const stateManager = {
      getState: () => ({
        mode: "series" as const,
        provider: "vidking",
      }),
      dispatch: (transition: { type: string; provider?: string; forceFreshResolve?: boolean }) => {
        if (transition.type === "SET_PROVIDER" && transition.provider) {
          currentProvider = transition.provider;
        }
      },
    };
    let currentProvider = "vidking";

    const configUpdates: Array<Partial<KitsuneConfig>> = [];
    const container = {
      stateManager,
      config: {
        getRaw: () => ({
          ...config,
          titleProviderPreferences: {},
          ...configUpdates.at(-1),
        }),
        update: async (partial: Partial<KitsuneConfig>) => {
          configUpdates.push(partial);
        },
        save: async () => {},
      },
      cacheStore: { delete: async () => {} },
      sourceInventory: {
        delete: async (input: { providerId: string }) => {
          deletedProviders.push(input.providerId);
        },
      },
      titleProviderHealth: { clear: () => {} },
      providerRegistry: {
        getCompatible: () => [
          { metadata: { id: "vidking" } },
          { metadata: { id: "rivestream" } },
          { metadata: { id: "vidlink" } },
        ],
        getManifest: () => undefined,
      },
      diagnosticsService: { record: () => {} },
    } as never;

    await applyUserProviderSwitch({
      container,
      fromProviderId: "vidking",
      toProviderId: "rivestream",
      title: { id: "1396", type: "series", name: "Vincenzo" },
      episode: { season: 1, episode: 5 },
      mode: "series",
    });

    expect(currentProvider).toBe("rivestream");
    expect(deletedProviders.sort()).toEqual(["rivestream", "vidking"]);
    expect(configUpdates.at(-1)?.titleProviderPreferences).toEqual({
      "1396": "rivestream",
    });
  });

  test("resolveTitleProviderPreferenceForTitle reads canonical key when session id is opaque", () => {
    const prefs = {
      "20431": "allanime",
      opaque123: "miruro",
    };
    expect(
      resolveTitleProviderPreferenceForTitle(
        { titleProviderPreferences: prefs },
        {
          id: "bxCKTnota29uSRnZw",
          type: "series",
          externalIds: { anilistId: "20431" },
          isAnime: true,
        },
        "anime",
      ),
    ).toBe("allanime");
  });

  test("applyTitleProviderPreferenceToSession enters YouTube mode for a saved YouTube source", () => {
    const transitions: unknown[] = [];

    const applied = applyTitleProviderPreferenceToSession(
      {
        config: {
          getRaw: () => ({ titleProviderPreferences: { "youtube:abc123": "youtube" } }),
        },
        stateManager: {
          getState: () => ({ provider: "vidking" }),
          dispatch: (transition: unknown) => transitions.push(transition),
        },
        providerRegistry: {
          get: (providerId: string) =>
            providerId === "youtube"
              ? {
                  metadata: {
                    id: "youtube",
                    isAnimeProvider: false,
                    isYoutubeProvider: true,
                  },
                }
              : undefined,
        },
      } as never,
      "youtube:abc123",
    );

    expect(applied).toBeTrue();
    expect(transitions).toContainEqual({
      type: "SET_MODE",
      mode: "youtube",
      provider: "youtube",
    });
  });

  test("a saved source for the title being opened keeps that title open", () => {
    const stateManager = createTestStateManager();
    const title = { id: "1396", type: "series" as const, name: "Breaking Bad" };
    stateManager.dispatch({ type: "SELECT_TITLE", title });

    applyTitleProviderPreferenceToSession(
      {
        config: { getRaw: () => ({ titleProviderPreferences: { "1396": "rivestream" } }) },
        stateManager,
        providerRegistry: {
          get: () => ({ metadata: { id: "rivestream", isAnimeProvider: false } }),
        },
      } as never,
      title.id,
      title,
      stateManager.getState().mode,
    );

    expect(stateManager.getState().provider).toBe("rivestream");
    expect(stateManager.getState().currentTitle).toEqual(title);
  });

  test("applyTitleProviderPreferenceToSession ignores a saved provider from another lane", () => {
    const transitions: unknown[] = [];

    const applied = applyTitleProviderPreferenceToSession(
      {
        config: {
          getRaw: () => ({ titleProviderPreferences: { "anilist:123": "youtube" } }),
        },
        stateManager: {
          getState: () => ({ provider: "allanime" }),
          dispatch: (transition: unknown) => transitions.push(transition),
        },
        providerRegistry: {
          get: () => ({
            metadata: {
              id: "youtube",
              isAnimeProvider: false,
              isYoutubeProvider: true,
            },
          }),
        },
      } as never,
      "anilist:123",
      undefined,
      "anime",
    );

    expect(applied).toBeFalse();
    expect(transitions).toEqual([]);
  });

  test("applyUserProviderSwitch persists preference under canonical id and drops opaque key", async () => {
    const configUpdates: Array<Partial<KitsuneConfig>> = [];
    const container = {
      stateManager: {
        getState: () => ({ mode: "anime" as const, provider: "miruro" }),
        dispatch: () => {},
      },
      config: {
        getRaw: () => ({
          ...config,
          titleProviderPreferences: { bxCKTnota29uSRnZw: "miruro" },
          ...configUpdates.at(-1),
        }),
        update: async (partial: Partial<KitsuneConfig>) => {
          configUpdates.push(partial);
        },
        save: async () => {},
      },
      cacheStore: { delete: async () => {} },
      sourceInventory: { delete: async () => {} },
      titleProviderHealth: { clear: () => {} },
      providerRegistry: { getCompatible: () => [] },
      diagnosticsService: { record: () => {} },
    } as never;

    await applyUserProviderSwitch({
      container,
      fromProviderId: "miruro",
      toProviderId: "allanime",
      title: {
        id: "bxCKTnota29uSRnZw",
        type: "series",
        name: "Hozuki",
        externalIds: { anilistId: "20431" },
        isAnime: true,
      },
      episode: { season: 1, episode: 1 },
      mode: "anime",
    });

    expect(configUpdates.at(-1)?.titleProviderPreferences).toEqual({
      "20431": "allanime",
    });
  });

  test("applyProviderPickerSelection switches from the active stream provider and recomputes once", async () => {
    const deletedProviders: string[] = [];
    const recomputeReasons: string[] = [];
    let currentProvider = "vidking";
    const state = {
      ...createInitialState("vidking", "allanime", {
        anime: config.animeLanguageProfile,
        series: config.seriesLanguageProfile,
        movie: config.movieLanguageProfile,
      }),
      provider: "vidking",
      mode: "series" as const,
      playbackStatus: "playing" as const,
      currentTitle: { id: "1396", type: "series" as const, name: "Vincenzo" },
      currentEpisode: { season: 1, episode: 5 },
      stream: {
        url: "https://rivestream.example/stream.m3u8",
        headers: {},
        timestamp: Date.now(),
        providerResolveResult: {
          status: "resolved",
          providerId: "rivestream",
          streams: [],
          subtitles: [],
          trace: {
            id: "trace:1",
            startedAt: "2026-06-22T00:00:00.000Z",
            title: { id: "1396", kind: "series", title: "Vincenzo" },
            cacheHit: false,
            steps: [],
            failures: [],
          },
          failures: [],
        },
      },
    };
    const configUpdates: Array<Partial<KitsuneConfig>> = [];
    const container = {
      stateManager: {
        getState: () => state,
        dispatch: (transition: { type: string; provider?: string }) => {
          if (transition.type === "SET_PROVIDER" && transition.provider) {
            currentProvider = transition.provider;
          }
        },
      },
      config: {
        getRaw: () => ({
          ...config,
          titleProviderPreferences: {},
          ...configUpdates.at(-1),
        }),
        update: async (partial: Partial<KitsuneConfig>) => {
          configUpdates.push(partial);
        },
        save: async () => {},
      },
      cacheStore: { delete: async () => {} },
      sourceInventory: {
        delete: async (input: { providerId: string }) => {
          deletedProviders.push(input.providerId);
        },
      },
      titleProviderHealth: { clear: () => {} },
      providerRegistry: {
        getCompatible: () => [
          { metadata: { id: "vidking" } },
          { metadata: { id: "rivestream" } },
          { metadata: { id: "vidlink" } },
        ],
        getManifest: () => undefined,
      },
      diagnosticsService: { record: () => {} },
      workControl: {
        cancelActive: () => false,
      },
      playerControl: {
        recomputeCurrentPlayback: async (reason: string) => {
          recomputeReasons.push(reason);
          return true;
        },
      },
    } as never;

    const result = await applyProviderPickerSelection({
      container,
      pickedProviderId: "vidlink",
      reason: "provider-picker-switch",
    });

    expect(result).toEqual({ changed: true, recomputeRequested: true });
    expect(currentProvider).toBe("vidlink");
    expect(deletedProviders.sort()).toEqual(["rivestream", "vidlink"]);
    expect(recomputeReasons).toEqual(["provider-picker-switch"]);
  });

  test("applyProviderPickerSelection cancels an in-flight resolve instead of recomputing", async () => {
    let currentProvider = "vidking";
    const state = {
      provider: "vidking",
      mode: "series",
      playbackStatus: "loading",
      currentEpisode: { season: 1, episode: 2 },
      stream: {
        url: "https://example.com/master.m3u8",
        headers: {},
        timestamp: 0,
        providerResolveResult: {
          providerId: "rivestream",
        },
      },
    };
    const cancelReasons: string[] = [];
    const recomputeReasons: string[] = [];
    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    const container = {
      stateManager: {
        getState: () => state,
        dispatch: (transition: { type: string; provider?: string }) => {
          if (transition.type === "SET_PROVIDER" && transition.provider) {
            currentProvider = transition.provider;
          }
        },
      },
      config: {
        getRaw: () => ({ ...config, titleProviderPreferences: {} }),
        update: async () => {},
        save: async () => {},
      },
      cacheStore: { delete: async () => {} },
      sourceInventory: { delete: async () => {} },
      titleProviderHealth: { clear: () => {} },
      providerRegistry: {
        getCompatible: () => [
          { metadata: { id: "vidking" } },
          { metadata: { id: "rivestream" } },
          { metadata: { id: "vidlink" } },
        ],
      },
      diagnosticsService: { record: () => {} },
      workControl: {
        cancelActive: (reason: string) => {
          cancelReasons.push(reason);
          return true;
        },
      },
      playerControl: {
        recomputeCurrentPlayback: async (reason: string) => {
          recomputeReasons.push(reason);
          return true;
        },
      },
    } as never;

    const result = await applyProviderPickerSelection({
      container,
      pickedProviderId: "vidlink",
      reason: "provider-picker-switch",
    });

    expect(result).toEqual({ changed: true, recomputeRequested: false });
    expect(currentProvider).toBe("vidlink");
    // The resolve loop maps this reason to a provider-skip abort: the picked
    // provider is what the restarted iteration resolves, and the old
    // provider's late result is discarded instead of played.
    expect(cancelReasons).toEqual(["provider-fallback-picker"]);
    expect(recomputeReasons).toEqual([]);
  });

  test("clearTitleProviderPreference removes only the canonical title pin", async () => {
    const updates: Array<Partial<KitsuneConfig>> = [];
    const container = {
      config: {
        getRaw: () => ({
          titleProviderPreferences: {
            "anilist:1": "miruro",
            "anilist:2": "vidking",
          },
        }),
        update: async (partial: Partial<KitsuneConfig>) => {
          updates.push(partial);
        },
        save: async () => {},
      },
    };
    const cleared = await clearTitleProviderPreference(
      // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
      container as never,
      { id: "anilist:1", type: "series", isAnime: true },
      "anime",
    );
    expect(cleared).toBe(true);
    expect(updates.at(-1)?.titleProviderPreferences).toEqual({ "anilist:2": "vidking" });
  });
});

test("an explicit provider pick after a failure restarts that episode instead of leaving the error parked", async () => {
  let state: SessionState = {
    ...createInitialState("vidlink", "hianime", {
      anime: config.animeLanguageProfile,
      series: config.seriesLanguageProfile,
      movie: config.movieLanguageProfile,
    }),
    currentTitle: { id: "1396", type: "series", name: "Known title" },
    currentEpisode: { season: 1, episode: 1 },
    playbackStatus: "error",
    playbackError: "No stream",
  };
  let recomputes = 0;
  // SAFETY: recovery fixture supplies state/config/cache/provider collaborators used by this route.
  const container = {
    stateManager: {
      getState: () => state,
      dispatch: (transition: StateTransition) => {
        state = reduceState(state, transition);
      },
    },
    config: {
      getRaw: () => ({ ...config, titleProviderPreferences: {} }),
      update: async () => {},
      save: async () => {},
    },
    cacheStore: { delete: async () => {} },
    sourceInventory: { delete: async () => {} },
    titleProviderHealth: { clear: () => {} },
    providerRegistry: {
      getCompatible: () => [{ metadata: { id: "vidlink" } }, { metadata: { id: "rivestream" } }],
      getManifest: () => undefined,
    },
    diagnosticsService: { record: () => {} },
    workControl: { cancelActive: () => false },
    playerControl: {
      recomputeCurrentPlayback: async () => {
        recomputes++;
        return true;
      },
    },
  } as never;
  await applyProviderPickerSelection({
    container,
    pickedProviderId: "rivestream",
    reason: "error-provider-switch",
  });
  expect(state.provider).toBe("rivestream");
  expect(state.playbackStatus).toBe("loading");
  expect(state.playbackError).toBeNull();
  expect(recomputes).toBe(0);
});
