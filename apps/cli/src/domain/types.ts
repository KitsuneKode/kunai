// =============================================================================
// Domain Types
//
// Pure business types shared across all layers.
// No dependencies on infrastructure or UI.
// =============================================================================

import type {
  EpisodeMark,
  ProviderArtworkInfo,
  ProviderExternalIds,
  ProviderLane,
  ProviderLanguageEvidence,
  ProviderEpisodeIdentity,
  ProviderReleaseInfo,
  ProviderResolveResult as SharedProviderResolveResult,
  ResolveTrace as SharedResolveTrace,
} from "@kunai/types";

import type { CalendarItem } from "./calendar/calendar-item";
import type { QueuePlaybackIntent } from "./queue/queue-playback-intent";

export type { SharedResolveTrace };
export type { CalendarItem };
export type { MediaPreference, MediaPreferenceKind } from "./media/media-preferences";
export type {
  ActiveMediaTrackState,
  LanguageSelectionIntent,
  LanguageSelectionRequest,
  MediaTrackModel,
  PresenceMediaTrackSummary,
  ProviderMediaInventory,
  SelectedMediaTrackState,
} from "./media/media-track-model";
export type { ProviderLane };
export type { QueuePlaybackIntent };

export type ContentType = "movie" | "series";
export type ShellMode = "series" | "anime" | "youtube";
export type YouTubeLiveStatus = "none" | "live" | "upcoming" | "post_live";
export type YouTubeResultKind = "video" | "short" | "playlist" | "channel";

/**
 * YouTube/video metadata captured from the originating {@link SearchResult} at
 * launch. These fields live on `SearchResult` but NOT on `TitleInfo`, and video
 * titles never populate a `TitleDetail`, so the session carries this snapshot to
 * give the `video` media-panel kind a real data source during playback.
 */
export interface VideoMeta {
  readonly channelTitle?: string;
  readonly channelId?: string;
  readonly viewCount?: number;
  readonly publishedAt?: string;
  readonly durationSeconds?: number;
  readonly resultKind?: YouTubeResultKind;
  readonly liveStatus?: YouTubeLiveStatus;
  readonly videoCount?: number;
  readonly premium?: boolean;
  readonly paid?: boolean;
}

// The `-i/--id` placeholder name and its recognisers live in `@kunai/core`
// beside the rest of the title-identity vocabulary: storage has to refuse to
// persist a placeholder over a real name, and it cannot import CLI domain code.
export { directIdTitleName, isPlaceholderTitleName } from "@kunai/core";

export interface TitleInfo {
  readonly id: string;
  readonly type: ContentType;
  readonly name: string;
  readonly titleAliases?: readonly TitleAlias[];
  readonly year?: string;
  readonly overview?: string;
  readonly posterUrl?: string;
  readonly externalIds?: ProviderExternalIds;
  readonly release?: ProviderReleaseInfo;
  readonly artwork?: ProviderArtworkInfo;
  readonly languageEvidence?: readonly ProviderLanguageEvidence[];
  readonly genreIds?: number[];
  /** Deterministic anime detection carried from the TMDB classifier — for the persisted content kind only (never routing). */
  readonly isAnime?: boolean;
  readonly episodeCount?: number;
  /** `picked`: the user chose this very episode, so nothing asks where to start. */
  readonly launchSource?:
    | "search"
    | "picked"
    | "history"
    | "continue"
    | "offline-library"
    | "notification";
  /** One-shot local/online answer already chosen for this launch, if any. */
  readonly playbackSourceOverride?: "local" | "online";
  /**
   * `m` (starting-point menu) was pressed for this title. Enter on a rested
   * result auto-resumes or auto-advances; this flag is what keeps the menu one
   * key away instead of unreachable.
   */
  readonly forceStartingMenu?: boolean;
  /** Exact queue handoff identity when playback was claimed from the Up Next queue. */
  readonly queuePlaybackIntent?: QueuePlaybackIntent;
}

export interface EpisodeInfo {
  readonly season: number;
  readonly episode: number;
  /** Absolute anime episode identity when season/episode mapping is unavailable or secondary. */
  readonly absoluteEpisode?: number;
  readonly providerEpisodeIdentity?: ProviderEpisodeIdentity;
  readonly name?: string;
  readonly airDate?: string;
  readonly overview?: string;
  readonly externalIds?: ProviderExternalIds;
  readonly release?: ProviderReleaseInfo;
  readonly artwork?: ProviderArtworkInfo;
}

