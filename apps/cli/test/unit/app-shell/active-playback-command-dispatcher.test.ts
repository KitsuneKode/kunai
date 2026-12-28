import { afterEach, describe, expect, test } from "bun:test";

import {
  dispatchActivePlaybackCommand,
  type ActivePlaybackCommandDispatchDeps,
} from "@/app-shell/active-playback-command-dispatcher";
import { clearHomeRequest } from "@/app-shell/go-home";
import type { ShellAction } from "@/app-shell/types";
import {
  DETACHED_HANDOFF_CAPABILITIES,
  MANAGED_MPV_CAPABILITIES,
} from "@/domain/playback/player-capabilities";

type ActivePlaybackState = ReturnType<
  ActivePlaybackCommandDispatchDeps["stateManager"]["getState"]
>;

// A request nobody took would send the next Browse mounted in this process home.
afterEach(clearHomeRequest);

describe("dispatchActivePlaybackCommand", () => {
  afterEach(clearHomeRequest);
  test("fallback cancels active work before asking player control to fallback", async () => {
    const calls: string[] = [];
    const deps = createDeps(calls, {
      workControl: {
        cancelActive: (reason) => {
          calls.push(`cancel:${reason}`);
          return true;
        },
      },
    });

    await dispatchActivePlaybackCommand("fallback", {
      deps,
      capabilities: MANAGED_MPV_CAPABILITIES,
      canGoNext: false,
      canGoPrevious: false,
      canToggleAutoplay: false,
    });

    expect(calls).toEqual(["cancel:playback-loading-command-fallback"]);
  });

  test("fallback asks player control when no active work was cancelled", async () => {
    const calls: string[] = [];
    const deps = createDeps(calls, {
      workControl: {
        cancelActive: (reason) => {
          calls.push(`cancel:${reason}`);
          return false;
        },
      },
    });

    await dispatchActivePlaybackCommand("fallback", {
      deps,
      capabilities: MANAGED_MPV_CAPABILITIES,
      canGoNext: false,
      canGoPrevious: false,
      canToggleAutoplay: false,
    });

    expect(calls).toEqual([
      "cancel:playback-loading-command-fallback",
      "fallback:playback-loading-command-fallback",
    ]);
  });

  test("recover during an in-flight resolve cancels the work instead of dead-keying", async () => {
    const calls: string[] = [];
    const deps = createDeps(calls, {
      workControl: {
        cancelActive: (reason) => {
          calls.push(`cancel:${reason}`);
          return true;
        },
      },
    });

    await dispatchActivePlaybackCommand("recover", {
      deps,
      capabilities: MANAGED_MPV_CAPABILITIES,
      canGoNext: false,
      canGoPrevious: false,
      canToggleAutoplay: false,
    });

    // No player exists during resolve — recoverCurrentPlayback would silently
    // no-op, so the cancel must be the whole story. The loop maps the recover
    // reason to a retry intent and restarts resolution.
    expect(calls).toEqual(["cancel:playback-loading-command-recover"]);
  });

  test("recompute during an in-flight resolve cancels the work instead of dead-keying", async () => {
    const calls: string[] = [];
    const deps = createDeps(calls, {
      workControl: {
        cancelActive: (reason) => {
          calls.push(`cancel:${reason}`);
          return true;
        },
      },
    });

    await dispatchActivePlaybackCommand("recompute", {
      deps,
      capabilities: MANAGED_MPV_CAPABILITIES,
      canGoNext: false,
      canGoPrevious: false,
      canToggleAutoplay: false,
    });

    expect(calls).toEqual(["cancel:playback-loading-command-recompute"]);
  });

  test("recover and recompute fall through to player control when no work is active", async () => {
    const calls: string[] = [];
    const deps = createDeps(calls);

    await dispatchActivePlaybackCommand("recover", {
      deps,
      capabilities: MANAGED_MPV_CAPABILITIES,
      canGoNext: false,
      canGoPrevious: false,
      canToggleAutoplay: false,
    });
    await dispatchActivePlaybackCommand("recompute", {
      deps,
      capabilities: MANAGED_MPV_CAPABILITIES,
      canGoNext: false,
      canGoPrevious: false,
      canToggleAutoplay: false,
    });

    expect(calls).toEqual([
      "cancel:playback-loading-command-recover",
      "recover:playback-loading-command-recover",
      "cancel:playback-loading-command-recompute",
      "recompute:playback-loading-command-recompute",
    ]);
  });

  test("provider/source/quality/audio/subtitle commands share the stream selection picker seam", async () => {
    const calls: string[] = [];
    const deps = createDeps(calls);

    for (const action of ["provider", "source", "quality", "audio", "subtitle"] as const) {
      await dispatchActivePlaybackCommand(action, {
        deps,
        capabilities: MANAGED_MPV_CAPABILITIES,
        canGoNext: false,
        canGoPrevious: false,
        canToggleAutoplay: false,
      });
    }

    expect(calls).toEqual([
      "stream-picker:provider:playback-loading-command-provider",
      "stream-picker:source:playback-loading-command-source",
      "stream-picker:quality:playback-loading-command-quality",
      "stream-picker:audio:playback-loading-command-audio",
      "stream-picker:subtitle:playback-loading-command-subtitle",
    ]);
  });

  test("disabled next command is ignored before player control", async () => {
    const calls: string[] = [];
    const deps = createDeps(calls);

    const result = await dispatchActivePlaybackCommand("next", {
      deps,
      capabilities: MANAGED_MPV_CAPABILITIES,
      canGoNext: false,
      canGoPrevious: false,
      canToggleAutoplay: false,
    });

    expect(result).toBe("ignored");
    expect(calls).toEqual([]);
  });

  test("enabled next previous and quit commands delegate to player control", async () => {
    const calls: string[] = [];
    const deps = createDeps(calls);

    await dispatchActivePlaybackCommand("next", {
      deps,
      capabilities: MANAGED_MPV_CAPABILITIES,
      canGoNext: true,
      canGoPrevious: false,
      canToggleAutoplay: false,
    });
    await dispatchActivePlaybackCommand("previous", {
      deps,
      capabilities: MANAGED_MPV_CAPABILITIES,
      canGoNext: false,
      canGoPrevious: true,
      canToggleAutoplay: false,
    });
    await dispatchActivePlaybackCommand("quit", {
      deps,
      capabilities: MANAGED_MPV_CAPABILITIES,
      canGoNext: false,
      canGoPrevious: false,
      canToggleAutoplay: false,
    });

    expect(calls).toEqual([
      "next:playback-loading-command-next",
      "previous:playback-loading-command-previous",
      "cancel:playback-loading-command-stop",
      "stop:playback-loading-command-stop",
    ]);
  });

  test("quit always aborts active resolve work and stops playback", async () => {
    const calls: string[] = [];
    const deps = createDeps(calls, {
      workControl: {
        cancelActive: (reason) => {
          calls.push(`cancel:${reason}`);
          return true;
        },
      },
    });

    await dispatchActivePlaybackCommand("quit", {
      deps,
      capabilities: MANAGED_MPV_CAPABILITIES,
      canGoNext: false,
      canGoPrevious: false,
      canToggleAutoplay: false,
    });

    expect(calls).toEqual([
      "cancel:playback-loading-command-stop",
      "stop:playback-loading-command-stop",
    ]);
  });

  test("search aborts active resolve work before returning to search", async () => {
    const calls: string[] = [];
    const deps = createDeps(calls, {
      workControl: {
        cancelActive: (reason) => {
          calls.push(`cancel:${reason}`);
          return true;
        },
      },
    });

    await dispatchActivePlaybackCommand("search", {
      deps,
      capabilities: MANAGED_MPV_CAPABILITIES,
      canGoNext: false,
      canGoPrevious: false,
      canToggleAutoplay: false,
    });

    expect(calls).toEqual([
      "cancel:playback-loading-command-search",
      "search:playback-loading-command-search",
    ]);
  });

  test("a routed history-entry during an in-flight resolve arms a title switch on the abort tail", async () => {
    const calls: string[] = [];
    const deps = createDeps(calls, {
      workControl: {
        cancelActive: (reason) => {
          calls.push(`cancel:${reason}`);
          return true;
        },
      },
      routeSearchShellAction: async (action: ShellAction) => {
        calls.push(`route:${action}`);
        return {
          type: "history-entry",
          title: { id: "tmdb:7", type: "series", name: "Switched" },
          episode: { season: 1, episode: 3 },
        };
      },
    });

    const result = await dispatchActivePlaybackCommand("notifications", {
      deps,
      canGoNext: false,
      canGoPrevious: false,
      canToggleAutoplay: false,
      capabilities: MANAGED_MPV_CAPABILITIES,
    });

    // No player exists mid-resolve — the selection rides the aborted-resolve
    // tail via signalTitleSwitch rather than a stop-backed switch.
    expect(result).toBe("handled");
    expect(calls).toEqual([
      "route:notifications",
      "cancel:playback-loading-command-switch-title",
      "signal-switch:Switched",
    ]);
  });

  test("a routed history-entry with a live player uses the stop-backed title switch", async () => {
    const calls: string[] = [];
    const deps = createDeps(calls, {
      routeSearchShellAction: async (action: ShellAction) => {
        calls.push(`route:${action}`);
        return {
          type: "history-entry",
          title: { id: "tmdb:8", type: "movie", name: "Switched Movie" },
        };
      },
    });

    await dispatchActivePlaybackCommand("notifications", {
      deps,
      canGoNext: false,
      canGoPrevious: false,
      canToggleAutoplay: false,
      capabilities: MANAGED_MPV_CAPABILITIES,
    });

    expect(calls).toEqual([
      "route:notifications",
      "cancel:playback-loading-command-switch-title",
      "switch-title:Switched Movie:playback-loading-command-switch-title",
    ]);
  });

  test("a routed history-entry still marks the session exiting when it also quits", async () => {
    const calls: string[] = [];
    const deps = createDeps(calls, {
      routeSearchShellAction: async () => "quit",
    });

    await dispatchActivePlaybackCommand("notifications", {
      deps,
      canGoNext: false,
      canGoPrevious: false,
      canToggleAutoplay: false,
      capabilities: MANAGED_MPV_CAPABILITIES,
    });

    expect(calls).toEqual(["exiting:true"]);
  });

  test("autoskip toggle updates the active player policy as well as session state", async () => {
    const calls: string[] = [];
    const deps = createDeps(calls, {
      playerControl: {
        ...createDeps(calls).playerControl,
        updateCurrentPlaybackAutoSkipEnabled: (enabled, reason) => {
          calls.push(`autoskip:${enabled}:${reason}`);
        },
      },
    });

    await dispatchActivePlaybackCommand("toggle-autoskip", {
      deps,
      capabilities: MANAGED_MPV_CAPABILITIES,
      canGoNext: false,
      canGoPrevious: false,
      canToggleAutoplay: false,
    });

    expect(calls).toEqual([
      "dispatch:SET_SESSION_AUTOSKIP_PAUSED",
      "autoskip:false:playback-loading-command-autoskip",
    ]);
  });

  test("detached playback rejects managed controls before dispatch", async () => {
    const calls: string[] = [];
    const deps = createDeps(calls);

    for (const action of ["toggle-autoskip", "quality", "audio", "subtitle"] as const) {
      const result = await dispatchActivePlaybackCommand(action, {
        deps,
        capabilities: DETACHED_HANDOFF_CAPABILITIES,
        canGoNext: false,
        canGoPrevious: false,
        canToggleAutoplay: false,
      });
      expect(result).toBe("ignored");
    }

    expect(calls).toEqual([]);
  });
});

