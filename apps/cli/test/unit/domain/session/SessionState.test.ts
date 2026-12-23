import { describe, expect, test } from "bun:test";

import { resolveEscTransition, resolveRootShellSurface } from "@/app-shell/root-shell-state";
import { parseCommand, resolveCommands } from "@/domain/session/command-registry";
import {
  createInitialState,
  isPlaybackSessionActive,
  isPlaybackTransportStarted,
  reduceState,
} from "@/domain/session/SessionState";

describe("SessionState playback activity", () => {
  test("treats paused playback as an active session", () => {
    expect(isPlaybackSessionActive("paused")).toBeTrue();
    expect(isPlaybackSessionActive("playing")).toBeTrue();
    expect(isPlaybackSessionActive("idle")).toBeFalse();
    expect(isPlaybackSessionActive("finished")).toBeFalse();
    expect(isPlaybackSessionActive("error")).toBeFalse();
  });

  test("transport-started excludes the bootstrap states a session-active check includes", () => {
    // The distinction that matters: both are true for a live session, but only
    // isPlaybackSessionActive() counts loading/ready. Collapsing the two makes
    // the loading shell announce itself as playing mid-bootstrap.
    for (const bootstrapping of ["loading", "ready"] as const) {
      expect(isPlaybackSessionActive(bootstrapping)).toBeTrue();
      expect(isPlaybackTransportStarted(bootstrapping)).toBeFalse();
    }

    for (const started of ["buffering", "seeking", "stalled", "playing", "paused"] as const) {
      expect(isPlaybackTransportStarted(started)).toBeTrue();
    }

    for (const inactive of ["idle", "finished", "error"] as const) {
      expect(isPlaybackTransportStarted(inactive)).toBeFalse();
    }
  });
});

