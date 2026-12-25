import { episodeIdentityForHistory } from "@/app/playback/playback-history-identity";
import {
  playbackAudioPreference,
  playbackQualityPreference,
  playbackSubtitlePreference,
  type PlaybackProfileContextInput,
} from "@/app/playback/playback-profile-context";
import { shouldAttemptLateSubtitleLookup } from "@/app/playback/subtitle-selection";
import type { Container } from "@/container";
import { resolveProvenNumericTmdbId } from "@/domain/catalog/tmdb-identity";
import { seasonEpisodeCode } from "@/domain/media/spoken-episode";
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
import type {
  PlaybackResolveInput,
  PlaybackResolveOutput,
} from "@/services/playback/PlaybackResolveService";
import type { PlaybackResolveWorkRequest } from "@/services/playback/PlaybackResolveWorkService";
import {
  mergeSubtitleTracks,
  resolveSubtitlesByTmdbId,
  resolveWyzieApiKey,
  selectAutomaticSubtitle,
} from "@/subtitle";
import { blockedLiteralTargetReason } from "@kunai/core";
import { isStremioAddonProviderId } from "@kunai/providers";
import type { HistoryProgress } from "@kunai/storage";

import { historyLookup, modeOf, type KnownTitle } from "./phone-library";
import { toWebVtt } from "./phone-subtitles";
import type { PhonePlay, PhoneProgress, PhoneSubtitle } from "./phone-types";

/** Streams looked at for one Play before saying none of them suits a browser. */
const MAX_STREAMS = 5;
/** Enough to tell a playlist, an MP4 and a Matroska file apart. */
const PROBE_BYTES = 1_024;
/** A source that answers and then sends nothing is given up after this, for the next one. */
const OPENING_LIMIT_MS = 10_000;
const MAX_SUBTITLES = 12;
/** How long a film may wait for subtitles its source did not send. */
const SUBTITLE_SEARCH_MS = 5_000;
/** How long a page that ended or closed can still play the same address. */
const COME_BACK_MS = 30 * 60_000;
const MAX_SUBTITLE_BYTES = 4 * 1_024 * 1_024;

type BrowserMedia = "hls" | "file";

export type PhoneRequest = {
  readonly device: string;
  readonly known: KnownTitle;
  readonly title: TitleInfo;
  readonly episode: EpisodeInfo;
  readonly providerId: string;
  readonly start: number;
  /** The session the browser could not play, so its stream is not offered again. */
  readonly failed?: string;
  readonly signal: AbortSignal;
};

type Session = {
  readonly id: string;
  readonly known: KnownTitle;
  readonly title: TitleInfo;
  readonly episode: EpisodeInfo;
  readonly providerId: string;
  readonly streamUrl: string;
  readonly gateway: StreamGateway;
  readonly token: string;
  readonly subtitleUrls: readonly string[];
  readonly blocked: readonly string[];
  /** Sources asked so far. Another version comes from the rest first. */
  readonly askedSources: readonly string[];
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

export type PhoneContainer = Pick<Container, "historyRepository" | "playbackEventRepository"> & {
  readonly config: PlaybackProfileContextInput["config"] &
    Pick<
      Container["config"],
      | "autoNext"
      | "favoriteSources"
      | "getRaw"
      | "quitNearEndThresholdMode"
      | "recoveryMode"
      | "startupPriority"
    >;
  readonly playbackResolveWork: {
    readonly resolve: (
      input: PlaybackResolveInput,
      request: PlaybackResolveWorkRequest,
    ) => Promise<Pick<PlaybackResolveOutput, "stream" | "providerId">>;
  };
  readonly providerRegistry: Pick<Container["providerRegistry"], "getCompatible" | "getMetadata">;
  readonly diagnosticsService: Pick<Container["diagnosticsService"], "record">;
};

export type PhonePlaybackOptions = {
  readonly openGateway?: () => StreamGateway;
  readonly searchSubtitles?: typeof resolveSubtitlesByTmdbId;
  readonly openingLimitMs?: number;
  /** Only when the page runs on the machine Kunai runs on, so both reach the same addresses. */
  readonly direct?: boolean;
  /** Told after the history has it, so a watch on the phone reaches AniList and Trakt too. */
  readonly onSaved?: (titleId: string, saved: HistoryProgress) => void;
};

/** What the first bytes and the type say, for the two things a phone browser plays by itself. */
export function browserMedia(contentType: string, head: Uint8Array): BrowserMedia | null {
  const text = new TextDecoder("latin1").decode(head);
  if (
    /mpegurl/i.test(contentType) ||
    text
      .replace(/^\u00ef\u00bb\u00bf/, "")
      .trimStart()
      .startsWith("#EXTM3U")
  )
    return "hls";
  // ISO media (MP4) names itself in its fifth to eighth byte. Matroska, DASH and FLV do not play.
  return text.slice(4, 8) === "ftyp" ? "file" : null;
}

/** The address a page can open by itself. One whose source wants headers only answers Kunai. */
export function directAddress({
  url,
  headers,
}: Pick<StreamInfo, "url" | "headers">): string | undefined {
  const wanted = new Headers(headers);
  const picky = wanted.has("referer") || wanted.has("origin") || wanted.has("cookie");
  return url.startsWith("https://") && !picky ? url : undefined;
}

const languageNames = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });

/** The language's name, else what the source calls the track. */
function languageLabel(language: string | undefined, display: string | undefined): string {
  const named =
    language && /^[a-z]{2,3}(?:-[a-z0-9]+)*$/i.test(language) && languageNames.of(language);
  return named || display?.trim() || "Subtitles";
}

/** One subtitle per language, the chosen one first, from addresses the gateway will open. */
export function phoneSubtitles(
  stream: Pick<StreamInfo, "subtitle" | "subtitleList">,
): readonly { readonly url: string; readonly label: string; readonly language: string }[] {
  const tracks = stream.subtitleList ?? [];
  const chosen = stream.subtitle;
  const ordered = chosen
    ? [
        tracks.find((track) => track.url === chosen) ?? { url: chosen },
        ...tracks.filter((track) => track.url !== chosen),
      ]
    : tracks;
  const seen = new Set<string>();
  return ordered
    .map((track) => ({
      url: track.url,
      language: track.language ?? "und",
      label: languageLabel(track.language, track.display),
    }))
    .filter(({ url, label }) => {
      if (blockedLiteralTargetReason(url) !== null || seen.has(label)) return false;
      seen.add(label);
      return true;
    })
    .slice(0, MAX_SUBTITLES);
}

function resultOf(session: Session, ended: boolean): PlaybackResult {
  return {
    watchedSeconds: session.position,
    duration: session.duration,
    endReason: ended ? "eof" : "quit",
    lastTrustedProgressSeconds: session.position,
    lastReliableProgressSeconds: session.position,
  };
}

/**
 * Plays for the phones, one stream each.
 *
 * Kunai finds and checks a stream as it does for mpv, then reads its first
 * bytes through the same gateway the phone will use, because a browser plays
 * fewer formats than mpv. What the phone reports goes into the same history,
 * by the same rules for "started" and "finished".
 */
export class PhonePlayback {
  private readonly devices = new Map<string, Session>();
  /** The newest Play per device: an older one still looking must not replace it. */
  private readonly newest = new Map<string, PhoneRequest>();

  constructor(
    private readonly container: PhoneContainer,
    private readonly options: PhonePlaybackOptions = {},
  ) {}

  async play(request: PhoneRequest): Promise<PhonePlay | null> {
    const { device, title, episode, signal } = request;
    this.newest.set(device, request);
    const before = this.devices.get(device);
    const retry = before !== undefined && before.id === request.failed;
    const blocked = retry ? [...before.blocked, before.streamUrl] : [];
    const askedSources = new Set(retry ? before.askedSources : []);
    const sources = this.sourcesFor(request, askedSources);
    for (let tried = 0; tried < MAX_STREAMS; tried += 1) {
      signal.throwIfAborted();
      const [source] = sources;
      if (!source) return null;
      const found = await this.resolve({ ...request, providerId: source }, [...blocked]);
      // Asked for one source, the finder may fall back to another.
      const askedBefore = sources.length > 1 && askedSources.has(found.providerId);
      askedSources.add(source).add(found.providerId);
      if (!found.stream || askedBefore || blocked.includes(found.stream.url)) {
        sources.shift();
        continue;
      }
      const stream = await this.withSubtitles(found.stream, request);
      // A generated document is always DASH, which no phone browser opens by itself.
      const opened = stream.deferredLocator?.trim() ? null : await this.open(stream, signal);
      if (!opened) {
        blocked.push(stream.url);
        continue;
      }
      if (signal.aborted) {
        opened.gateway.stop();
        signal.throwIfAborted();
      }
      if (this.newest.get(device) !== request) {
        opened.gateway.stop();
        return null;
      }
      this.stop(device);
      const subtitles = phoneSubtitles(stream);
      const session: Session = {
        id: crypto.randomUUID(),
        known: request.known,
        title,
        episode,
        providerId: found.providerId,
        streamUrl: stream.url,
        gateway: opened.gateway,
        token: opened.token,
        subtitleUrls: opened.subtitleUrls,
        blocked,
        askedSources: [...askedSources],
        ledger: this.newLedger(),
        tracking: false,
        position: request.start,
        duration: 0,
        paused: false,
        heard: 0,
      };
      this.devices.set(device, session);
      return {
        session: session.id,
        media: opened.mediaUrl,
        direct: this.options.direct ? directAddress(stream) : undefined,
        kind: opened.kind,
        title: title.name,
        detail:
          title.type === "series" ? seasonEpisodeCode(episode.season, episode.episode) : undefined,
        poster: title.posterUrl,
        start: request.start,
        source:
          this.container.providerRegistry.getMetadata(found.providerId)?.name ?? found.providerId,
        showSubtitles: Boolean(stream.subtitle),
        autoNext: this.container.config.autoNext,
        subtitles: subtitles.map(({ label, language }, index): PhoneSubtitle => ({
          src: `/s/${session.id}/${index}`,
          label,
          language,
        })),
      };
    }
    return null;
  }

