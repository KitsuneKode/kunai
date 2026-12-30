import { episodeIdentityForHistory } from "@/app/playback/playback-history-identity";
import {
  playbackSubtitlePreference,
  type PlaybackProfileContextInput,
} from "@/app/playback/playback-profile-context";
import { searchPlaybackSubtitles, UNKNOWN_EPISODE } from "@/app/playback/subtitle-search";
import { shouldAttemptLateSubtitleLookup } from "@/app/playback/subtitle-selection";
import type { Container } from "@/container";
import { resolveProvenNumericTmdbId } from "@/domain/catalog/tmdb-identity";
import { shouldPersistHistory, toHistoryTimestamp } from "@/domain/playback/playback-history";
import {
  didPlaybackReachCompletionThreshold,
  shouldMarkEpisodeCompleted,
} from "@/domain/playback/playback-policy";
import {
  evaluateProgressEngage,
  trustedProgressFromPlaybackResult,
} from "@/domain/playback/progress-engage-policy";
import type { EpisodeInfo, PlaybackResult, StreamInfo, TitleInfo } from "@/domain/types";
import { createStreamGateway, type StreamGateway } from "@/infra/player/stream-gateway";
import { PlaybackHistoryLedger } from "@/services/continuation/playback-history-ledger";
import { readBoundedBody } from "@/services/network/bounded-body";
import { recordPlaybackStreamOutcome } from "@/services/playback/record-source-outcome";
import { addonFile, downloadAddonFile } from "@/services/playback/subtitle-addon";
import { mergeSubtitleTracks, resolveSubtitlesByTmdbId } from "@/subtitle";
import type { HistoryProgress } from "@kunai/storage";

import { historyLookup, modeOf, type KnownTitle } from "./phone-library";
import { type BrowserMedia, browserMedia } from "./phone-opens";
import type { PhoneRequest } from "./phone-playback-types";
import { phoneSubtitles, toWebVtt } from "./phone-subtitles";
import type { PhoneProgress, PhoneSubtitle } from "./phone-types";

/** Enough to tell a playlist, an MP4 and a Matroska file apart. */
const PROBE_BYTES = 1_024;
/** A source that answers and then sends nothing is given up after this, for the next one. */
export const OPENING_LIMIT_MS = 10_000;
/** How long a film may wait for subtitles its source did not send. */
const SUBTITLE_SEARCH_MS = 5_000;
const MAX_SUBTITLE_BYTES = 4 * 1_024 * 1_024;

/** A stream that was opened and answers with something this phone can play. */
export type OpenedStream = {
  readonly gateway: StreamGateway;
  readonly mediaUrl: string;
  readonly subtitleUrls: readonly string[];
  readonly kind: BrowserMedia;
  readonly token: string;
};

export type PlaybackSession = {
  readonly id: string;
  readonly known: KnownTitle;
  readonly title: TitleInfo;
  readonly episode: EpisodeInfo;
  readonly providerId: string;
  readonly streamUrl: string;
  readonly gateway: Pick<StreamGateway, "respond" | "stop">;
  readonly token: string;
  readonly subtitleUrls: readonly string[];
  readonly stream?: StreamInfo;
  late?: { track: PhoneSubtitle; text: string }[];
  readonly blocked: readonly string[];
  /** Sources asked so far. Another version comes from the rest first. */
  readonly askedSources: readonly string[];
  readonly failedSources: readonly string[];
  readonly ledger: PlaybackHistoryLedger;
  tracking: boolean;
  position: number;
  duration: number;
  paused: boolean;
  /** The newest report taken from the page; an older one arriving late is dropped. */
  heard: number;
  /** When the page said it had ended or closed, until it plays again. */
  leftAt?: number;
};

type SubtitleLookupContainer = {
  readonly config: PlaybackProfileContextInput["config"] & Pick<Container["config"], "getRaw">;
  readonly catalogIdentityService?: Pick<Container["catalogIdentityService"], "cachedAnime">;
};

type LedgerContainer = Pick<Container, "historyRepository" | "playbackEventRepository"> & {
  readonly config: Pick<Container["config"], "quitNearEndThresholdMode">;
  readonly diagnosticsService: Pick<Container["diagnosticsService"], "record">;
  readonly providerHealth?: Pick<Container["providerHealth"], "get" | "set">;
};

