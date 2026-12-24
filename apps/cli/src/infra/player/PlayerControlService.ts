import type { PlaybackStatsSnapshot } from "@/domain/playback/playback-stats-snapshot";
import type { PlayerLevels, PlayerMove } from "@/domain/playback/player-move";
import type { EpisodeInfo, PlaybackTimingMetadata, SubtitleTrack, TitleInfo } from "@/domain/types";

import type { SubtitleAttachmentResult } from "./persistent-subtitle-manager";
import type { LateSubtitleAttachment } from "./PlayerService";

export type PlaybackControlAction =
  | "stop"
  | "refresh"
  | "recover"
  | "recompute"
  | "fallback"
  | "pick-stream"
  | "pick-source"
  | "pick-quality"
  | "pick-episode"
  | "switch-title"
  | "reload-subtitles"
  | "select-subtitle"
  | "next"
  | "previous"
  | "cycle-source"
  | "cycle-audio"
  | "back-to-search";

export type PlaybackPickerAction = Extract<
  PlaybackControlAction,
  "pick-stream" | "pick-source" | "pick-quality"
>;

/**
 * Actions the mpv window can raise on its own, via `user-data/kunai-request`.
 *
 * A strict subset of PlaybackControlAction: mpv can ask for these four, and the
 * router maps its wire vocabulary ("quality") onto them. Declared once because
 * the same four-way union was spelled out by hand in the router, the session and
 * the player service, so widening it meant finding all three.
 */
export type MpvRequestedAction = Extract<
  PlaybackControlAction,
  "next" | "previous" | "pick-quality" | "pick-source" | "refresh" | "cycle-source" | "cycle-audio"
>;

export type PlaybackStreamSelection = {
  readonly sourceId: string | null;
  readonly streamId: string | null;
};

export type EpisodePlaybackSourceKind = "local" | "online";

/**
 * Target of a `switch-title` intent: leave the current title's session and play
 * this one instead. Carried alongside the action the way `pick-episode` carries
 * its `EpisodeInfo` — armed before the stop lands, consumed by the phase loop
 * after it does.
 */
export type PlaybackTitleSelection = {
  readonly title: TitleInfo;
  readonly episode?: EpisodeInfo;
};

export type PlaybackSubtitleSelection = {
  readonly subtitleUrl: string | null;
  readonly subtitleTracks?: readonly SubtitleTrack[];
};

export type EpisodeNavigationAvailability = {
  readonly hasNext: boolean;
  readonly hasPrevious: boolean;
  readonly nextLabel?: string;
  readonly previousLabel?: string;
  readonly nextUnavailableReason?: string;
  readonly previousUnavailableReason?: string;
};

export interface ActivePlayerControl {
  readonly id: string;
  stop(reason?: string): Promise<void>;
  stopCurrentFile?(reason?: string): Promise<void>;
  reloadSubtitles?(): Promise<void>;
  selectSubtitle?(selection: PlaybackSubtitleSelection): Promise<boolean>;
  attachSubtitles?(attachment: LateSubtitleAttachment): Promise<number | SubtitleAttachmentResult>;
  /** Pause, jump, volume, speed. Null when the player did not take it. */
  move?(move: PlayerMove): Promise<PlayerLevels | null>;
  skipCurrentSegment?(): Promise<boolean>;
  updateTiming?(timing: PlaybackTimingMetadata | null): void;
  updateAutoSkipEnabled?(enabled: boolean): void;
  getTimingSnapshot?(): PlaybackTimingMetadata | null;
  getStatsSnapshot?(): PlaybackStatsSnapshot | null;
  showOsdMessage?(text: string, durationMs: number): Promise<void>;
  /** Full-window loading overlay via Lua (`user-data/kunai-loading`); survives idle between files. */
  setEpisodeTransitionLoading?(message: string | null): Promise<void>;
  setEpisodeNavigationAvailability?(state: EpisodeNavigationAvailability): Promise<void>;
}