describe("SessionState overlays", () => {
  test("stores clears and resets playback problem state", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });
    state = reduceState(state, {
      type: "SET_PLAYBACK_PROBLEM",
      problem: {
        stage: "mpv",
        severity: "recoverable",
        cause: "expired-stream",
        userMessage: "The stream expired.",
        recommendedAction: "refresh",
        secondaryActions: ["diagnostics"],
      },
    });

    expect(state.playbackProblem?.cause).toBe("expired-stream");

    state = reduceState(state, { type: "CLEAR_PLAYBACK_PROBLEM" });
    expect(state.playbackProblem).toBeNull();

    state = reduceState(state, {
      type: "SET_PLAYBACK_PROBLEM",
      problem: {
        stage: "provider-resolve",
        severity: "recoverable",
        cause: "no-stream",
        userMessage: "No stream.",
        recommendedAction: "pick-stream",
        secondaryActions: ["try-next-provider"],
      },
    });
    state = reduceState(state, { type: "SET_PLAYBACK_STATUS", status: "loading" });

    expect(state.playbackProblem).toBeNull();
  });

  test("keeps a shallow overlay stack and closes the top overlay first", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    state = reduceState(state, {
      type: "OPEN_OVERLAY",
      overlay: { type: "settings" },
    });
    state = reduceState(state, {
      type: "OPEN_OVERLAY",
      overlay: { type: "confirm", message: "Apply now?" },
    });

    expect(state.activeModals.map((modal) => modal.type)).toEqual(["settings", "confirm"]);

    state = reduceState(state, { type: "CLOSE_TOP_OVERLAY" });
    expect(state.activeModals.map((modal) => modal.type)).toEqual(["settings"]);

    state = reduceState(state, { type: "CLOSE_TOP_OVERLAY" });
    expect(state.activeModals).toHaveLength(0);
  });

  test("replaces the active root overlay without stacking duplicate panels", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    state = reduceState(state, {
      type: "OPEN_OVERLAY",
      overlay: { type: "settings" },
    });
    state = reduceState(state, {
      type: "REPLACE_TOP_OVERLAY",
      overlay: { type: "history", initialFilterMode: "watching" },
    });

    expect(state.activeModals).toEqual([{ type: "history", initialFilterMode: "watching" }]);

    state = reduceState(state, {
      type: "REPLACE_TOP_OVERLAY",
      overlay: { type: "library", view: "queue" },
    });

    expect(state.activeModals).toEqual([{ type: "library", view: "queue" }]);
  });

  test("opening the same root overlay twice updates it instead of stacking it", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    state = reduceState(state, {
      type: "OPEN_OVERLAY",
      overlay: { type: "history", initialFilterMode: "all" },
    });
    state = reduceState(state, {
      type: "OPEN_OVERLAY",
      overlay: { type: "history", initialFilterMode: "watching" },
    });

    expect(state.activeModals).toEqual([{ type: "history", initialFilterMode: "watching" }]);
  });

  test("opening a different root overlay type pushes so Esc can return", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    state = reduceState(state, {
      type: "OPEN_OVERLAY",
      overlay: { type: "notifications" },
    });
    state = reduceState(state, {
      type: "OPEN_OVERLAY",
      overlay: { type: "help" },
    });

    expect(state.activeModals).toEqual([{ type: "notifications" }, { type: "help" }]);

    state = reduceState(state, { type: "CLOSE_TOP_OVERLAY" });
    expect(state.activeModals).toEqual([{ type: "notifications" }]);
  });

  test("opening a different root overlay type pushes so Esc can return", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    state = reduceState(state, {
      type: "OPEN_OVERLAY",
      overlay: { type: "notifications" },
    });
    state = reduceState(state, {
      type: "OPEN_OVERLAY",
      overlay: { type: "help" },
    });

    expect(state.activeModals).toEqual([{ type: "notifications" }, { type: "help" }]);

    state = reduceState(state, { type: "CLOSE_TOP_OVERLAY" });
    expect(state.activeModals).toEqual([{ type: "notifications" }]);
  });

  test("replace opens the overlay when no panel is active", () => {
    const state = reduceState(
      createInitialState("vidking", "allanime", {
        anime: { audio: "original", subtitle: "en" },
        series: { audio: "original", subtitle: "none" },
        movie: { audio: "original", subtitle: "en" },
      }),
      { type: "REPLACE_TOP_OVERLAY", overlay: { type: "notifications" } },
    );

    expect(state.activeModals).toEqual([{ type: "notifications" }]);
  });

  test("stores picker state result and closes only the resolved picker", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    state = reduceState(state, {
      type: "OPEN_PICKER",
      picker: {
        id: "subtitle:1",
        type: "subtitle_picker",
        options: [
          { value: "a", label: "Subtitle A" },
          { value: "b", label: "Subtitle B" },
        ],
      },
    });
    state = reduceState(state, {
      type: "UPDATE_PICKER_FILTER",
      id: "subtitle:1",
      filterQuery: "b",
    });
    state = reduceState(state, {
      type: "MOVE_PICKER_SELECTION",
      id: "subtitle:1",
      delta: 1,
    });

    const picker = state.activeModals.at(-1);
    expect(picker?.type).toBe("subtitle_picker");
    if (picker?.type === "subtitle_picker") {
      expect(picker.filterQuery).toBe("b");
      expect(picker.selectedIndex).toBe(1);
    }

    state = reduceState(state, {
      type: "RESOLVE_PICKER",
      id: "subtitle:1",
      value: "b",
    });

    expect(state.activeModals).toHaveLength(0);
    expect(state.pickerResult).toEqual({ type: "selected", id: "subtitle:1", value: "b" });
  });

  test("cancels picker into an inspectable result", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });
    state = reduceState(state, {
      type: "OPEN_PICKER",
      picker: {
        id: "season:1",
        type: "season_picker",
        currentSeason: 1,
        options: [{ value: "1", label: "Season 1" }],
      },
    });
    state = reduceState(state, { type: "CANCEL_PICKER", id: "season:1" });

    expect(state.activeModals).toHaveLength(0);
    expect(state.pickerResult).toEqual({ type: "cancelled", id: "season:1" });
  });

  test("season picker opens on the current season instead of row zero", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    state = reduceState(state, {
      type: "OPEN_PICKER",
      picker: {
        id: "season:2",
        type: "season_picker",
        currentSeason: 2,
        initialIndex: 1,
        options: [
          { value: "1", label: "Season 1" },
          { value: "2", label: "Season 2" },
        ],
      },
    });

    const picker = state.activeModals.at(-1);
    expect(picker?.type).toBe("season_picker");
    if (picker?.type === "season_picker") {
      expect(picker.selectedIndex).toBe(1);
    }
  });

  test("a picker miss stays unhighlighted instead of inviting row zero", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    state = reduceState(state, {
      type: "OPEN_PICKER",
      picker: {
        id: "episode:miss",
        type: "episode_picker",
        season: 1,
        initialIndex: -1,
        options: [{ value: "1", label: "Episode 1" }],
      },
    });

    const picker = state.activeModals.at(-1);
    expect(picker?.type).toBe("episode_picker");
    if (picker?.type === "episode_picker") {
      // -1 renders no highlight and Enter on it is a no-op; the old clamp
      // highlighted row zero and invited playback of the wrong episode.
      expect(picker.selectedIndex).toBe(-1);
    }
  });

  test("cancelling an episode picker opened from history returns to history", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    state = reduceState(state, {
      type: "OPEN_OVERLAY",
      overlay: { type: "history", initialFilterMode: "watching" },
    });
    state = reduceState(state, {
      type: "OPEN_PICKER",
      picker: {
        id: "episode:history",
        type: "episode_picker",
        season: 1,
        options: [{ value: "7", label: "Episode 7" }],
      },
    });
    state = reduceState(state, { type: "CANCEL_PICKER", id: "episode:history" });

    expect(state.activeModals).toEqual([{ type: "history", initialFilterMode: "watching" }]);
    expect(state.pickerResult).toEqual({ type: "cancelled", id: "episode:history" });
  });

  test("updates default providers without mutating the current provider directly", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    state = reduceState(state, {
      type: "SET_DEFAULT_PROVIDER",
      mode: "anime",
      provider: "anivibe",
    });

    expect(state.defaultProviders.series).toBe("vidking");
    expect(state.defaultProviders.anime).toBe("anivibe");
    expect(state.provider).toBe("vidking");
  });

  test("resets session-only playback pauses when a new title is selected or content is cleared", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    state = reduceState(state, {
      type: "SET_SESSION_AUTOPLAY_PAUSED",
      paused: true,
    });
    state = reduceState(state, {
      type: "SET_SESSION_AUTOSKIP_PAUSED",
      paused: true,
    });
    state = reduceState(state, {
      type: "SELECT_TITLE",
      title: {
        id: "1668",
        type: "series",
        name: "Friends",
      },
    });

    expect(state.autoplaySessionPaused).toBe(false);
    expect(state.autoskipSessionPaused).toBe(false);

    state = reduceState(state, {
      type: "SET_SESSION_AUTOPLAY_PAUSED",
      paused: true,
    });
    state = reduceState(state, {
      type: "SET_SESSION_AUTOSKIP_PAUSED",
      paused: true,
    });
    state = reduceState(state, {
      type: "SET_SESSION_STOP_AFTER_CURRENT",
      enabled: true,
    });
    state = reduceState(state, { type: "RESET_CONTENT" });

    expect(state.autoplaySessionPaused).toBe(false);
    expect(state.autoskipSessionPaused).toBe(false);
    expect(state.stopAfterCurrent).toBe(false);
  });

  test("tracks tried fallback providers per episode so Shift+F walks forward instead of looping", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    state = reduceState(state, {
      type: "RECORD_FALLBACK_TRIED_PROVIDERS",
      providerIds: ["vidking", "rivestream"],
    });
    // Duplicates collapse — the engine emits the full attempt list each cycle.
    state = reduceState(state, {
      type: "RECORD_FALLBACK_TRIED_PROVIDERS",
      providerIds: ["vidking", "miruro"],
    });

    expect(state.fallbackTriedProviderIds).toEqual(["vidking", "rivestream", "miruro"]);

    // Picking a different episode starts a fresh cycle — the tried list is
    // per-episode, not per-session, so Shift+F on the new episode offers every
    // provider again.
    state = reduceState(state, {
      type: "SELECT_EPISODE",
      episode: { season: 1, episode: 2 },
    });

    expect(state.fallbackTriedProviderIds).toEqual([]);
  });

  test("Esc closes the top overlay when one is open", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    state = reduceState(state, {
      type: "OPEN_OVERLAY",
      overlay: { type: "help" },
    });
    expect(resolveEscTransition(state)).toEqual({ type: "CLOSE_TOP_OVERLAY" });
  });

  test("Esc is a no-op when no overlay is open", () => {
    const state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });
    expect(resolveEscTransition(state)).toBeNull();
  });

  test("a root-owned overlay opened over mounted root content takes the full screen", () => {
    // Browse / post-play / picker sessions do not composite root-owned overlays
    // themselves, so an open overlay must escape to the full-screen root-overlay
    // surface instead of being hidden under the mounted session. Previously only
    // tracks_panel escaped, which silently dropped every other submenu.
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });
    state = reduceState(state, {
      type: "OPEN_OVERLAY",
      overlay: { type: "diagnostics" },
    });

    expect(
      resolveRootShellSurface(state, {
        hasRootContent: true,
        hasMountedScreen: false,
      }),
    ).toBe("root-overlay");
  });

  test("a picker mounted over a root overlay takes the screen", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });
    state = reduceState(state, {
      type: "OPEN_OVERLAY",
      overlay: { type: "history" },
    });

    expect(
      resolveRootShellSurface(state, {
        hasRootContent: true,
        hasMountedScreen: false,
        rootContentKind: "picker",
      }),
    ).toBe("root-content");
  });

  test("mounted root content stays primary when no root-owned overlay is open", () => {
    const state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    expect(
      resolveRootShellSurface(state, {
        hasRootContent: true,
        hasMountedScreen: false,
      }),
    ).toBe("root-content");
  });

  test("a picker mounted during playback takes over instead of hiding under it", () => {
    // The `m` title-control menu mounts through openListShell -> mountRootContent
    // while playback is loading/playing. Returning "playback" here rendered the
    // playback surface on top and the menu looked dead.
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });
    state = reduceState(state, { type: "SET_PLAYBACK_STATUS", status: "playing" });

    expect(
      resolveRootShellSurface(state, {
        hasRootContent: true,
        hasMountedScreen: false,
        rootContentKind: "picker",
      }),
    ).toBe("root-content");

    // A non-picker session (browse/post-play) must never mask live playback.
    expect(
      resolveRootShellSurface(state, {
        hasRootContent: true,
        hasMountedScreen: false,
        rootContentKind: "browse",
      }),
    ).toBe("playback");

    // Without a mounted picker, playback still owns the surface.
    expect(
      resolveRootShellSurface(state, {
        hasRootContent: false,
        hasMountedScreen: false,
      }),
    ).toBe("playback");
  });
});