function createDeps(
  calls: string[],
  overrides: Partial<ActivePlaybackCommandDispatchDeps> = {},
): ActivePlaybackCommandDispatchDeps {
  let state = {
    autoplaySessionPaused: false,
    autoskipSessionPaused: false,
    stopAfterCurrent: false,
  };
  return {
    playerControl: {
      nextCurrentPlayback: async (reason) => {
        calls.push(`next:${reason}`);
      },
      previousCurrentPlayback: async (reason) => {
        calls.push(`previous:${reason}`);
      },
      returnToSearchFromPlayback: async (reason) => {
        calls.push(`search:${reason}`);
      },
      recoverCurrentPlayback: async (reason) => {
        calls.push(`recover:${reason}`);
      },
      recomputeCurrentPlayback: async (reason) => {
        calls.push(`recompute:${reason}`);
      },
      fallbackCurrentPlayback: async (reason) => {
        calls.push(`fallback:${reason}`);
      },
      switchEpisodePlaybackSource: async (kind, reason) => {
        calls.push(`source:${kind}:${reason}`);
      },
      stopCurrentPlayback: async (reason) => {
        calls.push(`stop:${reason}`);
      },
      switchToTitlePlayback: async (selection, reason) => {
        calls.push(`switch-title:${selection.title.name}:${reason}`);
        return true;
      },
      signalTitleSwitch: (selection) => {
        calls.push(`signal-switch:${selection.title.name}`);
      },
    },
    workControl: {
      cancelActive: (reason) => {
        calls.push(`cancel:${reason}`);
        return false;
      },
    },
    stateManager: {
      getState: () => state,
      dispatch: (event) => {
        calls.push(`dispatch:${event.type}`);
        state =
          event.type === "SET_SESSION_AUTOPLAY_PAUSED"
            ? { ...state, autoplaySessionPaused: event.paused }
            : event.type === "SET_SESSION_AUTOSKIP_PAUSED"
              ? { ...state, autoskipSessionPaused: event.paused }
              : event.type === "SET_SESSION_STOP_AFTER_CURRENT"
                ? { ...state, stopAfterCurrent: event.enabled }
                : state;
      },
    },
    openStreamSelectionPicker: async (_deps, action, reason) => {
      calls.push(`stream-picker:${action}:${reason}`);
    },
    openEpisodePicker: async (_deps, reason) => {
      calls.push(`episode-picker:${reason}`);
    },
    enqueueCurrentPlaybackDownload: async (_deps, reason) => {
      calls.push(`download:${reason}`);
    },
    switchSessionMode: () => {
      calls.push("switch-mode");
    },
    setSessionLane: () => {
      calls.push("set-lane");
    },
    routeSearchShellAction: async (action: ShellAction) => {
      calls.push(`route:${action}`);
      return "handled";
    },
    setExiting: (value) => {
      calls.push(`exiting:${value}`);
    },
    ...overrides,
  };
}

