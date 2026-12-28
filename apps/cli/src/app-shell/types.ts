import type { TitleDetail } from "@/domain/catalog/title-detail";
import type { EpisodeAt } from "@/domain/media/episode-map";
import type { AskedSource } from "@/domain/playback/asked-source";
import type { PlaybackFailoverNotice } from "@/domain/playback/playback-failover-notice";
import type { PlaybackFailureClass } from "@/domain/playback/playback-failure-class";
import type { PlaybackProblem } from "@/domain/playback/playback-problem";
import type { PlayerCapabilities } from "@/domain/playback/player-capabilities";
import type { PostPlayState } from "@/domain/playback/post-play-state";
import type { FilterStateKey, ReleaseFilter, WatchFilter } from "@/domain/search/SearchIntent";
import type { EpisodeInfo, PlaybackTimingMetadata, TitleInfo } from "@/domain/types";

import type { ResolvedAppCommand, AppCommandId } from "./commands";

export type ShellAction =
  | "command-mode"
  | "setup"
  | "search"
  | "filters"
  | "categories"
  | "save-filter"
  | "narrow-results"
  | "back-to-search"
  | "trending"
  | "recommendation"
  | "calendar"
  | "anime-calendar"
  | "series-calendar"
  | "tracked-calendar"
  | "random"
  | "surprise"
  | "back-to-results"
  | "settings"
  | "theme"
  | "providers"
  | "add-source"
  | "presence"
  | "analytics"
  | "analytics-show"
  | "notifications"
  | "toggle-mode"
  | "toggle-mode-reverse"
  | "series-mode"
  | "anime-mode"
  | "youtube-mode"
  | "quit"
  | "history"
  | "details"
  | "diagnostics"
  | "docs"
  | "help"
  | "guide"
  | "whats-new"
  | "about"
  | "update"
  | "image-pane"
  | "pet"
  | "call-kanna"
  | "welcome"
  | "toggle-autoplay"
  | "toggle-autoskip"
  | "stop-after-current"
  | "resume"
  | "replay"
  | "recover"
  | "recompute"
  | "fallback"
  | "source"
  | "quality"
  | "audio"
  | "subtitle"
  | "memory"
  | "mark-anime"
  | "mark-series"
  | "share"
  | "share-qr"
  | "bookmark"
  | "favorite"
  | "not-interested"
  | "follow"
  | "unfollow"
  | "mute"
  | "mark-watched"
  | "mark-unwatched"
  | "mark-season-watched"
  | "mark-up-to-episode"
  | "watch"
  | "download"
  | "downloads"
  | "library"
  | "watchlist"
  | "favorites"
  | "playlists"
  | "up-next"
  | "playlist"
  | "playlist-add"
  | "queue-season"
  | "sleep"
  | "together"
  | "leave-room"
  | "stats"
  | "sync"
  | "sync-connect-anilist"
  | "sync-connect-tmdb"
  | "sync-disconnect"
  | "pick-episode"
  | "next"
  | "play-skipped"
  | "previous"
  | "next-season"
  | "clear-cache"
  | "reset-provider-health"
  | "forget-title-provider-preference"
  | "clear-history"
  | "export-diagnostics"
  | "report-issue"
  | "provider"
  | "resume-continue-watching"
  | "continue"
  | "play-offline-ready"
  | "play-local"
  | "watch-online"
  | "menu";

export type ShellMode = "series" | "anime" | "youtube";

export type ShellStatusTone = "neutral" | "info" | "success" | "warning" | "error";

export type ShellStatus = {
  label: string;
  tone?: ShellStatusTone;
};

export type ShellFooterMode = "detailed" | "minimal";

export type FooterAction = {
  key: string;
  label: string;
  /**
   * Dispatchable shell action for footers wired into the keyboard router. Omit
   * for display-only hint rows whose keys are handled by an overlay's own input
   * loop (queue/history/notifications), so the footer can still render the real
   * binding hierarchy without fabricating a router action.
   */
  action?: ShellAction;
  disabled?: boolean;
  reason?: string;
  /** Mark as the single primary action — renders key in amber instead of dim. */
  primary?: boolean;
  /** Navigation or safety chrome that keeps its narrow slot before primary-styled actions. */
  narrowEssential?: boolean;
  /**
   * Explicit opt-in for mouse activation of a destructive-labeled chip. Used only
   * by the armed ConfirmStrip, where the click has the same two-step semantics
   * as pressing its key. Ordinary delete/remove/cancel chips stay keyboard-only.
   */
  allowMouseDestructive?: boolean;
};

