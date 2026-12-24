import { isLocalPlaybackStream } from "@/domain/playback/local-playback-stream";
import { getModeSwitchTarget } from "@/domain/session/mode-target";
import { applyOfflineCommandAvailability } from "@/domain/session/offline-command-availability";

import { COMMANDS, type AppCommand, type AppCommandId } from "./command-list";
import { rankFuzzyMatches } from "./fuzzy-match";
import { isPlaybackSessionActive, type SessionState } from "./SessionState";
import { TYPED_ONLY } from "./typed-only-commands";

export { COMMANDS, type AppCommand, type AppCommandId };

export type ResolvedAppCommand = AppCommand & {
  readonly enabled: boolean;
  readonly reason?: string;
  /** Not worth a line in the list, but found the moment someone types it. */
  readonly typedOnly?: boolean;
};

export const COMMAND_CONTEXTS = {
  rootOverlay: [
    "continue",
    "watch",
    "watchlist",
    "playlists",
    "up-next",
    "stats",
    "library",
    "downloads",
    "notifications",
    "calendar",
    "history",
    "clear-history",
    // Beside the queue view these say "select a title/episode first" when
    // nothing is selected, which is better discovery than not listing them.
    "playlist-add",
    "queue-season",
    "setup",
    "settings",
    "theme",
    "image-pane",
    "pet",
    "call-kanna",
    "welcome",
    "sync",
    "provider",
    "providers",
    "presence",
    "analytics",
    "analytics-show",
    "diagnostics",
    "export-diagnostics",
    "report-issue",
    "docs",
    "help",
    "guide",
    "whats-new",
    "about",
    "update",
    "search",
  ],
  activePlayback: [
    "recover",
    "recompute",
    "fallback",
    "play-local",
    "watch-online",
    "source",
    "quality",
    "audio",
    "subtitle",
    "memory",
    "mark-anime",
    "mark-series",
    "share",
    "share-qr",
    "bookmark",
    "follow",
    "unfollow",
    "mute",
    "mark-watched",
    "mark-unwatched",
    "mark-season-watched",
    "mark-up-to-episode",
    "pick-episode",
    "download",
    // Reachable from browse, rootOverlay, and postPlayback but not here, so the
    // queue could not be seen or edited during the one activity that consumes
    // it. `openRootQueueSelection` already handles being opened over playback.
    "up-next",
    "playlist-add",
    "queue-season",
    "next",
    "previous",
    "toggle-autoplay",
    "toggle-autoskip",
    "stop-after-current",
    "sleep",
    "downloads",
    "library",
    "notifications",
    "calendar",
    "history",
    "stats",
    "diagnostics",
    "export-diagnostics",
    "report-issue",
    "clear-cache",
    "reset-provider-health",
    "docs",
    "settings",
    "theme",
    "providers",
    "presence",
    "analytics",
    "analytics-show",
    "setup",
    "help",
    "guide",
    "whats-new",
    "menu",
    "about",
    "update",
    "search",
    "quit",
  ],
  postPlayback: [
    "next",
    "replay",
    "mark-anime",
    "mark-series",
    "share",
    "share-qr",
    "bookmark",
    "follow",
    "unfollow",
    "mute",
    "mark-watched",
    "mark-unwatched",
    "mark-season-watched",
    "mark-up-to-episode",
    "pick-episode",
    "download",
    "library",
    "downloads",
    "notifications",
    "watchlist",
    "playlists",
    "up-next",
    "playlist-add",
    "queue-season",
    "stats",
    "recommendation",
    "calendar",
    "anime-calendar",
    "series-calendar",
    "search",
    "history",
    "recover",
    "recompute",
    "fallback",
    "source",
    "quality",
    "audio",
    "subtitle",
    "toggle-autoplay",
    "toggle-autoskip",
    "stop-after-current",
    "sleep",
    "previous",
    "next-season",
    "provider",
    "toggle-mode",
    "series-mode",
    "anime-mode",
    "youtube-mode",
    "sync",
    "diagnostics",
    "export-diagnostics",
    "report-issue",
    "clear-cache",
    "reset-provider-health",
    "docs",
    "settings",
    "theme",
    "providers",
    "presence",
    "analytics",
    "analytics-show",
    "setup",
    "help",
    "guide",
    "whats-new",
    "menu",
    "about",
    "update",
    "quit",
  ],
  /**
   * Commands offered while a modal picker owns the screen.
   *
   * A picker is a question the shell is waiting on, so the set is limited to
   * overlays that open, inform, and return. Anything that starts playback or
   * moves to another catalog surface would strand that question with no way
   * back to it.
   */
  modalPicker: [
    "settings",
    "providers",
    "presence",
    "analytics",
    "analytics-show",
    "notifications",
    "history",
    "stats",
    "library",
    "downloads",
    "diagnostics",
    "export-diagnostics",
    "report-issue",
    "docs",
    "help",
    "guide",
    "whats-new",
    "about",
    "search",
    "quit",
  ],
} as const satisfies Record<string, readonly AppCommandId[]>;

