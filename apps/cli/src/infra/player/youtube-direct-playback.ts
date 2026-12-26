import type { DirectMediaAddress, PlaybackResult, StreamInfo } from "@/domain/types";

import type { PlayerPlaybackEvent } from "./PlayerService";

/** Stop trusting direct googlevideo URLs slightly before YouTube's `expire` instant. */
export const YOUTUBE_DIRECT_EXPIRY_MARGIN_MS = 60_000;

/**
 * True when `url` is a direct Google/YouTube CDN stream (videoplayback or HLS
 * manifest) extracted from yt-dlp metadata.
 */
export function isYoutubeDirectMediaUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!/^https:\/\//i.test(trimmed)) return false;
  try {
    const host = new URL(trimmed).hostname.toLowerCase();
    return host === "googlevideo.com" || host.endsWith(".googlevideo.com");
  } catch {
    return false;
  }
}

export function isDirectMediaFresh(
  directMedia: DirectMediaAddress | undefined,
  now: number = Date.now(),
  marginMs: number = YOUTUBE_DIRECT_EXPIRY_MARGIN_MS,
): boolean {
  if (!directMedia?.url) return false;
  if (directMedia.expiresAt === undefined) return true;
  if (!Number.isFinite(directMedia.expiresAt) || directMedia.expiresAt <= 0) return false;
  return now < directMedia.expiresAt - marginMs;
}

/**
 * Convert a YouTube `StreamInfo` carrying fresh direct media addresses into the
 * direct playback stream handed to mpv or VLC on the first attempt. Returns null
 * when no direct address exists or the address has expired.
 */
export function toDirectYoutubePlaybackStream(
  stream: StreamInfo,
  now: number = Date.now(),
): StreamInfo | null {
  if (!stream.requiresYtdl || !stream.directMedia) return null;
  if (!isDirectMediaFresh(stream.directMedia, now)) return null;
  return {
    ...stream,
    url: stream.directMedia.url,
    audioUrl: stream.directMedia.audioUrl,
    headers: { ...stream.directMedia.headers },
    requiresYtdl: false,
    directMedia: undefined,
  };
}

/**
 * True when a direct YouTube attempt failed before any playback started (e.g.
 * HTTP 403 after an IP/network change or an address that expired in flight),
 * so the player should fall back silently to ytdl_hook within the same start.
 */
export function shouldFallbackDirectYoutubePlayback(
  result: PlaybackResult,
  aborted: boolean | undefined,
): boolean {
  if (aborted) return false;
  const failed = result.endReason === "error" || result.suspectedDeadStream === true;
  if (!failed) return false;
  // Not `lastReliableProgressSeconds`: a resume point is written there before
  // anything has played.
  const progress = Math.max(result.watchedSeconds, result.lastNonZeroPositionSeconds ?? 0);
  return progress === 0;
}

const SUPPRESSIBLE_FALLBACK_EVENTS = new Set<PlayerPlaybackEvent["type"]>([
  "ipc-command-failed",
  "ipc-stalled",
  "player-closed",
  "stream-stalled",
  "stream-unrecoverable",
]);

/**
 * Hold failure/close events during a direct YouTube attempt until we know
 * whether it succeeded or fell back silently to ytdl_hook.
 */
export function createDirectFallbackEventGate(publish: (event: PlayerPlaybackEvent) => void) {
  let held: PlayerPlaybackEvent[] = [];
  let outputStarted = false;
  const flush = () => {
    const pending = held;
    held = [];
    for (const event of pending) publish(event);
  };
  return {
    publish(event: PlayerPlaybackEvent) {
      if (event.type === "playback-started" || event.type === "playback-progress") {
        outputStarted = true;
        // Told in order, or an old stall would follow the picture.
        flush();
      }
      if (!outputStarted && SUPPRESSIBLE_FALLBACK_EVENTS.has(event.type)) {
        held.push(event);
        return;
      }
      publish(event);
    },
    flush,
    discard() {
      held = [];
    },
  };
}

export function safeUrlHost(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

export function directYoutubeFallbackDiagnosticContext(url: string | null | undefined) {
  return {
    operation: "mpv.youtube.direct-fallback",
    status: "failed" as const,
    severity: "recoverable" as const,
    failureClass: "http" as const,
    message: "Direct YouTube address failed to open; falling back to ytdl_hook",
    context: { streamHost: safeUrlHost(url) },
  };
}

/**
 * Try the direct YouTube stream first behind a silent event gate; if it fails
 * before starting playback (e.g. IP change / 403 / expiry), run the fallback
 * path within the same start and without flashing an error on screen.
 */
export async function runWithDirectYoutubeFallback(input: {
  readonly publish: (event: PlayerPlaybackEvent) => void;
  readonly aborted?: () => boolean;
  readonly runDirect: (
    gatedPublish: (event: PlayerPlaybackEvent) => void,
  ) => Promise<PlaybackResult>;
  readonly onFallback?: () => void;
  readonly runFallback: () => Promise<PlaybackResult>;
}): Promise<PlaybackResult> {
  const gate = createDirectFallbackEventGate(input.publish);
  const directResult = await input.runDirect(gate.publish);
  if (shouldFallbackDirectYoutubePlayback(directResult, input.aborted?.())) {
    gate.discard();
    input.onFallback?.();
    return await input.runFallback();
  }
  gate.flush();
  return directResult;
}