export type PlaybackShellState = {
  mode: ShellMode;
  provider: string;
  title: string;
  type: "movie" | "series";
  season: number;
  episode: number;
  posterUrl?: string;
  subtitleStatus?: string;
  autoplayPaused?: boolean;
  autoskipPaused?: boolean;
  stopAfterCurrent?: boolean;
  resumeLabel?: string;
  /** Where playback stopped, in seconds — the stopped-early progress bar reads it. */
  resumePositionSeconds?: number;
  /** Runtime of what was just playing, when the player reported one. */
  episodeDurationSeconds?: number;
  showMemory: boolean;
  memoryUsage?: string;
  providerHealth?: ShellPanelLine;
  networkHealth?: ShellPanelLine;
  lastQueuedDownload?: string;
  status?: ShellStatus;
  commands?: readonly ResolvedAppCommand[];
  footerMode?: ShellFooterMode;
  readonly showRecommendationNudge?: boolean;
  readonly recommendationRailItems?: readonly PlaybackRecommendationRailItem[];
  readonly recommendationRailMoreCount?: number;
  readonly postPlayState?: PostPlayState;
  readonly episodeLabel?: string;
  readonly nextEpisodeLabel?: string;
  /** Previous-episode label so the post-play rail can render a PREVIOUS mini-card. */
  readonly previousEpisodeLabel?: string;
  /** Cross-title queue head label, shown as Up Next when no episode chain remains. */
  readonly queueNextLabel?: string;
  /**
   * Exact queue row id snapped with `queueNextLabel` from one `peekNext()`.
   * Post-play Play queued / Enter / n must claim this id — never a reordered head.
   */
  readonly queueNextEntryId?: string;
  readonly totalEpisodes?: number;
  readonly currentSeason?: number;
  /** Current episode number — feeds the season-aware media panel art chain. */
  readonly currentEpisode?: number;
  /** Content kind that selects the post-play media-panel layout. */
  readonly contentKind?: import("@/domain/media/content-kind").ContentKind;
  /** Catalog structure for post-play film vs series chrome. */
  readonly titleType?: import("@/domain/types").ContentType;
  /** YouTube/video metadata for the `video` post-play panel kind. */
  readonly videoMeta?: import("@/domain/types").VideoMeta | null;
  /** Next-episode thumbnail for the post-play rail (preferred over the poster). */
  readonly nextEpisodeThumbUrl?: string;
  /** Previous-episode thumbnail for the post-play PREVIOUS mini-card. */
  readonly previousEpisodeThumbUrl?: string;
  /**
   * Rich catalog metadata + best-of-provider artwork (Agent ART). Optional:
   * surfaces render what is present and show honest placeholders otherwise.
   * Consumed by the Details sheet and the post-play / episode rails.
   */
  readonly titleDetail?: TitleDetail;
};

export type PlaybackRecommendationRailItem = {
  readonly id: string;
  readonly title: string;
  readonly type: "movie" | "series";
  readonly sourceId?: string;
  readonly titleAliases?: import("@/domain/types").SearchResult["titleAliases"];
  readonly year?: string;
  readonly overview?: string;
  readonly posterPath?: string | null;
  readonly episodeCount?: number;
  /** Heads the picks this one came with: "More like Severance". */
  readonly pickReason?: string;
  readonly externalIds?: import("@/domain/types").SearchResult["externalIds"];
  readonly channelId?: string;
  readonly channelTitle?: string;
  readonly resultKind?: import("@/domain/types").SearchResult["resultKind"];
};

export type LoadingShellStage =
  | "finding-stream" // ◐ Resolving
  | "preparing-provider" // ◓ Providers  (new)
  | "preparing-player" // ◑ Stream
  | "starting-playback"; // ◒ Player