describe("playing what Next skips", () => {
  const skipped = {
    first: { season: 1, episode: 26 },
    firstLabel: "S1 E26",
    note: "Skipped 3 filler episodes",
    landsOn: { season: 1, episode: 29 },
  };
  const run = async (state: Partial<ActivePlaybackState>) => {
    const calls: string[] = [];
    const deps = createDeps(calls);
    const dispatched: unknown[] = [];
    const base = deps.stateManager.getState();
    const outcome = await dispatchActivePlaybackCommand("play-skipped", {
      deps: {
        ...deps,
        playerControl: {
          ...deps.playerControl,
          selectCurrentPlaybackEpisode: async (episode) => {
            calls.push(`select:${episode.season}:${episode.episode}`);
            return true;
          },
        },
        stateManager: {
          getState: () => ({ ...base, ...state }),
          dispatch: (transition) => void dispatched.push(transition),
        },
      },
      capabilities: MANAGED_MPV_CAPABILITIES,
      canGoNext: true,
      canGoPrevious: true,
      canToggleAutoplay: true,
    });
    return { outcome, calls, dispatched };
  };

  test("opens the first skipped episode", async () => {
    const { outcome, calls } = await run({ episodeNavigation: { skipped } });
    expect(outcome).toBe("handled");
    expect(calls).toEqual(["select:1:26"]);
  });

  test("during the countdown it answers the countdown instead of moving the player", async () => {
    const autoNext = { kind: "episode", label: "S1 E29", secondsLeft: 3, secondsTotal: 5 } as const;
    const { calls, dispatched } = await run({ episodeNavigation: { skipped }, autoNext });
    expect(calls).toEqual([]);
    expect(dispatched).toEqual([
      { type: "SET_AUTO_NEXT", notice: { ...autoNext, answer: "skipped" } },
    ]);
  });

  test("does nothing when nothing is skipped", async () => {
    const { outcome, calls } = await run({ episodeNavigation: {} });
    expect(outcome).toBe("ignored");
    expect(calls).toEqual([]);
  });
});