export interface PlayerControlService {
  setActive(control: ActivePlayerControl | null): void;
  getActive(): ActivePlayerControl | null;
  /** Resolves when a non-null control is registered, or null on timeout/abort. */
  waitForActivePlayer(options: {
    signal?: AbortSignal;
    timeoutMs: number;
  }): Promise<ActivePlayerControl | null>;
  consumeLastAction(): PlaybackControlAction | null;
  /** Signal that a playback action was initiated from inside mpv (e.g. N/P key),
   *  without sending a stop command (mpv handles that itself). */
  signalPlaybackAction(action: PlaybackControlAction): void;
  setEpisodeNavigationAvailability(state: EpisodeNavigationAvailability): void;
  subscribePickerRequest(listener: (action: PlaybackPickerAction) => void): () => void;
  consumePendingStreamSelection(): PlaybackStreamSelection | null;
  consumePendingEpisodeSelection(): EpisodeInfo | null;
  consumePendingEpisodeSourceOverride(): EpisodePlaybackSourceKind | null;
  consumePendingTitleSelection(): PlaybackTitleSelection | null;
  selectCurrentPlaybackStream(
    action: PlaybackPickerAction,
    selection: PlaybackStreamSelection,
    reason?: string,
  ): Promise<boolean>;
  selectCurrentPlaybackEpisode(episode: EpisodeInfo, reason?: string): Promise<boolean>;
  stopCurrentPlayback(reason?: string): Promise<boolean>;
  refreshCurrentPlayback(reason?: string): Promise<boolean>;
  recoverCurrentPlayback(reason?: string): Promise<boolean>;
  recomputeCurrentPlayback(reason?: string): Promise<boolean>;
  fallbackCurrentPlayback(reason?: string): Promise<boolean>;
  switchEpisodePlaybackSource(kind: EpisodePlaybackSourceKind, reason?: string): Promise<boolean>;
  pickStreamCurrentPlayback(reason?: string): Promise<boolean>;
  reloadCurrentSubtitles(reason?: string): Promise<boolean>;
  selectCurrentSubtitle(selection: PlaybackSubtitleSelection, reason?: string): Promise<boolean>;
  attachLateSubtitles(attachment: LateSubtitleAttachment, reason?: string): Promise<boolean>;
  skipCurrentSegment(reason?: string): Promise<boolean>;
  pickSourceCurrentPlayback(reason?: string): Promise<boolean>;
  pickQualityCurrentPlayback(reason?: string): Promise<boolean>;
  cycleSourceCurrentPlayback(reason?: string): Promise<boolean>;
  cycleAudioCurrentPlayback(reason?: string): Promise<boolean>;
  nextCurrentPlayback(reason?: string): Promise<boolean>;
  previousCurrentPlayback(reason?: string): Promise<boolean>;
  returnToSearchFromPlayback(reason?: string): Promise<boolean>;
  /**
   * Replace the playing title with a different one (e.g. a notification row's
   * "Play now"). Stop-backed like `next`/`previous`: arms the intent, stops the
   * current file, and lets the phase loop consume the payload and exit with a
   * `history_entry` outcome for the new title.
   */
  switchToTitlePlayback(selection: PlaybackTitleSelection, reason?: string): Promise<boolean>;
  /**
   * Arm `switch-title` without stopping anything — for the caller that already
   * aborted the in-flight resolve via workControl. The aborted-resolve tail in
   * PlaybackPhase consumes the payload and exits to the new title.
   */
  signalTitleSwitch(selection: PlaybackTitleSelection): void;
  updateCurrentPlaybackTiming(timing: PlaybackTimingMetadata | null, reason?: string): void;
  updateCurrentPlaybackAutoSkipEnabled(enabled: boolean, reason?: string): void;
  getStatsSnapshot(): PlaybackStatsSnapshot | null;
}
