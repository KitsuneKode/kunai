import { describe, expect, test } from "bun:test";

import { buildTitleControlContextFromContainer } from "@/app-shell/title-control/open-title-control-menu";
import {
  resolvePlaybackEpisodeEntry,
  shouldAutoLaunchPlayback,
  type PlaybackEpisodeEntryContext,
} from "@/app-shell/title-control/smart-auto-launch";
import {
  buildTitleControlActions,
  type TitleControlContext,
} from "@/app-shell/title-control/title-control-actions";
import {
  applyTitleControlMenuExpand,
  buildTitleControlMenuModel,
  isTitleControlMenuExpandToken,
  titleControlMenuOptions,
} from "@/app-shell/title-control/title-control-menu";

function baseCtx(overrides: Partial<TitleControlContext> = {}): TitleControlContext {
  return {
    surface: "browse",
    hasTitle: true,
    titleType: "series",
    isAnime: false,
    hasHistory: false,
    hasSavedPosition: false,
    historyFinished: false,
    hasNextEpisode: false,
    hasPreviousEpisode: false,
    hasNextSeason: false,
    seriesComplete: false,
    isFirstWatch: true,
    providerCount: 2,
    failedProvider: false,
    isLoading: false,
    isPlaying: false,
    hasStreamCandidates: false,
    hasResolvedStream: false,
    ...overrides,
  };
}

describe("buildTitleControlActions", () => {
  test("browse surface exposes play and hides stop", () => {
    const actions = buildTitleControlActions(baseCtx({ surface: "browse" }));
    expect(actions.some((action) => action.id === "play" && action.enabled)).toBe(true);
    expect(actions.some((action) => action.id === "stop")).toBe(false);
  });

  test("counts only providers in the active lane", () => {
    const context = buildTitleControlContextFromContainer(
      {
        stateManager: {
          getState: () => ({
            mode: "series",
            provider: "vidking",
            currentTitle: undefined,
            currentEpisode: undefined,
            episodeNavigation: {
              hasNext: false,
              hasPrevious: false,
              hasNextSeason: false,
            },
            playbackStatus: "idle",
            stream: null,
          }),
        },
        providerRegistry: {
          getAll: () => [
            {
              metadata: {
                id: "vidking",
                isAnimeProvider: false,
                isYoutubeProvider: false,
                providerLane: "series",
              },
            },
            {
              metadata: {
                id: "youtube",
                isAnimeProvider: false,
                isYoutubeProvider: true,
                providerLane: "youtube",
              },
            },
            {
              metadata: {
                id: "allanime",
                isAnimeProvider: true,
                isYoutubeProvider: false,
                providerLane: "anime",
              },
            },
          ],
        },
        providerHealth: { get: () => undefined },
        historyRepository: {},
        config: { downloadsEnabled: true },
      } as never,
      "browse",
    );

    expect(context.providerCount).toBe(1);
  });

  test("playing surface enables next when available and disables resume", () => {
    const actions = buildTitleControlActions(
      baseCtx({
        surface: "playing",
        isPlaying: true,
        hasNextEpisode: true,
        hasSavedPosition: true,
      }),
    );
    const next = actions.find((action) => action.id === "next");
    expect(next?.enabled).toBe(true);
    expect(actions.some((action) => action.id === "resume")).toBe(false);
  });

  test("lazy resolve is disabled on browse but enabled while loading", () => {
    const browse = buildTitleControlActions(baseCtx({ surface: "browse" }));
    const loading = buildTitleControlActions(baseCtx({ surface: "loading", isLoading: true }));
    expect(browse.find((action) => action.id === "lazy-resolve-source")?.enabled).toBe(false);
    expect(loading.find((action) => action.id === "lazy-resolve-source")?.enabled).toBe(true);
  });

  test("switch provider self-disables with one provider", () => {
    const actions = buildTitleControlActions(baseCtx({ providerCount: 1 }));
    const provider = actions.find((action) => action.id === "switch-provider");
    expect(provider?.enabled).toBe(false);
    expect(provider?.reason).toContain("one source");
  });
});