  /**
   * `/g/…`: the stream itself. Its address holds 128 random bits and works
   * only while it plays, and that is what lets it in: an Apple TV asked to
   * show the video fetches it without the phone's cookie. A page that was left
   * can come back for a while, then the address is over.
   */
  async media(request: Request): Promise<Response> {
    const token = new URL(request.url).pathname.split("/")[2];
    const session = [...this.devices.values()].find((playing) => playing.token === token);
    const over = session?.leftAt !== undefined && Date.now() - session.leftAt > COME_BACK_MS;
    if (over) session.gateway.stop();
    if (!session || over) return new Response("not found", { status: 404 });
    return session.gateway.respond(request);
  }

  /** `/s/…`: a subtitle, turned into the one format a browser reads. */
  async subtitle(device: string, id: string, index: number): Promise<Response> {
    const session = this.devices.get(device);
    const path = session?.id === id ? session.subtitleUrls[index] : undefined;
    if (!session || !path) return new Response("not found", { status: 404 });
    const answer = await session.gateway.respond(new Request(`http://phone.local${path}`));
    if (!answer.ok || !answer.body) return new Response("subtitle unavailable", { status: 502 });
    const bytes = await readBoundedBody(answer.body, MAX_SUBTITLE_BYTES);
    const vtt = bytes && toWebVtt(new TextDecoder().decode(bytes));
    if (!vtt) return new Response("subtitle unavailable", { status: 415 });
    return new Response(vtt, { headers: { "content-type": "text/vtt; charset=utf-8" } });
  }