describe("SessionState responsive layout", () => {
  test("auto-collapses the companion pane on narrow terminals and restores it when width returns", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    expect(state.layout.breakpoint).toBe("wide");
    expect(state.layout.companion.visible).toBe(true);

    state = reduceState(state, {
      type: "SET_TERMINAL_SIZE",
      columns: 88,
      rows: 24,
    });

    expect(state.layout.breakpoint).toBe("narrow");
    expect(state.layout.companion.visible).toBe(false);
    expect(state.layout.companion.autoCollapsed).toBe(true);
    expect(state.layout.note).toContain("collapsed");

    state = reduceState(state, {
      type: "SET_TERMINAL_SIZE",
      columns: 150,
      rows: 40,
    });

    expect(state.layout.breakpoint).toBe("wide");
    expect(state.layout.companion.visible).toBe(true);
    expect(state.layout.companion.autoCollapsed).toBe(false);
  });

  test("keeps text details before image preview as the terminal gets tighter", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    state = reduceState(state, { type: "SET_IMAGE_SUPPORT", supported: true });
    expect(state.layout.details.visible).toBe(true);
    expect(state.layout.details.imageVisible).toBe(true);

    state = reduceState(state, {
      type: "SET_TERMINAL_SIZE",
      columns: 118,
      rows: 30,
    });

    expect(state.layout.breakpoint).toBe("medium");
    expect(state.layout.companion.visible).toBe(true);
    expect(state.layout.details.visible).toBe(true);
    expect(state.layout.details.imageVisible).toBe(false);
    expect(state.layout.details.imageAutoCollapsed).toBe(true);
  });

  test("respects a user-collapsed companion pane even after the terminal becomes wide again", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    state = reduceState(state, { type: "TOGGLE_COMPANION_PANE" });
    expect(state.layout.companion.visible).toBe(false);
    expect(state.layout.companion.userCollapsed).toBe(true);

    state = reduceState(state, {
      type: "SET_TERMINAL_SIZE",
      columns: 88,
      rows: 24,
    });
    state = reduceState(state, {
      type: "SET_TERMINAL_SIZE",
      columns: 150,
      rows: 40,
    });

    expect(state.layout.companion.visible).toBe(false);
    expect(state.layout.companion.userCollapsed).toBe(true);
  });
});

