import type { PlaybackTimingMetadata, PlaybackTimingSegment } from "@/domain/types";

export type PlaybackSkipKind = "recap" | "intro" | "preview" | "credits" | "sponsor";

export interface PlaybackSkipConfig {
  readonly skipRecap: boolean;
  readonly skipIntro: boolean;
  readonly skipPreview: boolean;
  readonly skipCredits: boolean;
  readonly skipSponsor?: boolean;
  readonly autoNextEnabled: boolean;
}

export interface ActivePlaybackSkip {
  readonly kind: PlaybackSkipKind;
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly key: string;
}

type SegmentGroup = readonly [PlaybackSkipKind, readonly PlaybackTimingSegment[]];

function normalizeStartSeconds(value: number | null): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return 0;
  return value / 1000;
}

function normalizeEndSeconds(value: number | null): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return value / 1000;
}

function segmentGroups(timing: PlaybackTimingMetadata | null | undefined): readonly SegmentGroup[] {
  if (!timing) return [];
  return [
    ["recap", timing.recap ?? []],
    ["intro", timing.intro ?? []],
    ["preview", timing.preview ?? []],
    ["credits", timing.credits ?? []],
    ["sponsor", timing.sponsor ?? []],
  ] as const;
}

/** The skip toggles a player reads from its options; `autoSkipEnabled: false` turns every one off. */
export type PlaybackSkipOptions = {
  readonly autoSkipEnabled?: boolean;
  readonly skipRecap?: boolean;
  readonly skipIntro?: boolean;
  readonly skipCredits?: boolean;
  readonly autoNextEnabled?: boolean;
};

/** One reading of the skip toggles, shared by mpv and VLC so both skip the same segments. */
export function playbackSkipConfig(options: PlaybackSkipOptions): PlaybackSkipConfig {
  const on = options.autoSkipEnabled !== false;
  return {
    skipRecap: on && (options.skipRecap ?? true),
    skipIntro: on && (options.skipIntro ?? true),
    skipPreview: false,
    skipCredits: on && (options.skipCredits ?? true),
    skipSponsor: on,
    autoNextEnabled: on && (options.autoNextEnabled ?? false),
  };
}

export function isPlaybackAutoSkipEnabled(
  kind: PlaybackSkipKind,
  config: PlaybackSkipConfig,
): boolean {
  switch (kind) {
    case "recap":
      return config.skipRecap;
    case "intro":
      return config.skipIntro;
    case "preview":
      return false;
    case "credits":
      // hybrid: skip credits when the toggle is on OR autoNext is active
      return config.skipCredits || config.autoNextEnabled;
    case "sponsor":
      // SponsorBlock segments are only fetched for categories the user opted into.
      return config.skipSponsor !== false;
  }
}

/**
 * First timed segment that contains `positionSeconds`, ignoring user skip toggles.
 * Used for mpv skip prompts (manual offer + `i` / click target) even when auto-skip is off.
 */
export function findPlaybackSegmentAtPosition(
  timing: PlaybackTimingMetadata | null | undefined,
  positionSeconds: number,
): ActivePlaybackSkip | null {
  if (!timing || !Number.isFinite(positionSeconds) || positionSeconds < 0) {
    return null;
  }

  // Never skip at position 0 — the episode hasn't started playing yet.
  // mpv reports position 0 briefly at startup; auto-skip at 0 would
  // jump the intro before any content appears.
  if (positionSeconds < 0.5) {
    return null;
  }

  for (const [kind, segments] of segmentGroups(timing)) {
    for (const segment of segments) {
      const startSeconds = normalizeStartSeconds(segment.startMs);
      const endSeconds = normalizeEndSeconds(segment.endMs);
      if (endSeconds === null || endSeconds <= startSeconds) {
        continue;
      }
      if (positionSeconds >= startSeconds && positionSeconds < endSeconds - 0.25) {
        return {
          kind,
          startSeconds,
          endSeconds,
          key: `${kind}:${startSeconds}:${endSeconds}`,
        };
      }
    }
  }

  return null;
}

export function playbackSkipKindLabel(kind: PlaybackSkipKind): string {
  switch (kind) {
    case "intro":
      return "Skip intro";
    case "recap":
      return "Skip recap";
    case "credits":
      return "Skip credits";
    case "preview":
      return "Skip preview";
    case "sponsor":
      return "Skip sponsor";
  }
}

export function findActivePlaybackSkip(
  timing: PlaybackTimingMetadata | null | undefined,
  positionSeconds: number,
  config: PlaybackSkipConfig,
): ActivePlaybackSkip | null {
  const segment = findPlaybackSegmentAtPosition(timing, positionSeconds);
  if (!segment) return null;
  if (!isPlaybackAutoSkipEnabled(segment.kind, config)) return null;
  return segment;
}

/**
 * Rearms previously skipped segment keys when playback moves backwards.
 * Any segment that starts at or after the new position can be skipped again.
 */
export function pruneSkippedPlaybackSegmentKeys(
  skippedSegmentKeys: ReadonlySet<string>,
  timing: PlaybackTimingMetadata | null | undefined,
  positionSeconds: number,
): Set<string> {
  if (!timing || !Number.isFinite(positionSeconds) || positionSeconds < 0) {
    return new Set(skippedSegmentKeys);
  }

  const rearmableKeys = new Set<string>();
  for (const [kind, segments] of segmentGroups(timing)) {
    for (const segment of segments) {
      const startSeconds = normalizeStartSeconds(segment.startMs);
      const endSeconds = normalizeEndSeconds(segment.endMs);
      if (endSeconds === null || endSeconds <= startSeconds) continue;
      // Re-arm if the segment's end is still ahead — covers both "before the segment"
      // and "seeking into the middle of it" (startSeconds < positionSeconds < endSeconds).
      if (endSeconds > positionSeconds) {
        rearmableKeys.add(`${kind}:${startSeconds}:${endSeconds}`);
      }
    }
  }

  if (rearmableKeys.size === 0) {
    return new Set(skippedSegmentKeys);
  }

  const next = new Set<string>();
  for (const key of skippedSegmentKeys) {
    if (!rearmableKeys.has(key)) {
      next.add(key);
    }
  }
  return next;
}