export type CommandContextId = keyof typeof COMMAND_CONTEXTS;

export function parseCommand(input: string): AppCommand | null {
  const normalized = input.trim().replace(/^\//, "").toLowerCase();
  if (!normalized) return null;
  return COMMANDS.find((command) => command.aliases.includes(normalized)) ?? null;
}

export function suggestCommands(
  input: string,
  allowed: readonly AppCommandId[],
): readonly AppCommand[] {
  const normalized = input.trim().replace(/^\//, "").toLowerCase();
  const pool = COMMANDS.filter((command) => allowed.includes(command.id));
  if (!normalized) return pool;
  return rankFuzzyMatches(pool, normalized, (command) => [
    ...command.aliases.map((alias, index) => ({
      value: alias,
      weight: index === 0 ? -8 : 6,
    })),
    { value: command.label, weight: 0 },
    { value: command.description, weight: 14 },
  ]);
}

export function resolveCommands(
  state: SessionState,
  allowed: readonly AppCommandId[] = COMMANDS.map((command) => command.id),
  options?: {
    /** Mark the rarely used commands, so a list shows them only once they are typed. */
    readonly shortList?: boolean;
    readonly offline?: boolean;
  },
): readonly ResolvedAppCommand[] {
  return allowed.flatMap((id) => {
    const command = COMMANDS.find((candidate) => candidate.id === id);
    if (!command) return [];
    const resolved = {
      ...resolveCommandPresentation(command, state),
      ...resolveCommandState(command.id, state),
      typedOnly: options?.shortList === true && TYPED_ONLY.has(id),
    };
    return [applyOfflineCommandAvailability(resolved, options?.offline ?? false)];
  });
}

export function resolveCommandContext(
  state: SessionState,
  context: CommandContextId,
  options?: { readonly offline?: boolean },
): readonly ResolvedAppCommand[] {
  return resolveCommands(state, COMMAND_CONTEXTS[context], options);
}

function resolveCommandPresentation(command: AppCommand, state: SessionState): AppCommand {
  if (command.id === "toggle-mode") {
    const target = getModeSwitchTarget(state);
    const labelByMode = {
      series: "Series & Films",
      anime: "Anime",
      youtube: "YouTube",
    } as const;
    const descriptionByMode = {
      series: "Search series and films",
      anime: "Search anime",
      youtube: "Search YouTube",
    } as const;
    return {
      ...command,
      label: labelByMode[target.mode],
      description: descriptionByMode[target.mode],
    };
  }

  if (command.id === "next" && state.episodeNavigation.nextLabel) {
    return {
      ...command,
      label: `Next ${state.episodeNavigation.nextLabel}`,
      description: "Play the next episode",
    };
  }

  if (command.id === "previous" && state.episodeNavigation.previousLabel) {
    return {
      ...command,
      label: `Previous ${state.episodeNavigation.previousLabel}`,
      description: "Play the previous episode",
    };
  }

  if (command.id === "next-season" && state.episodeNavigation.nextSeasonLabel) {
    return {
      ...command,
      label: `Next Season ${state.episodeNavigation.nextSeasonLabel}`,
      description: "Play the next season",
    };
  }

  if (command.id === "toggle-autoplay") {
    return {
      ...command,
      label: state.autoplaySessionPaused ? "Resume Autoplay" : "Pause Autoplay",
      description: state.autoplaySessionPaused
        ? "Play episodes one after another again"
        : "Stop after each episode",
    };
  }

  if (command.id === "toggle-autoskip") {
    return {
      ...command,
      label: state.autoskipSessionPaused ? "Resume Autoskip" : "Pause Autoskip",
      description: state.autoskipSessionPaused
        ? "Skip intros and credits again"
        : "Stop skipping intros and credits",
    };
  }

  if (command.id === "stop-after-current") {
    return {
      ...command,
      label: state.stopAfterCurrent ? "Keep Playing" : "Stop After Current Episode",
      description: state.stopAfterCurrent
        ? "Carry on after this episode"
        : "Finish this episode, then stop",
    };
  }

  return command;
}

type ResolvedCommandState = {
  readonly enabled: boolean;
  readonly reason?: string;
};

function resolveCommandState(id: AppCommandId, state: SessionState): ResolvedCommandState {
  const hasEpisode = state.currentEpisode !== null;
  const inSeriesContext = state.currentTitle?.type === "series" && hasEpisode;
  const resolving =
    state.playbackStatus === "loading" ||
    state.playbackStatus === "ready" ||
    state.playbackStatus === "buffering" ||
    state.playbackStatus === "seeking" ||
    state.playbackStatus === "stalled";
  const hasOverlay = state.activeModals.length > 0;
  const hasStreamCandidates = Boolean(state.stream?.providerResolveResult?.streams.length);
  const hasMediaTrackChoices = Boolean(
    hasStreamCandidates ||
    state.stream?.subtitleList?.length ||
    state.stream?.providerResolveResult?.subtitles.length,
  );
  const hasResolvedStream = Boolean(state.stream?.url);
  const playbackCanRecover =
    isPlaybackSessionActive(state.playbackStatus) || state.playbackStatus === "error";

  switch (id) {
    case "setup":
    case "search":
    case "filters":
    case "trending":
    case "recommendation":
    case "calendar":
    case "anime-calendar":
    case "series-calendar":
    case "random":
    case "surprise":
    case "settings":
    case "theme":
    case "presence":
    case "analytics":
    case "analytics-show":
    case "notifications":
    case "history":
    case "diagnostics":
    case "docs":
    case "help":
    case "guide":
    case "whats-new":
    case "about":
    case "update":
    case "clear-cache":
    case "reset-provider-health":
    case "clear-history":
    case "export-diagnostics":
    case "report-issue":
    // /pet stays available even when an env pin makes it a no-op — the handler
    // says why, which teaches more than a disabled row.
    case "pet":
    case "call-kanna":
    case "welcome":
      return { enabled: true };

    case "details":
      if (state.searchResults.length === 0 && !state.currentTitle) {
        return {
          enabled: false,
          reason: "Pick a title first.",
        };
      }
      return { enabled: true };

    case "menu":
      if (!state.currentTitle && state.searchResults.length === 0) {
        return {
          enabled: false,
          reason: "Pick a title first.",
        };
      }
      return { enabled: true };

    case "toggle-mode":
    case "series-mode":
    case "anime-mode":
    case "youtube-mode":
      return resolving
        ? {
            enabled: false,
            reason: "Wait until the stream is ready.",
          }
        : { enabled: true };

    case "quit":
      if (hasOverlay) {
        return {
          enabled: false,
          reason: "Close this first (Esc).",
        };
      }
      return { enabled: true };

    case "provider":
    case "providers":
      if (resolving) {
        return {
          enabled: false,
          reason: "Wait until the stream is ready.",
        };
      }
      return { enabled: true };

    case "image-pane":
      if (!state.layout.details.imageSupported) {
        return {
          enabled: false,
          reason: "Image preview is unavailable in this terminal.",
        };
      }
      if (state.layout.tooSmall) {
        return {
          enabled: false,
          reason: "Terminal too small for image preview.",
        };
      }
      return { enabled: true };

    case "toggle-autoplay":
      if (state.currentTitle?.type !== "series" || !hasEpisode) {
        return {
          enabled: false,
          reason: "Only for episodes.",
        };
      }
      return { enabled: true };

    case "toggle-autoskip":
      if (state.currentTitle?.type !== "series" || !hasEpisode) {
        return {
          enabled: false,
          reason: "Only for episodes.",
        };
      }
      return { enabled: true };

    case "sleep":
      return isPlaybackSessionActive(state.playbackStatus) || state.autoNext
        ? { enabled: true }
        : { enabled: false, reason: "Play something first." };

    case "stop-after-current":
      if (state.currentTitle?.type !== "series" || !hasEpisode) {
        return {
          enabled: false,
          reason: "Only for episodes.",
        };
      }
      return { enabled: true };

    case "replay":
      if (!hasEpisode) {
        return {
          enabled: false,
          reason: "Play something first.",
        };
      }
      if (resolving) {
        return {
          enabled: false,
          reason: "Wait until the stream is ready.",
        };
      }
      return { enabled: true };

    case "recover":
      if (!playbackCanRecover) {
        return {
          enabled: false,
          reason: "Play something first.",
        };
      }
      return { enabled: true };

    case "recompute":
      if (!hasEpisode) {
        return {
          enabled: false,
          reason: "Pick an episode first.",
        };
      }
      return { enabled: true };

    case "fallback":
      if (!hasEpisode) {
        return {
          enabled: false,
          reason: "Play something first.",
        };
      }
      if (state.stream && isLocalPlaybackStream(state.stream)) {
        return {
          enabled: false,
          reason: "You're playing a download. /watch-online streams it instead.",
        };
      }
      return { enabled: true };

    case "play-local":
      if (!hasEpisode) {
        return {
          enabled: false,
          reason: "Pick an episode first.",
        };
      }
      if (!playbackCanRecover) {
        return {
          enabled: false,
          reason: "Play something first.",
        };
      }
      if (state.stream && isLocalPlaybackStream(state.stream)) {
        return {
          enabled: false,
          reason: "Already playing the downloaded copy.",
        };
      }
      return { enabled: true };

    case "watch-online":
      if (!hasEpisode) {
        return {
          enabled: false,
          reason: "Pick an episode first.",
        };
      }
      if (!playbackCanRecover) {
        return {
          enabled: false,
          reason: "Play something first.",
        };
      }
      if (!state.stream || !isLocalPlaybackStream(state.stream)) {
        return {
          enabled: false,
          reason: "You're already streaming it.",
        };
      }
      return { enabled: true };

    case "audio":
    case "subtitle":
      if (!hasEpisode) {
        return {
          enabled: false,
          reason: "Play something first.",
        };
      }
      return hasMediaTrackChoices
        ? { enabled: true }
        : {
            enabled: false,
            reason: "This stream has nothing to choose from.",
          };

    case "source":
    case "quality":
      if (!hasEpisode) {
        return {
          enabled: false,
          reason: "Play something first.",
        };
      }
      if (resolving && !hasStreamCandidates) {
        return {
          enabled: false,
          reason: "Wait until the stream is ready.",
        };
      }
      return hasStreamCandidates
        ? { enabled: true }
        : {
            enabled: false,
            reason: `This stream has only one ${id === "source" ? "server" : "quality"}.`,
          };

    case "memory":
      return state.playbackStatus === "playing"
        ? { enabled: true }
        : {
            enabled: false,
            reason: "Only while a video plays.",
          };

    case "favorite":
    case "not-interested":
      // Only Browse offers it, and Browse enables it for the title in focus.
      return { enabled: false, reason: "Highlight a title first." };

    case "mark-anime":
    case "mark-series":
    case "share":
    case "share-qr":
    case "bookmark":
    case "follow":
    case "unfollow":
    case "mute":
    case "mark-watched":
    case "mark-unwatched":
    case "mark-season-watched":
    case "mark-up-to-episode":
      return state.currentTitle
        ? (id === "mark-season-watched" || id === "mark-up-to-episode") &&
          state.currentTitle.type !== "series"
          ? {
              enabled: false,
              reason: "Pick an episode first.",
            }
          : { enabled: true }
        : {
            enabled: false,
            reason:
              id === "mark-season-watched" || id === "mark-up-to-episode"
                ? "Pick an episode first."
                : "Pick a title first.",
          };

    case "watch":
      return { enabled: true };

    case "download":
      if (!hasEpisode && state.view !== "results") {
        return {
          enabled: false,
          reason: "Pick a title first.",
        };
      }
      if (!hasEpisode && state.searchResults.length > 0) {
        return { enabled: true };
      }
      return hasResolvedStream
        ? { enabled: true }
        : {
            enabled: false,
            reason: "Wait until the stream is ready.",
          };

    case "pick-episode":
      if (!inSeriesContext) {
        return {
          enabled: false,
          reason: "Only for episodes.",
        };
      }
      if (resolving) {
        return {
          enabled: false,
          reason: "Wait until the stream is ready.",
        };
      }
      return { enabled: true };

    case "next":
      if (!inSeriesContext) {
        return {
          enabled: false,
          reason: "Only for episodes.",
        };
      }
      return state.episodeNavigation.hasNext
        ? { enabled: true }
        : {
            enabled: false,
            reason: state.episodeNavigation.nextUnavailableReason ?? "No later episode is out yet.",
          };

    case "downloads":
      return { enabled: true };

    case "library":
      return { enabled: true };

    case "watchlist":
    case "favorites":
    case "continue":
    case "playlists":
    case "up-next":
    case "stats":
    case "sync":
    case "sync-connect-anilist":
    case "sync-connect-tmdb":
    case "sync-disconnect":
      return { enabled: true };

    case "playlist-add":
      return state.currentTitle
        ? { enabled: true }
        : {
            enabled: false,
            reason: "Pick a title first.",
          };

    case "queue-season":
      return state.currentTitle?.type === "series" && state.currentEpisode
        ? { enabled: true }
        : {
            enabled: false,
            reason: "Pick an episode first.",
          };

    case "previous":
      if (!inSeriesContext) {
        return {
          enabled: false,
          reason: "Only for episodes.",
        };
      }
      return state.episodeNavigation.hasPrevious
        ? { enabled: true }
        : {
            enabled: false,
            reason:
              state.episodeNavigation.previousUnavailableReason ?? "This is the first episode.",
          };

    case "next-season":
      if (!inSeriesContext) {
        return {
          enabled: false,
          reason: "Only for episodes.",
        };
      }
      return state.episodeNavigation.hasNextSeason
        ? { enabled: true }
        : {
            enabled: false,
            reason:
              state.episodeNavigation.nextSeasonUnavailableReason ?? "No later season is out yet.",
          };
  }
}