  /** What the page says happened. True when the episode or film was finished by it. */
  progress(device: string, report: PhoneProgress): boolean {
    const session = this.devices.get(device);
    if (!session || session.id !== report.session || report.order <= session.heard) return false;
    session.heard = report.order;
    const { state } = report;
    session.duration = report.duration;
    session.leftAt = state === "ended" || state === "stopped" ? Date.now() : undefined;
    if (!session.tracking) {
      // Nothing to save until it plays; a page coming back from the background starts again here.
      if (state !== "playing") return false;
      this.track(session, report.position);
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
    return this.finish(session, state === "ended");
  }

  /** Ends what a device was playing, keeping its place. */
  stop(device: string): void {
    const session = this.devices.get(device);
    if (!session) return;
    this.devices.delete(device);
    this.finish(session, false);
    session.gateway.stop();
  }

  close(): void {
    for (const device of this.devices.keys()) this.stop(device);
  }

  /**
   * Where to ask, in order. A stream that would not start is often a slow site,
   * and its next file is as slow, so what was asked before comes after the others.
   */
  private sourcesFor(
    { title, known, providerId }: PhoneRequest,
    asked: ReadonlySet<string>,
  ): string[] {
    if (asked.size === 0) return [providerId];
    const others = this.container.providerRegistry
      .getCompatible(title, modeOf(known.lane))
      .map(({ metadata }) => metadata.id)
      .filter((id) => !asked.has(id) && !isStremioAddonProviderId(id));
    return [...others.slice(0, MAX_STREAMS - 1), providerId];
  }

  private resolve(
    { title, episode, known, providerId, signal }: PhoneRequest,
    blocked: readonly string[],
  ) {
    const { config } = this.container;
    const mode = modeOf(known.lane);
    const profile = { mode, title, config } as const;
    return this.container.playbackResolveWork.resolve(
      {
        title,
        episode,
        mode,
        providerId,
        audioPreference: playbackAudioPreference(profile),
        subtitlePreference: playbackSubtitlePreference(profile),
        qualityPreference: playbackQualityPreference(profile),
        startupPriority: config.startupPriority,
        favoriteSourceNames: config.favoriteSources,
        recoveryMode: config.recoveryMode,
        preferFreshStream: blocked.length > 0,
        blockedStreamUrls: blocked,
        excludeStremioAddons: true,
        signal,
      },
      { intentKind: "playback", budgetLane: "user-blocking" },
    );
  }

  /**
   * The subtitles the settings ask for, searched with the person's own Wyzie
   * key when the source has none. A page cannot add them once it is playing, so
   * this waits for them, but not for long.
   */
  private async withSubtitles(stream: StreamInfo, request: PhoneRequest): Promise<StreamInfo> {
    const { title, episode, known, signal } = request;
    const { config } = this.container;
    const mode = modeOf(known.lane);
    const language = playbackSubtitlePreference({ mode, title, config });
    const tmdbId = resolveProvenNumericTmdbId(title, mode);
    const apiKey = resolveWyzieApiKey(config.getRaw().wyzieApiKey);
    const wanted = shouldAttemptLateSubtitleLookup({
      stream,
      requestedSubLang: language,
      hasTmdbId: tmdbId !== null,
    });
    if (!wanted.attempt || !tmdbId || !apiKey) return stream;
    const series = title.type === "series";
    const found = await (this.options.searchSubtitles ?? resolveSubtitlesByTmdbId)({
      tmdbId,
      type: title.type,
      season: series ? episode.season : undefined,
      episode: series ? episode.episode : undefined,
      preferredLang: language,
      apiKey,
      signal: AbortSignal.any([signal, AbortSignal.timeout(SUBTITLE_SEARCH_MS)]),
    }).catch(() => null);
    if (!found || found.list.length === 0) return stream;
    const subtitleList = mergeSubtitleTracks(stream.subtitleList, found.list);
    const chosen = selectAutomaticSubtitle(subtitleList, language)?.url ?? found.selected;
    return { ...stream, subtitleList, subtitle: chosen ?? stream.subtitle };
  }

  /** Opens a stream for a browser, or closes it again when a browser could not play it. */
  private async open(stream: StreamInfo, signal: AbortSignal) {
    const gateway = this.options.openGateway?.() ?? createStreamGateway({ mounted: true });
    const { mediaUrl, subtitleUrls } = gateway.registerSession({
      url: stream.url,
      headers: stream.headers,
      subtitles: phoneSubtitles(stream).map(({ url }) => url),
    });
    const limit = AbortSignal.any([
      signal,
      AbortSignal.timeout(this.options.openingLimitMs ?? OPENING_LIMIT_MS),
    ]);
    const over = new Promise<never>((_, reject) => {
      limit.addEventListener("abort", () => reject(limit.reason), { once: true });
    });
    const kind = await Promise.race([this.kindOf(gateway, mediaUrl, limit), over]).catch(
      () => null,
    );
    const token = mediaUrl.split("/")[2];
    if (kind && token) return { gateway, mediaUrl, subtitleUrls, kind, token };
    gateway.stop();
    return null;
  }

  private async kindOf(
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

  private newLedger(): PlaybackHistoryLedger {
    return new PlaybackHistoryLedger(
      this.container.historyRepository,
      this.container.playbackEventRepository,
      (error) =>
        this.container.diagnosticsService.record({
          category: "playback",
          operation: "playback.history.persist",
          level: "warn",
          message: "Playback history write dropped after a persistence failure",
          context: { error: error.message },
        }),
    );
  }

  private track(session: Session, start: number): void {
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

  private finish(session: Session, ended: boolean): boolean {
    if (!session.tracking) return false;
    session.tracking = false;
    const result = resultOf(session, ended);
    const threshold = this.container.config.quitNearEndThresholdMode;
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
    const saved = this.container.historyRepository.getLatestForTitle(session.title.id);
    if (saved) this.options.onSaved?.(session.title.id, saved);
    return completed;
  }
}