export async function attachLateSubtitles(
  container: SubtitleLookupContainer,
  stream: StreamInfo,
  request: PhoneRequest,
  searchSubtitles: typeof resolveSubtitlesByTmdbId = resolveSubtitlesByTmdbId,
  more = false,
  requested?: string,
): Promise<{ stream: StreamInfo; message?: string }> {
  const { title, episode, known, signal } = request;
  const { config } = container;
  const mode = modeOf(known.lane);
  const language = requested ?? playbackSubtitlePreference({ mode, title, config });
  const tmdbId = resolveProvenNumericTmdbId(title, mode);
  const wanted = shouldAttemptLateSubtitleLookup({
    stream,
    requestedSubLang: language,
    hasTmdbId: !!tmdbId || !!title.externalIds?.imdbId,
  });
  if (!more && !wanted.attempt) return { stream };
  if (
    mode === "anime" &&
    ((known.title.externalIds?.anilistId &&
      known.title.externalIds.anilistId !== title.externalIds?.anilistId) ||
      (known.title.externalIds?.tmdbId && known.title.externalIds.tmdbId !== tmdbId))
  )
    return { stream, message: UNKNOWN_EPISODE };
  const found = await searchPlaybackSubtitles(
    container,
    {
      mode,
      title,
      episode,
      stream,
      language,
      manual: more,
      signal: AbortSignal.any([signal, AbortSignal.timeout(SUBTITLE_SEARCH_MS)]),
    },
    searchSubtitles,
  );
  if (!found.selected || signal.aborted) return { stream, message: found.message };
  return {
    stream: {
      ...stream,
      subtitleList: mergeSubtitleTracks(stream.subtitleList, found.list),
      subtitle: found.selected,
    },
  };
}

function mountStream(stream: StreamInfo, openGateway?: () => StreamGateway) {
  const gateway = openGateway?.() ?? createStreamGateway({ mounted: true });
  const session = gateway.registerSession({
    url: stream.url,
    headers: stream.headers,
    subtitles: phoneSubtitles(stream).map(({ url }) => url),
  });
  return { gateway, ...session };
}

/** Resolve a single late file without handing an external URL to the page. */
export async function lateTrackText(
  stream: StreamInfo,
  signal: AbortSignal,
  openGateway?: () => StreamGateway,
) {
  const url = stream.subtitle;
  if (!url) return null;
  if (addonFile(url)) {
    const file = await downloadAddonFile(url, signal);
    return file ? new TextDecoder().decode(file.bytes) : null;
  }
  const { gateway, subtitleUrls } = mountStream(
    { ...stream, subtitleList: [], headers: {} },
    openGateway,
  );
  try {
    const path = subtitleUrls[0];
    if (!path) return null;
    const response = await readSubtitleVtt({ gateway }, path, signal);
    return response.ok ? await response.text() : null;
  } finally {
    gateway.stop();
  }
}

export function registerStream(
  stream: StreamInfo,
  kind: BrowserMedia,
  openGateway?: () => StreamGateway,
): OpenedStream | null {
  const { gateway, mediaUrl, subtitleUrls } = mountStream(stream, openGateway);
  const token = mediaUrl.split("/")[2];
  if (token) return { gateway, mediaUrl, subtitleUrls, kind, token };
  gateway.stop();
  return null;
}

/** Opens a stream for a browser, or closes it again when a browser could not play it. */
export async function openBrowserStream(
  stream: StreamInfo,
  signal: AbortSignal,
  options: { readonly openGateway?: () => StreamGateway; readonly openingLimitMs?: number } = {},
): Promise<OpenedStream | null> {
  // A generated document is always DASH, which no phone browser opens by itself.
  if (stream.deferredLocator?.trim()) return null;
  const { gateway, mediaUrl, subtitleUrls } = mountStream(stream, options.openGateway);
  const limit = AbortSignal.any([
    signal,
    AbortSignal.timeout(options.openingLimitMs ?? OPENING_LIMIT_MS),
  ]);
  const over = new Promise<never>((_, reject) => {
    limit.addEventListener("abort", () => reject(limit.reason), { once: true });
  });
  const kind = await Promise.race([probeBrowserMedia(gateway, mediaUrl, limit), over]).catch(
    () => null,
  );
  const token = mediaUrl.split("/")[2];
  if (kind && token) return { gateway, mediaUrl, subtitleUrls, kind, token };
  gateway.stop();
  return null;
}

async function probeBrowserMedia(
  gateway: StreamGateway,
  mediaUrl: string,
  signal: AbortSignal,
): Promise<BrowserMedia | null> {
  const answer = await gateway.respond(
    new Request(`http://phone.local${mediaUrl}`, {
      headers: { range: `bytes=0-${PROBE_BYTES - 1}` },
      signal,
    }),
  );
  if (!answer.ok || !answer.body) return null;
  // The first chunk may be only a few bytes, too few to name the format.
  const reader = answer.body.getReader();
  const head: number[] = [];
  while (head.length < PROBE_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    head.push(...value.subarray(0, PROBE_BYTES - head.length));
  }
  await reader.cancel().catch(() => {});
  return browserMedia(answer.headers.get("content-type") ?? "", Uint8Array.from(head));
}