export interface EpisodePickerOption {
  readonly index: number;
  /** The show's own number, when a source's position in its list is not it. */
  readonly number?: number;
  readonly mark?: EpisodeMark;
  readonly label: string;
  readonly providerEpisodeIdentity?: ProviderEpisodeIdentity;
  readonly name?: string;
  readonly detail?: string;
  readonly previewImageUrl?: string;
  readonly airDate?: string;
  readonly overview?: string;
  readonly externalIds?: ProviderExternalIds;
  readonly release?: ProviderReleaseInfo;
  readonly artwork?: ProviderArtworkInfo;
  /** Total episode count for the series, if known. Used to detect completion. */
  readonly totalEpisodeCount?: number;
}

export type PlaybackSubtitleObservation = {
  readonly id: number;
  readonly visible: boolean;
  readonly language?: string;
  readonly title?: string;
};

export interface DirectMediaAddress {
  readonly url: string;
  readonly audioUrl?: string;
  readonly headers: Record<string, string>;
  readonly expiresAt?: number;
}

export interface StreamInfo {
  /** File-local player observation; never provider extraction evidence. */
  readonly playbackSubtitle?: PlaybackSubtitleObservation;
  /** Presentation authority only; local player access still requires a validated LocalPlaybackSource. */
  readonly playbackSourceKind?: "local";
  /** The best quality to open from an adaptive playlist: a hand pick, else the setting. */
  readonly qualityLimit?: string;
  readonly url: string;
  readonly deferredLocator?: string;
  readonly headers: Record<string, string>;
  readonly audioLanguages?: string[];
  readonly hardSubLanguage?: string;
  readonly subtitle?: string;
  readonly subtitleList?: SubtitleTrack[];
  readonly subtitleSource?: "direct" | "addon" | "wyzie" | "provider" | "none";
  readonly subtitleEvidence?: SubtitleEvidence;
  readonly title?: string;
  readonly timestamp: number;
  readonly requiresYtdl?: boolean;
  readonly ytdlFormat?: string;
  readonly ytdlRawOptions?: string;
  readonly isLive?: boolean;
  readonly liveStatus?: string;
  readonly audioOnly?: boolean;
  /** External audio track URL paired with a video-only direct stream (e.g. YouTube adaptive). */
  readonly audioUrl?: string;
  /** Resolved direct media addresses from the first yt-dlp lookup, with watch URL kept as fallback. */
  readonly directMedia?: DirectMediaAddress;
  readonly providerResolveResult?: SharedProviderResolveResult;
  readonly cacheProvenance?:
    | "fresh"
    | "cached"
    | "revalidated"
    | "refetched"
    | "prefetched"
    | "fallback"
    | "expired";
}

export interface SubtitleEvidence {
  readonly directSubtitleObserved?: boolean;
  readonly wyzieSearchObserved?: boolean;
  readonly reason?:
    | "direct-file"
    | "provider-default"
    | "addon-selected"
    | "wyzie-selected"
    | "wyzie-empty"
    | "wyzie-failed"
    | "search-observed"
    | "not-observed"
    | "cache-refresh-needed";
}

export interface SubtitleTrack {
  readonly url: string;
  readonly display?: string;
  readonly language?: string;
  readonly release?: string;
  readonly sourceKind?: "embedded" | "external";
  readonly sourceName?: string;
  readonly isHearingImpaired?: boolean;
}

export interface SearchResult {
  readonly tmdbGenreIds?: readonly number[];
  readonly originalLanguage?: string;
  readonly id: string;
  readonly type: ContentType;
  readonly title: string;
  readonly titleAliases?: readonly TitleAlias[];
  readonly year: string;
  readonly overview: string;
  readonly posterPath: string | null;
  readonly posterSource?: string;
  readonly metadataSource?: string;
  readonly rating?: number | null;
  readonly popularity?: number | null;
  /** Deterministic anime detection for TMDB rows (anime-classifier). Lets a TMDB result route to anime providers + badge. */
  readonly isAnime?: boolean;
  /** Structured calendar item — the single source of truth for calendar rows. */
  readonly calendar?: CalendarItem;
  readonly episodeCount?: number;
  readonly availableAudioModes?: readonly ("sub" | "dub")[];
  readonly subtitleAvailability?: "hardsub" | "softsub" | "unknown";
  readonly externalIds?: ProviderExternalIds;
  readonly release?: ProviderReleaseInfo;
  readonly artwork?: ProviderArtworkInfo;
  readonly languageEvidence?: readonly ProviderLanguageEvidence[];
  readonly durationSeconds?: number;
  /** Where a pasted link asks this video to start. */
  readonly startSeconds?: number;
  readonly channelTitle?: string;
  readonly channelId?: string;
  readonly viewCount?: number;
  readonly publishedAt?: string;
  readonly liveStatus?: YouTubeLiveStatus;
  readonly premium?: boolean;
  readonly paid?: boolean;
  readonly resultKind?: YouTubeResultKind;
  /** Lane that produced this row at the search-routing boundary (selection prefers this over shell mode). */
  readonly resolvedLane?: ProviderLane;
  /** Why this title was suggested, in words for the row: "Because you watched Severance". */
  readonly pickReason?: string;
}