describe("buildTitleControlMenuModel", () => {
  test("groups actions with primary disclosed and secondary collapsed", () => {
    const model = buildTitleControlMenuModel(
      baseCtx({
        surface: "playing",
        isPlaying: true,
        hasNextEpisode: true,
        hasResolvedStream: true,
        providerCount: 2,
      }),
    );
    const primary = model.groups.find((group) => group.id === "primary");
    const providers = model.groups.find((group) => group.id === "providers-data");
    expect(primary?.disclosed).toBe(true);
    expect(providers?.disclosed).toBe(false);

    const collapsed = titleControlMenuOptions(model, new Set());
    expect(collapsed.some((option) => option.label.startsWith("▸ Sources"))).toBe(true);
    expect(collapsed.some((option) => option.value === "next")).toBe(true);

    const expanded = titleControlMenuOptions(
      model,
      applyTitleControlMenuExpand("__expand-providers-data__", new Set()),
    );
    expect(expanded.some((option) => option.value === "switch-provider")).toBe(true);
    expect(isTitleControlMenuExpandToken("__expand-providers-data__")).toBe(true);
  });
});

function playbackCtx(
  overrides: Partial<PlaybackEpisodeEntryContext> = {},
): PlaybackEpisodeEntryContext {
  return {
    titleId: "title-1",
    titleType: "series",
    isAnime: false,
    preselectedEpisode: { season: 1, episode: 3 },
    history: {
      season: 1,
      episode: 3,
      positionSeconds: 600,
      durationSeconds: 1200,
      completed: false,
    },
    flags: {},
    ...overrides,
  };
}

describe("smart auto-launch", () => {
  test("offline auto-entry does not use another episode's history", () => {
    expect(
      resolvePlaybackEpisodeEntry(
        playbackCtx({
          launchSource: "offline-library",
          preselectedEpisode: { season: 1, episode: 2 },
        }),
      ),
    ).toEqual({ kind: "auto", selection: { season: 1, episode: 2 } });
  });
  test("online auto-entry defers when the saved position belongs to a different episode", () => {
    expect(
      resolvePlaybackEpisodeEntry(playbackCtx({ preselectedEpisode: { season: 1, episode: 2 } })),
    ).toEqual({ kind: "menu" });
  });
  test("offline anime selection retains its downloaded season", () => {
    expect(
      resolvePlaybackEpisodeEntry(
        playbackCtx({
          isAnime: true,
          launchSource: "offline-library",
          preselectedEpisode: { season: 2, episode: 3 },
          history: null,
        }),
      ),
    ).toEqual({ kind: "auto", selection: { season: 2, episode: 3 } });
  });
  test("instant launch on clean resume with saved position", () => {
    const ctx = playbackCtx();
    expect(shouldAutoLaunchPlayback(ctx)).toBe(true);
    const entry = resolvePlaybackEpisodeEntry(ctx);
    expect(entry.kind).toBe("auto");
    if (entry.kind === "auto") {
      expect(entry.selection.startAt).toBe(600);
      expect(entry.selection.suppressResumePrompt).toBe(true);
    }
  });

  test("shows menu when provider health is degraded", () => {
    const ctx = playbackCtx({ failedProvider: true });
    expect(shouldAutoLaunchPlayback(ctx)).toBe(false);
    expect(resolvePlaybackEpisodeEntry(ctx).kind).toBe("menu");
  });

  test("shows menu on ambiguous first watch without history", () => {
    const ctx = playbackCtx({
      history: null,
      preselectedEpisode: { season: 1, episode: 1 },
      seasonCount: 3,
    });
    expect(shouldAutoLaunchPlayback(ctx)).toBe(false);
    expect(resolvePlaybackEpisodeEntry(ctx).kind).toBe("menu");
  });

  test("shows menu when history marks episode finished", () => {
    const ctx = playbackCtx({
      history: {
        positionSeconds: 1200,
        durationSeconds: 1200,
        completed: true,
      },
    });
    expect(shouldAutoLaunchPlayback(ctx)).toBe(false);
    expect(resolvePlaybackEpisodeEntry(ctx).kind).toBe("menu");
  });

  test("shows menu when history exists but has no saved position", () => {
    const ctx = playbackCtx({
      history: {
        positionSeconds: 0,
        completed: false,
      },
    });
    expect(shouldAutoLaunchPlayback(ctx)).toBe(false);
  });

  test("a notification launch auto-plays its announced episode on first watch", () => {
    // The inbox's play-now names an exact episode — that identity is the
    // selection. With no history row and no CLI flags, a plain preselected
    // launch would defer to the "Where to start?" menu; the launchSource is
    // what keeps the notice's promise.
    const ctx = playbackCtx({
      launchSource: "notification",
      history: null,
      preselectedEpisode: { season: 2, episode: 7 },
      seasonCount: 4,
    });
    expect(shouldAutoLaunchPlayback(ctx)).toBe(true);
    const entry = resolvePlaybackEpisodeEntry(ctx);
    expect(entry).toEqual({
      kind: "auto",
      selection: { season: 2, episode: 7 },
    });
  });

  test("an episode picked by hand plays, whatever you were watching before", () => {
    const ctx = playbackCtx({
      launchSource: "picked",
      history: { season: 3, episode: 7, positionSeconds: 600, completed: false },
      preselectedEpisode: { season: 5, episode: 4 },
    });
    expect(resolvePlaybackEpisodeEntry(ctx)).toEqual({
      kind: "auto",
      selection: { season: 5, episode: 4 },
    });
    // Unless the menu itself was asked for.
    expect(resolvePlaybackEpisodeEntry({ ...ctx, forceMenu: true }).kind).toBe("menu");
  });

  test("a notification launch without episode identity still defers to the menu", () => {
    const ctx = playbackCtx({
      launchSource: "notification",
      history: null,
      preselectedEpisode: undefined,
    });
    expect(shouldAutoLaunchPlayback(ctx)).toBe(false);
    expect(resolvePlaybackEpisodeEntry(ctx).kind).toBe("menu");
  });
});