/** Reads a mounted subtitle track and converts it into WebVTT for `<track>`. */
export async function readSubtitleVtt(
  session: Pick<PlaybackSession, "gateway">,
  path: string,
  signal?: AbortSignal,
): Promise<Response> {
  const answer = await session.gateway.respond(
    new Request(`http://phone.local${path}`, { signal }),
  );
  if (!answer.ok || !answer.body) return new Response("subtitle unavailable", { status: 502 });
  const bytes = await readBoundedBody(answer.body, MAX_SUBTITLE_BYTES, signal);
  const vtt = bytes && toWebVtt(new TextDecoder().decode(bytes));
  if (!vtt) return new Response("subtitle unavailable", { status: 415 });
  return new Response(vtt, { headers: { "content-type": "text/vtt; charset=utf-8" } });
}

export function createSessionState(
  container: LedgerContainer,
  input: {
    readonly known: KnownTitle;
    readonly title: TitleInfo;
    readonly episode: EpisodeInfo;
    readonly start: number;
    readonly providerId: string;
  },
) {
  const ledger = new PlaybackHistoryLedger(
    container.historyRepository,
    container.playbackEventRepository,
    (error) =>
      container.diagnosticsService.record({
        category: "playback",
        operation: "playback.history.persist",
        level: "warn",
        message: "Playback history write dropped after a persistence failure",
        context: { error: error.message },
      }),
  );
  // Bound unattended URLs even when a device disconnects before acknowledging Play.
  return {
    known: input.known,
    title: input.title,
    episode: input.episode,
    providerId: input.providerId,
    ledger,
    leftAt: Date.now(),
    tracking: false,
    position: input.start,
    duration: 0,
    paused: false,
    heard: 0,
  };
}

function resultOf(session: PlaybackSession, ended: boolean): PlaybackResult {
  return {
    watchedSeconds: session.position,
    duration: session.duration,
    endReason: ended ? "eof" : "quit",
    lastTrustedProgressSeconds: session.position,
    lastReliableProgressSeconds: session.position,
  };
}

function startSessionTracking(session: PlaybackSession, start: number): void {
  const { id, kind, title, externalIds } = historyLookup({
    ...session.known,
    title: session.title,
  });
  session.ledger.start(
    {
      title: { id, kind, title: title ?? session.title.name, externalIds },
      episode: episodeIdentityForHistory(session.title, session.episode),
      providerId: session.providerId,
      posterUrl: session.title.posterUrl,
      mediaKind: kind,
    },
    start,
  );
  session.tracking = true;
  session.paused = false;
}

export function finishSessionTracking(
  container: LedgerContainer,
  session: PlaybackSession,
  ended: boolean,
  onSaved?: (titleId: string, saved: HistoryProgress) => void,
): boolean {
  if (!session.tracking) return false;
  session.tracking = false;
  const result = resultOf(session, ended);
  const threshold = container.config.quitNearEndThresholdMode;
  if (!shouldPersistHistory(result, null, threshold)) {
    session.ledger.discard();
    return false;
  }
  const completed = shouldMarkEpisodeCompleted(result, null, threshold);
  session.ledger.finalize({
    positionSeconds: toHistoryTimestamp(result, null, threshold),
    durationSeconds: session.duration,
    completed,
    bumpLastWatched: evaluateProgressEngage(trustedProgressFromPlaybackResult(result), {
      reachedCompletionThreshold: didPlaybackReachCompletionThreshold(result, null, threshold),
    }).shouldBumpLastWatched,
  });
  const saved = container.historyRepository.getLatestForTitle(session.title.id);
  if (saved) onSaved?.(session.title.id, saved);
  return completed;
}

/** Applies one ordered playback report to a session ledger. Returns true if it completed. */
export function applySessionProgress(
  container: LedgerContainer,
  session: PlaybackSession,
  report: PhoneProgress,
  onSaved?: (titleId: string, saved: HistoryProgress) => void,
): boolean {
  if (session.id !== report.session || report.order <= session.heard) return false;
  session.heard = report.order;
  const { state } = report;
  session.duration = report.duration;
  session.leftAt = state === "ended" || state === "stopped" ? Date.now() : undefined;
  if (!session.tracking) {
    // Nothing to save until it plays; a page coming back from the background starts again here.
    if (state !== "playing") return false;
    startSessionTracking(session, report.position);
    if (container.providerHealth)
      recordPlaybackStreamOutcome(container.providerHealth, {
        providerId: session.providerId,
        survived: true,
        at: new Date().toISOString(),
      });
  }
  session.position = report.position;
  if (state === "playing") {
    if (session.paused) session.ledger.onResumed(report.position, report.duration);
    else session.ledger.onProgress(report.position, report.duration);
    session.paused = false;
    return false;
  }
  if (state === "seeked") {
    session.ledger.onSeek(report.position, report.duration);
    return false;
  }
  if (state === "paused") {
    session.ledger.onPaused(report.position, report.duration);
    session.paused = true;
    return false;
  }
  return finishSessionTracking(container, session, state === "ended", onSaved);
}