describe("command availability", () => {
  test("parses playback recovery streams and provider fallback commands", () => {
    expect(parseCommand("/recover")?.id).toBe("recover");
    expect(parseCommand("/fix")?.id).toBe("recover");
    expect(parseCommand("/recompute")?.id).toBe("recompute");
    expect(parseCommand("/bypass-cache")?.id).toBe("recompute");
    expect(parseCommand("/audio")?.id).toBe("audio");
    expect(parseCommand("/fallback")?.id).toBe("fallback");
    expect(parseCommand("/f")?.id).toBe("fallback");
    expect(parseCommand("/provider")?.id).toBe("provider");
  });

  test("enables streams only when provider stream candidates exist", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });
    state = reduceState(state, {
      type: "SELECT_TITLE",
      title: {
        id: "1396",
        type: "series",
        name: "Breaking Bad",
      },
    });
    state = reduceState(state, {
      type: "SELECT_EPISODE",
      episode: { season: 1, episode: 2 },
    });

    const emptyCommands = resolveCommands(state, ["audio"]);
    expect(emptyCommands[0]?.enabled).toBe(false);
    expect(emptyCommands[0]?.reason).toContain("nothing to choose from");

    state = reduceState(state, {
      type: "SET_STREAM",
      stream: {
        url: "https://cdn.example/1080.m3u8",
        timestamp: Date.now(),
        providerResolveResult: {
          providerId: "vidking",
          selectedStreamId: "stream-1080",
          streams: [{ id: "stream-1080" }],
        },
      } as never,
    });

    const streamCommands = resolveCommands(state, ["audio"]);
    expect(streamCommands[0]?.enabled).toBe(true);
  });

  test("recompute is available for the current episode even before stream inventory exists", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });
    expect(resolveCommands(state, ["recompute"])[0]?.enabled).toBe(false);

    state = reduceState(state, {
      type: "SELECT_TITLE",
      title: {
        id: "1396",
        type: "series",
        name: "Breaking Bad",
      },
    });
    state = reduceState(state, {
      type: "SELECT_EPISODE",
      episode: { season: 1, episode: 2 },
    });

    const recomputeCommands = resolveCommands(state, ["recompute"]);
    expect(recomputeCommands[0]?.enabled).toBe(true);
  });

  test("recovery is available only during active or failed playback states", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });
    expect(resolveCommands(state, ["recover"])[0]?.enabled).toBe(false);

    state = reduceState(state, {
      type: "SET_PLAYBACK_STATUS",
      status: "stalled",
    });
    expect(resolveCommands(state, ["recover"])[0]?.enabled).toBe(true);

    state = reduceState(state, {
      type: "SET_PLAYBACK_STATUS",
      status: "error",
      error: "Stream expired",
    });
    expect(resolveCommands(state, ["recover"])[0]?.enabled).toBe(true);
  });

  test("explains unavailable commands instead of hiding them", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });
    state = reduceState(state, { type: "SET_IMAGE_SUPPORT", supported: true });
    state = reduceState(state, {
      type: "SELECT_TITLE",
      title: {
        id: "1396",
        type: "series",
        name: "Breaking Bad",
      },
    });
    state = reduceState(state, {
      type: "SELECT_EPISODE",
      episode: { season: 1, episode: 2 },
    });
    state = reduceState(state, {
      type: "SET_EPISODE_NAVIGATION",
      navigation: {
        hasPrevious: true,
        hasNext: false,
        hasNextSeason: false,
        nextUnavailableReason: "No later episode is out yet.",
      },
    });
    state = reduceState(state, {
      type: "OPEN_OVERLAY",
      overlay: { type: "settings" },
    });

    const commands = resolveCommands(state);
    const byId = new Map(commands.map((command) => [command.id, command]));

    expect(byId.get("provider")?.enabled).toBe(true);
    expect(byId.get("toggle-autoplay")?.enabled).toBe(true);
    expect(byId.get("toggle-autoplay")?.label).toBe("Pause Autoplay");
    expect(byId.get("replay")?.enabled).toBe(true);
    expect(byId.get("previous")?.enabled).toBe(true);
    expect(byId.get("next")?.enabled).toBe(false);
    expect(byId.get("next")?.reason).toContain("No later episode is out yet");
    expect(byId.get("quit")?.enabled).toBe(false);
    expect(byId.get("quit")?.reason).toContain("Close this first");
    expect(byId.get("image-pane")?.enabled).toBe(true);

    state = reduceState(state, {
      type: "SET_SESSION_AUTOPLAY_PAUSED",
      paused: true,
    });

    const pausedCommands = resolveCommands(state);
    const pausedById = new Map(pausedCommands.map((command) => [command.id, command]));
    expect(pausedById.get("toggle-autoplay")?.label).toBe("Resume Autoplay");
  });

  test("allows autoplay toggle while playback is resolving", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });
    state = reduceState(state, {
      type: "SELECT_TITLE",
      title: { id: "1396", type: "series", name: "Breaking Bad" },
    });
    state = reduceState(state, {
      type: "SELECT_EPISODE",
      episode: { season: 1, episode: 2 },
    });
    state = reduceState(state, { type: "SET_PLAYBACK_STATUS", status: "loading" });

    const command = resolveCommands(state, ["toggle-autoplay"])[0];

    expect(command?.enabled).toBe(true);
  });
});