export type TitleAliasKind = "english" | "romaji" | "native" | "provider" | "synonym";

export interface TitleAlias {
  readonly kind: TitleAliasKind;
  readonly value: string;
}

export type EndReason = "eof" | "quit" | "error" | "unknown";
export type PlaybackStatsSource = "ipc" | "unknown" | "handoff";

export interface PlaybackHandoffEvidence {
  readonly accepted: true;
  readonly player: "chooser" | "vlc" | "mpv";
  readonly launcher: string;
}

interface PlaybackResultBase {
  readonly watchedSeconds: number;
  readonly duration: number;
  readonly endReason: EndReason;
  readonly playerExitedCleanly?: boolean;
  readonly playerExitCode?: number | null;
  readonly playerExitSignal?: string | null;
  readonly socketPathCleanedUp?: boolean;
  readonly lastNonZeroPositionSeconds?: number;
  readonly lastNonZeroDurationSeconds?: number;
  readonly lastTrustedProgressSeconds?: number;
  /** Most recent position reached through natural playback or user-initiated seek.
   *  Updated on small forward steps AND user seeks (both forward and backward).
   *  Unlike lastTrustedProgressSeconds, this CAN go down when the user seeks backward. */
  readonly lastReliableProgressSeconds?: number;
  /** True when mpv reported EOF but playback stats suggest the network stream died early. */
  readonly suspectedDeadStream?: boolean;
  /** True when a terminal manifest response rejected this stream before mpv was launched. */
  readonly streamRejectedBeforePlayerLaunch?: boolean;
}

export type ManagedPlaybackResult = PlaybackResultBase & {
  readonly resultSource?: Exclude<PlaybackStatsSource, "handoff">;
  readonly handoff?: never;
};

export type DetachedHandoffPlaybackResult = PlaybackResultBase & {
  readonly resultSource: "handoff";
  readonly handoff: PlaybackHandoffEvidence;
};

export type PlaybackResult = ManagedPlaybackResult | DetachedHandoffPlaybackResult;

export function isDetachedHandoffResult(
  result: PlaybackResult,
): result is DetachedHandoffPlaybackResult {
  return result.resultSource === "handoff" && result.handoff?.accepted === true;
}

export interface PlaybackTimingSegment {
  readonly startMs: number | null;
  readonly endMs: number | null;
  readonly label?: string;
}

export interface PlaybackChapter {
  readonly startMs: number;
  readonly endMs: number;
  readonly title: string;
}

export interface PlaybackTimingMetadata {
  readonly tmdbId: string;
  readonly type: ContentType;
  readonly intro: readonly PlaybackTimingSegment[];
  readonly recap: readonly PlaybackTimingSegment[];
  readonly credits: readonly PlaybackTimingSegment[];
  readonly preview: readonly PlaybackTimingSegment[];
  /** YouTube SponsorBlock skip spans; kept apart from `credits` so outro never marks completion. */
  readonly sponsor?: readonly PlaybackTimingSegment[];
  /** Creator chapter markers (e.g. YouTube chapters) for player chapter navigation. */
  readonly chapters?: readonly PlaybackChapter[];
}

// Metadata for UI display
export interface ProviderMetadata {
  readonly id: string;
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly description: string;
  readonly isAnimeProvider: boolean;
  readonly isYoutubeProvider: boolean;
  readonly providerLane: ProviderLane;
  readonly catalogIdentity?: "provider-native" | "anilist" | "tmdb";
  readonly domain?: string;
  /** Manifest-declared upstream fault; see `ProviderKnownIssue` in `@kunai/core`. */
  readonly knownIssue?: { readonly since: string; readonly summary: string };
}

export interface SearchMetadata {
  readonly id: string;
  readonly name: string;
  readonly description: string;
}
