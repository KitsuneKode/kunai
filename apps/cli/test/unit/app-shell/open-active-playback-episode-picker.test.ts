import { describe, expect, mock, test } from "bun:test";

import {
  type ActivePlaybackEpisodePickerDeps,
  openActivePlaybackEpisodePicker,
} from "@/app-shell/ink-shell";
import { EPISODE_PICKER_SWITCH_SEASON } from "@/app-shell/session-picker";
import { buildPlaybackEpisodePickerOptions } from "@/app/playback/playback-episode-picker";
import type { Container } from "@/container";
import { SessionStateManagerImpl } from "@/domain/session/SessionStateManager";
import type { EpisodeInfo, EpisodePickerOption, TitleInfo } from "@/domain/types";

// Injected rather than mock.module'd: swapping the picker builder process-wide
// leaked this stub's hardcoded "1 eps" subtitle into playback-episode-picker's
// own suite whenever that file loaded after this one.
const buildPlaybackEpisodePickerOptionsMock = mock(async () => ({
  options: [{ value: "1:1", label: "Episode 1" }],
  subtitle: "Example Series  ·  S01  ·  1 eps",
  initialIndex: 0,
}));

const openSessionPickerMock = mock(async () => null);

const pickerDeps = {
  buildOptions: buildPlaybackEpisodePickerOptionsMock,
  openPicker: openSessionPickerMock,
} as unknown as ActivePlaybackEpisodePickerDeps;

const seriesTitle: TitleInfo = {
  id: "anilist:1",
  name: "Example Series",
  type: "series",
  isAnime: true,
};

const animeEpisodes: EpisodePickerOption[] = [
  { index: 1, label: "Episode 1 · Beginnings", detail: "Air date", name: "Beginnings" },
  { index: 2, label: "Episode 2 · Rising", detail: "Air date", name: "Rising" },
];

function createStateManager(): SessionStateManagerImpl {
  return new SessionStateManagerImpl({
    logger: {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
    } as never,
  });
}

function createContainer(
  stateManager: SessionStateManagerImpl,
  selectCurrentPlaybackEpisode: (episode: EpisodeInfo) => Promise<void> = async () => {},
): Container {
  return {
    stateManager,
    historyRepository: {
      listByTitle: () => [],
    },
    playerControl: {
      selectCurrentPlaybackEpisode,
    },
  } as unknown as Container;
}

