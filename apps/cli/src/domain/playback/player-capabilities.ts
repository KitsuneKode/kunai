export interface PlayerCapabilities {
  readonly observation: "managed" | "detached";
  readonly customHeaders: boolean;
  readonly externalSubtitles: boolean;
  readonly localFiles: boolean;
  readonly progressEvents: boolean;
  readonly completion: boolean;
  readonly autoSkip: boolean;
  /**
   * The player reports bytes arriving while a stream starts (mpv's demuxer
   * cache, surfaced as `network-sample`). Only then can "nothing arrived in
   * 15 s" end a startup early; a player that cannot tell gets the full budget.
   */
  readonly networkEvidence: boolean;
}

export const MANAGED_MPV_CAPABILITIES: PlayerCapabilities = Object.freeze({
  observation: "managed",
  customHeaders: true,
  externalSubtitles: true,
  localFiles: true,
  progressEvents: true,
  completion: true,
  autoSkip: true,
  networkEvidence: true,
});

export const DETACHED_HANDOFF_CAPABILITIES: PlayerCapabilities = Object.freeze({
  observation: "detached",
  customHeaders: false,
  externalSubtitles: false,
  localFiles: false,
  progressEvents: false,
  completion: false,
  autoSkip: false,
  networkEvidence: false,
});

/**
 * Desktop VLC, observed through its loopback HTTP interface (see
 * `infra/player/vlc/`). Headers reach it through the stream gateway; intro,
 * recap and credits skip by seeking (`vlc-auto-skip.ts`). Only the on-screen
 * prompts and keys Kunai adds to mpv's window are missing.
 */
export const VLC_CAPABILITIES: PlayerCapabilities = Object.freeze({
  observation: "managed",
  customHeaders: true,
  externalSubtitles: true,
  localFiles: true,
  progressEvents: true,
  completion: true,
  autoSkip: true,
  // Kunai does not read VLC's byte counters, so a stalled startup gets the full
  // budget rather than the 15 s no-data cut (see #780).
  networkEvidence: false,
});