describe("root shell surface selection", () => {
  test("prefers a root-owned overlay over a stale mounted helper shell", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    state = reduceState(state, {
      type: "OPEN_OVERLAY",
      overlay: { type: "diagnostics" },
    });

    expect(resolveRootShellSurface(state, { hasRootContent: false, hasMountedScreen: true })).toBe(
      "root-overlay",
    );
  });

  test("treats provider picker as a root-owned overlay surface too", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    state = reduceState(state, {
      type: "OPEN_OVERLAY",
      overlay: {
        type: "provider_picker",
        currentProvider: "vidking",
        lane: "series",
      },
    });

    expect(resolveRootShellSurface(state, { hasRootContent: false, hasMountedScreen: true })).toBe(
      "root-overlay",
    );
    expect(resolveEscTransition(state)).toEqual({ type: "CLOSE_TOP_OVERLAY" });
  });

  test("treats settings as a root-owned overlay surface too", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    state = reduceState(state, {
      type: "OPEN_OVERLAY",
      overlay: { type: "settings" },
    });

    expect(resolveRootShellSurface(state, { hasRootContent: false, hasMountedScreen: true })).toBe(
      "root-overlay",
    );
    expect(resolveEscTransition(state)).toEqual({ type: "CLOSE_TOP_OVERLAY" });
  });

  test("treats season picker as a root-owned overlay surface too", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    state = reduceState(state, {
      type: "OPEN_OVERLAY",
      overlay: {
        type: "season_picker",
        currentSeason: 2,
        options: [
          { value: "1", label: "Season 1" },
          { value: "2", label: "Season 2  ·  current" },
        ],
      },
    });

    expect(resolveRootShellSurface(state, { hasRootContent: false, hasMountedScreen: true })).toBe(
      "root-overlay",
    );
    expect(resolveEscTransition(state)).toEqual({ type: "CLOSE_TOP_OVERLAY" });
  });

  test("treats subtitle picker as a root-owned overlay surface too", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    state = reduceState(state, {
      type: "OPEN_OVERLAY",
      overlay: {
        type: "subtitle_picker",
        options: [{ value: "https://example.com/sub.srt", label: "English" }],
      },
    });

    expect(resolveRootShellSurface(state, { hasRootContent: false, hasMountedScreen: true })).toBe(
      "root-overlay",
    );
    expect(resolveEscTransition(state)).toEqual({ type: "CLOSE_TOP_OVERLAY" });
  });

  test("treats episode picker as a root-owned overlay surface too", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    state = reduceState(state, {
      type: "OPEN_OVERLAY",
      overlay: {
        type: "episode_picker",
        season: 1,
        options: [{ value: "2", label: "Episode 2  ·  Grilled" }],
      },
    });

    expect(resolveRootShellSurface(state, { hasRootContent: false, hasMountedScreen: true })).toBe(
      "root-overlay",
    );
    expect(resolveEscTransition(state)).toEqual({ type: "CLOSE_TOP_OVERLAY" });
  });

  test("prefers root content over mounted helper screens when browse or playback is active", () => {
    const state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });

    expect(resolveRootShellSurface(state, { hasRootContent: true, hasMountedScreen: true })).toBe(
      "root-content",
    );
  });

  test("keeps playback loading as the top surface even when root content exists", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });
    state = reduceState(state, { type: "SET_PLAYBACK_STATUS", status: "loading" });

    expect(resolveRootShellSurface(state, { hasRootContent: true, hasMountedScreen: true })).toBe(
      "playback",
    );
  });

  test("prefers tracks panel overlay over playback while mpv keeps running", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });
    state = reduceState(state, { type: "SET_PLAYBACK_STATUS", status: "playing" });
    state = reduceState(state, {
      type: "OPEN_OVERLAY",
      overlay: {
        id: "tracks:1",
        type: "tracks_panel",
        groups: [],
        favorites: [],
      },
    });

    expect(resolveRootShellSurface(state, { hasRootContent: false, hasMountedScreen: true })).toBe(
      "root-overlay",
    );
  });

  test("SET_EPISODE_REQUEST arms a one-shot pick that SELECT_TITLE cannot inherit", () => {
    let state = createInitialState("vidking", "allanime", {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    });
    expect(state.episodeRequest).toBeNull();

    state = reduceState(state, {
      type: "SET_EPISODE_REQUEST",
      episode: { season: 2, episode: 5 },
    });
    expect(state.episodeRequest).toEqual({ season: 2, episode: 5 });

    // The request is bound to the title it was asked for — the next SELECT_TITLE
    // clears it so `-e 5` can never leak into an unrelated pick.
    state = reduceState(state, {
      type: "SELECT_TITLE",
      title: { id: "999", type: "series", name: "Next Title" },
    });
    expect(state.episodeRequest).toBeNull();
  });
});

test("session track choices survive source and episode changes but reset for another title", () => {
  let state = createInitialState("vidlink", "allmanga", {
    anime: { audio: "original", subtitle: "en" },
    series: { audio: "original", subtitle: "en" },
    movie: { audio: "original", subtitle: "en" },
  });
  const title = { id: "1396", name: "Series", type: "series" as const };
  state = reduceState(state, { type: "SELECT_TITLE", title });
  state = reduceState(state, {
    type: "SET_SESSION_TRACK_PREFERENCES",
    preferences: { subtitle: "none" },
  });
  state = reduceState(state, {
    type: "SET_SESSION_TRACK_PREFERENCES",
    preferences: { quality: "720p" },
  });
  state = reduceState(state, { type: "SELECT_EPISODE", episode: { season: 1, episode: 2 } });
  state = reduceState(state, { type: "SELECT_TITLE", title });
  expect(state.playbackTrackPreferences).toEqual({ subtitle: "none", quality: "720p" });
  state = reduceState(state, { type: "SELECT_TITLE", title: { ...title, id: "other" } });
  expect(state.playbackTrackPreferences).toEqual({});
});