export type LoadingShellState = {
  title: string;
  subtitle?: string;
  operation: "resolving" | "playing" | "loading";
  /** High-level stage label for the 4-stage loading UX. */
  stage?: LoadingShellStage;
  /** Human-readable sub-status within the current stage (e.g. "Resolving direct link…"). */
  stageDetail?: string;
  /** Dominant slow startup phase from the playback.startup.phases diagnostic event. */
  dominantPhaseLabel?: string;
  progress?: number; // 0-100 or undefined for indeterminate
  details?: string;
  trace?: string;
  providerName?: string;
  providerId?: string;
  downloadStatus?: string;
  posterUrl?: string;
  subtitleStatus?: string;
  showMemory?: boolean;
  getRuntimeHealth?: () => ShellPanelLine | undefined;
  cancellable?: boolean;
  fallbackAvailable?: boolean;
  /** Alternate provider streams exposed by the current resolve (enables source picker mid-bootstrap). */
  hasStreamCandidates?: boolean;
  autoskipPaused?: boolean;
  autoplayPaused?: boolean;
  stopAfterCurrent?: boolean;
  paused?: boolean;
  /** Counting down to the next thing. Takes the whole screen while it runs. */
  autoNext?: import("@/domain/playback/auto-next-notice").AutoNextNotice | null;
  isSeriesPlayback?: boolean;
  fallbackProviderName?: string;
  /** Playback supervision stats (populated when operation === "playing"). */
  currentPosition?: number;
  duration?: number;
  qualityLabel?: string;
  bufferHealth?: "healthy" | "buffering" | "stalled";
  audioTrack?: string;
  subtitleTrack?: string;
  nextEpisodeLabel?: string;
  previousEpisodeLabel?: string;
  /** Filler and recap around this episode. */
  episodeNotes?: import("./episode-notes").EpisodeNotes;
  hasNextEpisode?: boolean;
  hasPreviousEpisode?: boolean;
  /** What plays after this — the next episode, else the Up Next queue head. */
  upNextLabel?: string;
  /** What waits in Up Next, whatever this series does next. */
  queueLabel?: string;
  /** "In 24 min", while the sleep timer runs. */
  sleepLabel?: string | null;
  /** Who is in the room, or what just happened there. */
  togetherLabel?: string | null;
  latestIssue?: string | null;
  /**
   * Structured resolve/playback problem. Authoritative for alarm UI.
   * Prefer this over `latestIssue`, which carries advisory prose that must
   * never be pattern-matched to infer failure.
   */
  problem?: PlaybackProblem | null;
  /** Player failure class. Authoritative for recovery copy; never inferred from prose. */
  failureClass?: PlaybackFailureClass | null;
  /** Structured from→to switch. The shell renders it and does not rebuild it. */
  failover?: PlaybackFailoverNotice | null;
  /** Every source asked for this, in order, and how each one went. */
  askedSources?: readonly AskedSource[];
  stopHint?: string;
  controlHint?: string;
  /** Active source line (flavor · provider · host). */
  playbackSourceLine?: string;
  /** Hint when both offline and online copies exist for the current episode. */
  sourceToggleHint?: string;
  /** Rich catalog metadata for the playing right rail. */
  titleDetail?: import("@/domain/catalog/title-detail").TitleDetail;
  /** Next-episode still for the playing up-next card. */
  nextEpisodeThumbUrl?: string;
  /** Cross-title queue head label, shown as Up Next when no episode chain remains. */
  queueNextLabel?: string;
  episodeLabel?: string;
  currentSeason?: number;
  /** Current episode number — feeds the season-aware media panel art chain. */
  currentEpisode?: number;
  /** Content kind that selects the media-panel layout (movie/series/anime/video). */
  contentKind?: import("@/domain/media/content-kind").ContentKind;
  /** Catalog structure — anime films keep kind anime with type movie. */
  titleType?: import("@/domain/types").ContentType;
  /** YouTube/video metadata for the `video` media-panel kind. */
  videoMeta?: import("@/domain/types").VideoMeta | null;
  onCommandAction?: (action: ShellAction) => void;
  commands?: readonly ResolvedAppCommand[];
  /** Local title source for the palette's JUMP TO section — read once per open. */
  paletteTitleSource?: () => readonly import("@/domain/palette/local-title-index").LocalTitleEntry[];
  /** Enter landed on a JUMP TO title row. */
  onPaletteTitlePick?: (
    entry: import("@/domain/palette/local-title-index").LocalTitleEntry,
  ) => void;
  footerMode?: ShellFooterMode;
  /** Player view the GO strip reads. Absent means managed mpv. */
  playerCapabilities?: PlayerCapabilities;
  /** Intro/recap/credits windows for the live `b` chip. */
  skipTiming?: PlaybackTimingMetadata | null;
};

/** A title one of the home shelves can start, with what is known about it locally. */
export type HomeTitle = {
  readonly entry: import("@/domain/palette/local-title-index").LocalTitleEntry;
  readonly ep?: string;
  readonly note?: string;
  readonly progress?: number;
  readonly posterUrl?: string;
};

export type QueuedHomeTitle = {
  /** The Up Next row, so Enter starts this one and not the first. */
  readonly entryId: string;
  readonly title: string;
  readonly ep?: string;
  readonly titleId: string;
  readonly mediaKind: string;
  readonly posterUrl?: string;
};