describe("smart auto-launch — plain Enter (no preselected episode)", () => {
  function enterCtx(
    overrides: Partial<PlaybackEpisodeEntryContext> = {},
  ): PlaybackEpisodeEntryContext {
    return playbackCtx({
      preselectedEpisode: undefined,
      history: null,
      ...overrides,
    });
  }

  test("resumes in place when a live position exists", () => {
    const ctx = enterCtx({
      history: {
        positionSeconds: 600,
        durationSeconds: 1200,
        completed: false,
        season: 2,
        episode: 4,
      },
    });
    expect(shouldAutoLaunchPlayback(ctx)).toBe(true);
    const entry = resolvePlaybackEpisodeEntry(ctx);
    expect(entry.kind).toBe("auto");
    if (entry.kind === "auto") {
      expect(entry.selection.season).toBe(2);
      expect(entry.selection.episode).toBe(4);
      expect(entry.selection.startAt).toBe(600);
      expect(entry.selection.suppressResumePrompt).toBe(true);
    }
  });

  test("falls back to absoluteEpisode for the anime resume anchor", () => {
    const ctx = enterCtx({
      isAnime: true,
      history: {
        positionSeconds: 300,
        durationSeconds: 1400,
        completed: false,
        absoluteEpisode: 7,
      },
    });
    const entry = resolvePlaybackEpisodeEntry(ctx);
    expect(entry.kind).toBe("auto");
    if (entry.kind === "auto") {
      expect(entry.selection.season).toBe(1);
      expect(entry.selection.episode).toBe(7);
    }
  });

  test("finished history launches the resolved next episode", () => {
    const ctx = enterCtx({
      history: {
        positionSeconds: 1400,
        durationSeconds: 1400,
        completed: true,
        season: 1,
        episode: 8,
      },
      nextEpisode: { season: 1, episode: 9 },
    });
    expect(shouldAutoLaunchPlayback(ctx)).toBe(true);
    const entry = resolvePlaybackEpisodeEntry(ctx);
    expect(entry.kind).toBe("auto");
    if (entry.kind === "auto") {
      expect(entry.selection.season).toBe(1);
      expect(entry.selection.episode).toBe(9);
      expect(entry.selection.startAt).toBeUndefined();
    }
  });

  test("a picked successor of a finished episode plays straight through (home next up, History Play next)", () => {
    const finished = {
      positionSeconds: 1400,
      durationSeconds: 1400,
      completed: true,
      season: 1,
      episode: 8,
    };
    const ctx = enterCtx({
      launchSource: "continue",
      history: finished,
      preselectedEpisode: { season: 1, episode: 9 },
    });
    expect(shouldAutoLaunchPlayback(ctx)).toBe(true);
    const entry = resolvePlaybackEpisodeEntry(ctx);
    expect(entry).toEqual({ kind: "auto", selection: { season: 1, episode: 9 } });

    // The next season's first episode is a successor too.
    expect(
      shouldAutoLaunchPlayback(
        enterCtx({ history: finished, preselectedEpisode: { season: 2, episode: 1 } }),
      ),
    ).toBe(true);
    // A jump further ahead is not: that is a pick for the menu to confirm.
    expect(
      shouldAutoLaunchPlayback(
        enterCtx({ history: finished, preselectedEpisode: { season: 1, episode: 11 } }),
      ),
    ).toBe(false);
    // An unfinished episode is never skipped past by a stale pick.
    expect(
      shouldAutoLaunchPlayback(
        enterCtx({
          history: { ...finished, completed: false, positionSeconds: 300 },
          preselectedEpisode: { season: 1, episode: 9 },
        }),
      ),
    ).toBe(false);
  });

  test("finished history without a known next episode still shows the menu", () => {
    const ctx = enterCtx({
      history: {
        positionSeconds: 1400,
        durationSeconds: 1400,
        completed: true,
      },
    });
    expect(shouldAutoLaunchPlayback(ctx)).toBe(false);
    expect(resolvePlaybackEpisodeEntry(ctx).kind).toBe("menu");
  });

  test("no history stays on the menu (first watch)", () => {
    expect(shouldAutoLaunchPlayback(enterCtx())).toBe(false);
  });

  test("a saved zero position is not a resume point — menu", () => {
    const ctx = enterCtx({
      history: { positionSeconds: 0, completed: false, season: 1, episode: 3 },
    });
    expect(shouldAutoLaunchPlayback(ctx)).toBe(false);
  });

  test("undoing launch intent: explicit menu request beats a live resume", () => {
    const ctx = enterCtx({
      forceMenu: true,
      history: {
        positionSeconds: 600,
        durationSeconds: 1200,
        completed: false,
        season: 2,
        episode: 4,
      },
    });
    expect(shouldAutoLaunchPlayback(ctx)).toBe(false);
    expect(resolvePlaybackEpisodeEntry(ctx).kind).toBe("menu");
  });

  test("undoing launch intent: explicit menu request beats auto-advance", () => {
    const ctx = enterCtx({
      forceMenu: true,
      history: {
        positionSeconds: 1400,
        durationSeconds: 1400,
        completed: true,
        season: 1,
        episode: 8,
      },
      nextEpisode: { season: 1, episode: 9 },
    });
    expect(shouldAutoLaunchPlayback(ctx)).toBe(false);
    expect(resolvePlaybackEpisodeEntry(ctx).kind).toBe("menu");
  });

  test("undoing launch intent: explicit menu request beats a notification pick", () => {
    // `m` is the user's own "show me the menu" — it outranks even a
    // launchSource that carries an exact episode identity.
    const ctx = enterCtx({
      forceMenu: true,
      launchSource: "notification",
      preselectedEpisode: { season: 2, episode: 7 },
      history: {
        positionSeconds: 600,
        durationSeconds: 1200,
        completed: false,
        season: 2,
        episode: 4,
      },
    });
    expect(shouldAutoLaunchPlayback(ctx)).toBe(false);
    expect(resolvePlaybackEpisodeEntry(ctx).kind).toBe("menu");
  });

  test("failed provider still defers to the menu on plain Enter", () => {
    const ctx = enterCtx({
      failedProvider: true,
      history: {
        positionSeconds: 600,
        durationSeconds: 1200,
        completed: false,
        season: 1,
        episode: 4,
      },
    });
    expect(shouldAutoLaunchPlayback(ctx)).toBe(false);
  });

  test("offline-library without a preselected episode keeps its old contract", () => {
    const ctx = enterCtx({
      launchSource: "offline-library",
      history: {
        positionSeconds: 600,
        durationSeconds: 1200,
        completed: false,
        season: 1,
        episode: 4,
      },
    });
    expect(shouldAutoLaunchPlayback(ctx)).toBe(false);
  });

  test("movies never take the series auto-entry", () => {
    const ctx = enterCtx({
      titleType: "movie",
      history: {
        positionSeconds: 600,
        durationSeconds: 1200,
        completed: false,
      },
    });
    expect(shouldAutoLaunchPlayback(ctx)).toBe(false);
  });
});