describe("openActivePlaybackEpisodePicker", () => {
  for (const launchSource of ["offline-library", "continue"] as const) {
    test(`${launchSource}: local active picker keeps native identities across downloaded seasons without a catalog fetch`, async () => {
      const selected: EpisodeInfo[] = [];
      const stateManager = createStateManager();
      stateManager.dispatch({
        type: "SELECT_TITLE",
        title: { ...seriesTitle, isAnime: false, launchSource },
      });
      stateManager.dispatch({ type: "SELECT_EPISODE", episode: { season: 1, episode: 1 } });
      stateManager.dispatch({
        type: "SET_STREAM",
        stream: { playbackSourceKind: "local", url: "/owned.mp4", headers: {}, timestamp: 0 },
      });
      const container = createContainer(stateManager, async (episode) => {
        selected.push(episode);
      });
      Object.assign(container, {
        offlineTitleIdentity: { resolveForTitle: () => seriesTitle.id },
        offlineAssetService: {
          listTitleAssets: () => [
            { state: "ready", season: 1, episode: 1 },
            {
              state: "ready",
              season: 2,
              episode: 1,
              providerEpisodeIdentity: { providerId: "retired-provider", value: "OVA" },
            },
            { state: "missing", season: 2, episode: 2 },
          ],
        },
      });
      await openActivePlaybackEpisodePicker(container, "local-picker", {
        buildOptions: (input) =>
          buildPlaybackEpisodePickerOptions({
            ...input,
            loadEpisodes: async () => {
              throw new Error("local picker fetched remote catalog");
            },
          }),
        openPicker: async (_manager, picker) => {
          expect(picker.options).toHaveLength(2);
          return picker.options[1]?.value ?? null;
        },
      });
      expect(selected).toEqual([
        {
          season: 2,
          episode: 1,
          providerEpisodeIdentity: { providerId: "retired-provider", value: "OVA" },
        },
      ]);
    });
  }

  test("passes session currentAnimeEpisodes into buildPlaybackEpisodePickerOptions", async () => {
    buildPlaybackEpisodePickerOptionsMock.mockClear();

    const stateManager = createStateManager();
    stateManager.dispatch({ type: "SET_MODE", mode: "anime", provider: "allanime" });
    stateManager.dispatch({ type: "SELECT_TITLE", title: seriesTitle });
    stateManager.dispatch({ type: "SELECT_EPISODE", episode: { season: 1, episode: 2 } });
    stateManager.dispatch({ type: "SET_CURRENT_ANIME_EPISODES", episodes: animeEpisodes });

    const container = createContainer(stateManager);
    await openActivePlaybackEpisodePicker(container, "test-episode-picker", pickerDeps);

    expect(buildPlaybackEpisodePickerOptionsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        animeEpisodes,
      }),
    );
  });

  test("omits animeEpisodes when session cache is empty", async () => {
    buildPlaybackEpisodePickerOptionsMock.mockClear();

    const stateManager = createStateManager();
    stateManager.dispatch({ type: "SET_MODE", mode: "anime", provider: "allanime" });
    stateManager.dispatch({ type: "SELECT_TITLE", title: seriesTitle });
    stateManager.dispatch({ type: "SELECT_EPISODE", episode: { season: 1, episode: 2 } });
    expect(stateManager.getState().currentAnimeEpisodes).toBeNull();

    const container = createContainer(stateManager);
    await openActivePlaybackEpisodePicker(container, "test-episode-picker", pickerDeps);

    expect(buildPlaybackEpisodePickerOptionsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        animeEpisodes: undefined,
      }),
    );
  });

  test("a failed season catalog fetch leaves visible playback feedback", async () => {
    const stateManager = createStateManager();
    stateManager.dispatch({ type: "SELECT_TITLE", title: { ...seriesTitle, isAnime: false } });
    stateManager.dispatch({ type: "SELECT_EPISODE", episode: { season: 1, episode: 2 } });
    const container = createContainer(stateManager);

    await openActivePlaybackEpisodePicker(container, "test-season-fetch", {
      buildOptions: buildPlaybackEpisodePickerOptionsMock,
      openPicker: async () => EPISODE_PICKER_SWITCH_SEASON,
      loadSeasons: async () => {
        throw new Error("offline");
      },
    });

    expect(stateManager.getState().playbackNote).toBe(
      "Could not load the seasons. Check your connection and try again",
    );
  });

  test("selecting an active anime row sends its exact provider episode identity to playback", async () => {
    const selectedEpisodes: EpisodeInfo[] = [];
    const stateManager = createStateManager();
    stateManager.dispatch({ type: "SET_MODE", mode: "anime", provider: "allanime" });
    stateManager.dispatch({ type: "SELECT_TITLE", title: seriesTitle });
    stateManager.dispatch({
      type: "SELECT_EPISODE",
      episode: {
        season: 1,
        episode: 1,
        providerEpisodeIdentity: { providerId: "allanime", value: "1" },
      },
    });
    stateManager.dispatch({
      type: "SET_CURRENT_ANIME_EPISODES",
      episodes: [
        {
          index: 1,
          label: "Episode 0",
          providerEpisodeIdentity: { providerId: "allanime", value: "0" },
        },
        {
          index: 2,
          label: "Episode 1",
          providerEpisodeIdentity: { providerId: "allanime", value: "1" },
        },
      ],
    });
    const container = createContainer(stateManager, async (episode) => {
      selectedEpisodes.push(episode);
    });

    await openActivePlaybackEpisodePicker(container, "test-native-episode-picker", {
      buildOptions: buildPlaybackEpisodePickerOptions,
      openPicker: async (_manager, picker) => picker.options[0]?.value ?? null,
    });

    expect(selectedEpisodes).toEqual([
      {
        season: 1,
        episode: 1,
        providerEpisodeIdentity: { providerId: "allanime", value: "0" },
      },
    ]);
  });
});