export type BrowseIdleContext = {
  /** More titles behind the lead rows below, newest first. */
  shelves?: {
    readonly unfinished: readonly HomeTitle[];
    readonly fresh: readonly HomeTitle[];
    readonly saved: readonly HomeTitle[];
  };
  /** Up Next, first to play first. */
  upNext?: { readonly titles: readonly QueuedHomeTitle[]; readonly total: number };
  continueWatching?: {
    title: string;
    ep?: string;
    remainingLabel?: string;
    titleId?: string;
    mediaKind?: import("@/domain/media/content-kind").ContentKind;
    /** The last episode is finished and `ep` is the next one, not a resume. */
    nextUp?: boolean;
    /** Watched share of the episode being resumed, 0 to 1. */
    progress?: number;
    posterUrl?: string;
  };
  offlineReadyNext?: {
    posterUrl?: string;
    title: string;
    ep?: string;
    titleId?: string;
    offlineJobId?: string;
  };
  /** Top of the Watchlist (sort_order) plus the saved count — the "saved" idle row. */
  savedNext?: {
    title: string;
    titleId: string;
    total: number;
  };
  todayReleaseCount?: number;
  todayReleaseTitleCount?: number;
  /**
   * "New since you left" — provider-confirmed releases newer than the last
   * calendar visit, on titles the attention system tracks (muted excluded).
   * `sinceMs` is the visit the counts are measured from.
   */
  newSinceVisit?: {
    episodeCount: number;
    titleCount: number;
    sinceMs: number;
  };
  calendarNudge?: {
    airingTodayCount: number;
  };
};

export type BrowseIdleContextLoader = () => Promise<BrowseIdleContext | undefined>;

export type BrowseLocalFilterFacts = {
  readonly mediaType?: "movie" | "series";
  readonly resultKind?: "video" | "short" | "playlist" | "channel";
  readonly isAnime?: boolean;
  readonly downloaded?: boolean;
  readonly watched?: WatchFilter;
  readonly release?: ReleaseFilter;
  /** Release/air year parsed from the catalog result, for year: filter apply. */
  readonly year?: number;
};

export type BrowseShellOption<T> = {
  value: T;
  label: string;
  detail?: string;
  previewTitle?: string;
  previewMeta?: readonly string[];
  readonly localFilterFacts?: BrowseLocalFilterFacts;
  previewBadge?: string;
  previewFacts?: readonly ShellPanelLine[];
  previewImageUrl?: string;
  previewRating?: string;
  previewBody?: string;
  previewNote?: string;
};

export type BrowseShellSearchResponse<T> = {
  options: readonly BrowseShellOption<T>[];
  subtitle: string;
  emptyMessage?: string;
  upstreamFilterBadges?: readonly FilterStateKey[];
  localFilterBadges?: readonly FilterStateKey[];
  unsupportedFilterBadges?: readonly FilterStateKey[];
  /** Calm parser corrections/warnings surfaced in the shell (e.g. type:anime alias). */
  warnings?: readonly string[];
  /** The title searched instead of a misspelled one that found nothing. */
  correctedTo?: string;
};

/** Titles kept out of suggestions. `toggle` answers with the line to show. */
export type HiddenTitlesControl<T> = {
  readonly subscribe: (listener: () => void) => () => void;
  readonly version: () => number;
  readonly has: (value: T) => boolean;
  readonly toggle: (value: T) => string;
};

export type ShellPanelLine = {
  label: string;
  detail?: string;
  tone?: ShellStatusTone;
  /** Diagnostics span header target for expand/collapse. */
  spanId?: string;
};

export type ShellPickerOption<T> = {
  value: T;
  label: string;
  detail?: string;
  /** The detail names a group, so a run of rows says it once. */
  grouped?: boolean;
  previewBody?: string;
  previewImageUrl?: string;
  tone?: ShellStatusTone;
  badge?: string;
  /** "Filler" or "Recap": said on the row itself, wherever the detail goes. */
  mark?: string;
  /** Title used for poster initials in history picker rows. */
  posterTitle?: string;
  /** Colored █░ progress bar rendered under history picker rows. */
  historyProgress?: { readonly percentage: number; readonly completed: boolean };
};

/** What was typed, taken along to another lane; `run` when it had been searched. */
export type BrowseLaneCarry = { readonly query: string; readonly run: boolean };

/** One-line confirmation or warning shown on Browse (e.g. saved filter or dropped lane filters). */
export type BrowseNotice = {
  readonly text: string;
  readonly tone: "ok" | "warn";
};

export type BrowseShellResult<T> =
  | { type: "selected"; value: T; at?: EpisodeAt }
  | {
      type: "action";
      action: ShellAction;
      value?: T;
      /** The words in the search box, for an action that changes lane. */
      carry?: BrowseLaneCarry;
    }
  /**
   * Leave the browse surface and start playing this exact title/episode.
   *
   * Named `offline-playback` until 2026-07-22, which understated it: the phase
   * handles it by dispatching SELECT_TITLE/SELECT_EPISODE and returning, so it
   * is the generic launch channel — offline was merely its first caller.
   */
  | {
      type: "launch-playback";
      launch: { readonly title: TitleInfo; readonly episode?: EpisodeInfo };
    }
  | {
      type: "cancelled";
      /** Set when another root-content session displaced browse — not a user Esc. */
      displaced?: true;
    };

export type PlaybackShellResult =
  | ShellAction
  | {
      /**
       * An overlay (e.g. the notifications inbox) settled this mounted session
       * with a direct "play this" intent. The post-play menu translates it to a
       * `history_entry` outcome.
       */
      readonly type: "launch-playback";
      readonly launch: { readonly title: TitleInfo; readonly episode?: EpisodeInfo };
    }
  | {
      readonly type: "track-selection";
      readonly pick: import("@/domain/playback/track-capabilities").DecodedTrackSelection;
    }
  | {
      readonly type: "play-recommendation";
      readonly item: PlaybackRecommendationRailItem;
    }
  | {
      readonly type: "queue-recommendation";
      readonly item: PlaybackRecommendationRailItem;
    }
  | {
      readonly type: "open-recommendation-actions";
      readonly items: readonly PlaybackRecommendationRailItem[];
    }
  | {
      readonly type: "play-queue-entry";
      readonly queueEntryId: string;
    }
  /**
   * Launch a different title — same shape `routeShellAction` produces for a
   * history-overlay pick and the same exit `resolvePostPlaybackExitOutcome`
   * understands. The palette's JUMP TO rows deliver through this channel.
   */
  | {
      readonly type: "history-entry";
      readonly title: TitleInfo;
      readonly episode?: EpisodeInfo;
      readonly startSeconds?: number;
    };

export function toShellAction(commandId: AppCommandId): ShellAction {
  switch (commandId) {
    case "search":
    case "filters":
    case "categories":
    case "save-filter":
    case "setup":
    case "trending":
    case "recommendation":
    case "calendar":
    case "anime-calendar":
    case "series-calendar":
    case "random":
    case "surprise":
    case "settings":
    case "theme":
    case "providers":
    case "add-source":
    case "presence":
    case "analytics":
    case "analytics-show":
    case "notifications":
    case "toggle-mode":
    case "series-mode":
    case "anime-mode":
    case "youtube-mode":
    case "quit":
    case "history":
    case "details":
    case "diagnostics":
    case "docs":
    case "help":
    case "guide":
    case "whats-new":
    case "about":
    case "update":
    case "image-pane":
    case "pet":
    case "call-kanna":
    case "welcome":
    case "toggle-autoplay":
    case "toggle-autoskip":
    case "stop-after-current":
    case "provider":
    case "replay":
    case "recover":
    case "recompute":
    case "fallback":
    case "source":
    case "quality":
    case "audio":
    case "subtitle":
    case "memory":
    case "pick-episode":
    case "next":
    case "play-skipped":
    case "previous":
    case "next-season":
    case "clear-cache":
    case "reset-provider-health":
    case "clear-history":
    case "export-diagnostics":
    case "report-issue":
    case "download":
    case "downloads":
    case "library":
    case "watchlist":
    case "favorites":
    case "playlists":
    case "up-next":
    case "playlist-add":
    case "queue-season":
    case "sleep":
    case "together":
    case "leave-room":
    case "stats":
    case "sync":
    case "sync-connect-anilist":
    case "sync-connect-tmdb":
    case "sync-disconnect":
    case "mark-anime":
    case "mark-series":
    case "share":
    case "share-qr":
    case "bookmark":
    case "favorite":
    case "not-interested":
    case "follow":
    case "unfollow":
    case "mute":
    case "mark-watched":
    case "mark-unwatched":
    case "mark-season-watched":
    case "mark-up-to-episode":
    case "watch":
    case "continue":
    case "play-local":
    case "watch-online":
    case "menu":
      return commandId;
  }
}
