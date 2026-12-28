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
import { AniSkipTimingSource } from "@/infra/timing/AniSkipTimingSource";
import { IntroDbTimingSource } from "@/infra/timing/IntroDbTimingSource";
import { PlaybackTimingAggregator } from "@/infra/timing/PlaybackTimingAggregator";
import { PlaybackHistoryLedger } from "@/services/continuation/playback-history-ledger";
import { readBoundedBody } from "@/services/network/bounded-body";
import type {
  PlaybackResolveInput,
  PlaybackResolveOutput,
} from "@/services/playback/PlaybackResolveService";
import type { PlaybackResolveWorkRequest } from "@/services/playback/PlaybackResolveWorkService";
import { orderAfterFailedStart } from "@/services/playback/provider-ordering";
import { recordPlaybackStreamOutcome } from "@/services/playback/record-source-outcome";
import {
  mergeSubtitleTracks,
  resolveSubtitlesByTmdbId,
  resolveWyzieApiKey,
  selectAutomaticSubtitle,
} from "@/subtitle";
import { isStremioAddonProviderId } from "@kunai/providers";
import type { HistoryProgress } from "@kunai/storage";

import { firstToPlay, type Look, type Pace } from "./first-to-play";
import { elsewhere, NO_GATEWAY } from "./phone-elsewhere";
import { historyLookup, modeOf, type KnownTitle } from "./phone-library";
import { type BrowserMedia, browserMedia, opensAlone } from "./phone-opens";
import { type Place, quickestPlace } from "./phone-quickest";
import {
  bestFirst,
  browserSources,
  changeSources,
  isAnimeBackup,
  linkedSeason,
  matchesAudio,
  readSources,
  resetSourceHealth,
  spoken,
  whyNothing,
  withBackups,
} from "./phone-sources";
import { phoneSubtitles, toWebVtt } from "./phone-subtitles";
import type {
  PhoneAsked,
  PhoneAudio,
  PhoneElsewhere,
  PhonePlay,
  PhoneProgress,
  PhoneSkip,
  PhoneSubtitle,
} from "./phone-types";

/** Streams looked at for one Play before saying none of them suits a browser. */
const MAX_STREAMS = 5;
/** Enough to tell a playlist, an MP4 and a Matroska file apart. */
const PROBE_BYTES = 1_024;
/** A source that answers and then sends nothing is given up after this, for the next one. */
const OPENING_LIMIT_MS = 10_000;
/** How long a film may wait for subtitles its source did not send. */
const SUBTITLE_SEARCH_MS = 5_000;
/** How long a page that ended or closed can still play the same address. */
const COME_BACK_MS = 30 * 60_000;
const MAX_SUBTITLE_BYTES = 4 * 1_024 * 1_024;

export type PhoneRequest = {
  readonly device: string;
  readonly known: KnownTitle;
  readonly title: TitleInfo;
  readonly episode: EpisodeInfo;
  readonly providerId: string;
  readonly start: number;
  /** The session the browser could not play, so its stream is not offered again. */
  readonly failed?: string;
  /** A pinned source that just timed out before it could start a session. */
  readonly avoid?: string;
  /** The one source to ask, when someone picked it. */
  readonly source?: string;
  /** What an anime should speak this time, whatever the settings say. */
  readonly audio?: PhoneAudio;
  readonly signal: AbortSignal;
};

type Session = {
  readonly id: string;
  readonly known: KnownTitle;
  readonly title: TitleInfo;
  readonly episode: EpisodeInfo;
  readonly providerId: string;
  readonly streamUrl: string;
  readonly gateway: Pick<StreamGateway, "respond" | "stop">;
  readonly token: string;
  readonly subtitleUrls: readonly string[];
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

export type PhoneContainer = Pick<Container, "historyRepository" | "playbackEventRepository"> & {
  readonly config: PlaybackProfileContextInput["config"] &
    Pick<
      Container["config"],
      | "autoNext"
      | "skipCredits"
      | "skipIntro"
      | "skipRecap"
      | "favoriteSources"
      | "getRaw"
      | "quitNearEndThresholdMode"
      | "recoveryMode"
      | "startupPriority"
    > &
    Partial<Pick<Container["config"], "update" | "save">>;
  readonly playbackResolveWork: {
    readonly resolve: (
      input: PlaybackResolveInput,
      request: PlaybackResolveWorkRequest,
    ) => Promise<
      Pick<PlaybackResolveOutput, "stream" | "providerId"> &
        Partial<Pick<PlaybackResolveOutput, "attempts">>
    >;
  };
  readonly catalogIdentityService?: Pick<Container["catalogIdentityService"], "cachedAnime">;
  /** What was found out about each source before, here. */
  readonly providerHealth?: Pick<Container["providerHealth"], "get" | "set"> &
    Partial<Pick<Container["providerHealth"], "delete" | "deleteMany">>;
  readonly endpointHealth?: Partial<Pick<Container["endpointHealth"], "deleteByProvider">>;
  readonly providerRegistry: Pick<Container["providerRegistry"], "getCompatible" | "getMetadata"> &
    Partial<Pick<Container["providerRegistry"], "getAllRegistered" | "setPriority">>;
  readonly diagnosticsService: Pick<Container["diagnosticsService"], "record">;
};

export type PhonePlaybackOptions = {
  readonly openGateway?: () => StreamGateway;
  readonly searchSubtitles?: typeof resolveSubtitlesByTmdbId;
  readonly timing?: Pick<PlaybackTimingAggregator, "resolve">;
  readonly openingLimitMs?: number;
  /**
   * Only when the page runs on the machine Kunai runs on, so both reach the same
   * addresses. Names the sources to ask first: those whose streams a phone's own
   * player usually opens. Every other source comes after them.
   */
  readonly direct?: { readonly first: readonly string[]; readonly get?: typeof fetch };
  readonly race?: Pace;
  /** Told after the history has it, so a watch on the phone reaches AniList and Trakt too. */
  readonly onSaved?: (titleId: string, saved: HistoryProgress) => void;
};

/** Sources asked at once, and how far apart they start, when the phone opens streams itself. */
const RACE = { nextAfterMs: 650, patienceMs: 1_200, atOnce: 3 } as const;
const READY_SOURCES = 2;

/** A stream that was opened and answers with something this phone can play. */
type Opened = {
  readonly gateway: StreamGateway;
  readonly mediaUrl: string;
  readonly subtitleUrls: readonly string[];
  readonly kind: BrowserMedia;
  readonly token: string;
};
type Found = {
  readonly stream: StreamInfo;
  readonly providerId: string;
  readonly opened: Opened;
  /** Its own address, when the phone's player can open that without Kunai. */
  readonly direct?: string;
};
/** What a Play has asked so far. A retry goes on from the one before it. */
type Trail = {
  readonly blocked: string[];
  readonly asked: Set<string>;
  readonly failed: Set<string>;
};

const communityTiming = new PlaybackTimingAggregator([IntroDbTimingSource, AniSkipTimingSource]);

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
  private readonly looking = new Map<string, Map<string, PhoneAsked>>();

  constructor(
    private readonly container: PhoneContainer,
    private readonly options: PhonePlaybackOptions = {},
  ) {}

  /** The sources asked for the newest Play, in order, and what each one had. */
  asked(device: string): readonly PhoneAsked[] {
    return [...(this.looking.get(device)?.values() ?? [])];
  }

  private tell(device: string, id: string, state: PhoneAsked["state"]): void {
    const source = this.container.providerRegistry.getMetadata(id)?.name ?? id;
    this.looking.get(device)?.set(id, { source, state });
  }

  async play(request: PhoneRequest): Promise<PhonePlay | null> {
    const { device, title, episode, signal } = request;
    this.newest.set(device, request);
    this.looking.set(device, new Map());
    const before = this.devices.get(device);
    const retry = before !== undefined && before.id === request.failed;
    const trail: Trail = {
      blocked: retry ? [...before.blocked, before.streamUrl] : [],
      asked: new Set(retry ? before.askedSources : []),
      failed: new Set(retry ? [...before.failedSources, before.providerId] : []),
    };
    if (!request.source && request.avoid && this.sourcesOf(request).includes(request.avoid)) {
      trail.asked.add(request.avoid);
      trail.failed.add(request.avoid);
    }
    if (retry) this.stop(device);
    const found = this.options.direct
      ? await this.race(request, trail, this.options.direct)
      : await this.oneByOne(request, trail);
    if (!found) return null;
    const { stream, opened } = found;
    if (signal.aborted) {
      opened.gateway.stop();
      signal.throwIfAborted();
    }
    if (this.newest.get(device) !== request) {
      opened.gateway.stop();
      return null;
    }
    this.stop(device);
    const session: Session = {
      ...this.newSession(request, found.providerId),
      id: crypto.randomUUID(),
      streamUrl: stream.url,
      gateway: opened.gateway,
      token: opened.token,
      subtitleUrls: opened.subtitleUrls,
      blocked: trail.blocked,
      askedSources: [...trail.asked],
      failedSources: [...trail.failed],
    };
    this.devices.set(device, session);
    return {
      session: session.id,
      media: opened.mediaUrl,
      direct: found.direct,
      kind: opened.kind,
      title: title.name,
      detail:
        title.type === "series" ? seasonEpisodeCode(episode.season, episode.episode) : undefined,
      poster: title.posterUrl,
      start: request.start,
      source:
        this.container.providerRegistry.getMetadata(found.providerId)?.name ?? found.providerId,
      sourceId: found.providerId,
      sources: this.sourcesOf(request).map((id) => ({
        id,
        name: this.container.providerRegistry.getMetadata(id)?.name ?? id,
      })),
      audio:
        request.known.lane === "anime"
          ? spoken(stream, request.audio ?? this.container.config.animeLanguageProfile.audio)
          : undefined,
      showSubtitles: Boolean(stream.subtitle),
      autoNext: this.container.config.autoNext,
      subtitles: phoneSubtitles(stream).map(({ label, language }, index): PhoneSubtitle => ({
        src: `/s/${session.id}/${index}`,
        label,
        language,
      })),
    };
  }

  /** Another site's player instead of a stream. What it reports is kept like any other play. */
  elsewhere(request: PhoneRequest): PhoneElsewhere | null {
    const { device, known, title, episode, start, providerId } = request;
    const { config } = this.container;
    const audio = playbackAudioPreference({ mode: modeOf(known.lane), title, config });
    const address = elsewhere(title, known, episode, {
      start,
      audio: request.audio ?? (audio === "dub" || audio === "en" ? "dub" : "original"),
    });
    if (!address) return null;
    // A search that is still going must not take its place.
    this.newest.set(device, request);
    this.stop(device);
    const id = crypto.randomUUID();
    this.devices.set(device, {
      ...this.newSession(request, providerId),
      id,
      streamUrl: address,
      gateway: NO_GATEWAY,
      token: "",
      subtitleUrls: [],
      blocked: [],
      askedSources: [],
      failedSources: [],
    });
    const detail =
      title.type === "series" ? seasonEpisodeCode(episode.season, episode.episode) : undefined;
    return { session: id, address, title: title.name, detail, start, autoNext: config.autoNext };
  }

  /** Where people usually skip ahead, for what a device is playing. */
  async skips(device: string, id: string, signal: AbortSignal): Promise<readonly PhoneSkip[]> {
    const session = this.devices.get(device);
    if (session?.id !== id) return [];
    const { title, episode, known, providerId } = session;
    const mode =
      known.lane === "anime" ? "anime" : title.type === "movie" ? "movie" : ("series" as const);
    const timing = await (this.options.timing ?? communityTiming).resolve(
      title,
      episode,
      mode,
      signal,
      { providerId },
    );
    if (!timing) return [];
    const { skipIntro, skipRecap, skipCredits } = this.container.config;
    const alone = { intro: skipIntro, recap: skipRecap, credits: skipCredits, preview: false };
    return (["recap", "intro", "credits", "preview"] as const).flatMap((kind) =>
      timing[kind].flatMap(({ startMs, endMs }): readonly PhoneSkip[] => {
        const from = (startMs ?? 0) / 1_000;
        return endMs && endMs / 1_000 > from
          ? [{ kind, from, to: endMs / 1_000, alone: alone[kind] }]
          : [];
      }),
    );
  }

  /** Every source that may have a title. */
  private sourcesOf(request: PhoneRequest): readonly string[] {
    const { title, known } = request;
    const registry = this.container.providerRegistry;
    const own = registry
      .getCompatible(title, modeOf(known.lane))
      .map(({ metadata }) => metadata.id)
      .filter((id) => !isStremioAddonProviderId(id));
    if (!linkedSeason(request, this.container.catalogIdentityService)) return own;
    const backups = registry
      .getCompatible(title, "series")
      .filter(
        ({ metadata }) =>
          metadata.catalogIdentity === "tmdb" && isAnimeBackup(request, metadata.id),
      )
      .map(({ metadata }) => metadata.id);
    return withBackups(own, backups);
  }

  sources() {
    return readSources(this.container);
  }

  changeSources(body: import("@kunai/types").JsonObject) {
    return changeSources(this.container, body);
  }

  resetSources(body: import("@kunai/types").JsonObject) {
    return resetSourceHealth(this.container, body);
  }

  /** Asks a source and then the next, the way Kunai does for mpv. */
  private async oneByOne(
    request: PhoneRequest,
    { blocked, asked, failed }: Trail,
  ): Promise<Found | null> {
    const compatible = this.sourcesOf(request);
    const sources = browserSources(compatible, request, asked, failed);
    if (!request.source && !asked.size && this.container.config.recoveryMode !== "manual")
      sources.push(...compatible.filter((id) => isAnimeBackup(request, id)));
    const unplayable = new Set<string>();
    for (let tried = 0; tried < MAX_STREAMS; tried += 1) {
      request.signal.throwIfAborted();
      // Multiple files from one source may consume more than one turn.
      const last = tried === MAX_STREAMS - 1;
      const source =
        last && !request.source && sources.includes(request.providerId)
          ? request.providerId
          : sources[0];
      if (!source) return null;
      this.tell(request.device, source, "asking");
      const found = await this.resolve({ ...request, providerId: source }, [...blocked], {
        alone: isAnimeBackup(request, source) || (last && source === request.providerId),
        failed,
      });
      // Asked for one source, the finder may fall back to another.
      const askedBefore = !last && sources.length > 1 && asked.has(found.providerId);
      asked.add(source).add(found.providerId);
      if (!found.stream || askedBefore || blocked.includes(found.stream.url)) {
        const why = found.stream ? "nothing" : found.miss;
        this.tell(request.device, source, unplayable.has(source) ? "unplayable" : why);
        sources.shift();
        continue;
      }
      const stream = await this.withSubtitles(found.stream, request);
      const opened = await this.open(stream, request.signal);
      if (opened) return { stream, providerId: found.providerId, opened };
      blocked.push(stream.url);
      unplayable.add(source);
      failed.add(found.providerId);
      this.tell(request.device, source, "unplayable");
    }
    return null;
  }

  private raceOrder(request: PhoneRequest, first: readonly string[]): readonly string[] {
    const { providerId, source } = request;
    const compatible = new Set(this.sourcesOf(request));
    const ids = [...new Set(source ? [source] : [...first, providerId, ...compatible])];
    const ranked = bestFirst(
      ids.filter((id) => compatible.has(id)),
      first,
      this.container.providerHealth,
    );
    const backups = ranked.filter((id) => isAnimeBackup(request, id));
    if (!backups.length) return ranked;
    // A film source's success on films says little about its Japanese audio.
    // Keep the dedicated providers first and start with the TV sources that
    // actually advertised the requested language in the mapped episode checks.
    const audio = request.audio ?? this.container.config.animeLanguageProfile.audio;
    if (audio !== "dub" && audio !== "en")
      backups.sort((a, b) => Number(a === "vidrock") - Number(b === "vidrock"));
    return withBackups(
      ranked.filter((id) => !isAnimeBackup(request, id)),
      backups,
    );
  }

  /**
   * Finds a stream before Play is tapped, so the tap has less to wait for. One source at a
   * time, and two at the most: most titles that are opened are only looked at.
   */
  async ready(request: PhoneRequest): Promise<void> {
    const { direct } = this.options;
    const sources = direct
      ? this.raceOrder(request, direct.first).slice(0, READY_SOURCES)
      : [request.providerId];
    for (const providerId of sources) {
      if (request.signal.aborted) return;
      const { stream } = await this.resolve({ ...request, providerId }, [], {
        alone: direct !== undefined,
        early: true,
      });
      if (stream) return;
    }
  }

  /** Asks several sources at once, for the first stream the phone's own player opens. */
  private race(
    request: PhoneRequest,
    { blocked, asked, failed }: Trail,
    { first, get }: NonNullable<PhonePlaybackOptions["direct"]>,
  ): Promise<Found | null> {
    const { device } = request;
    const { providerHealth } = this.container;
    const order = this.raceOrder(request, first);
    // What was asked before may still have another version, after the ones that were not.
    const places = [
      ...order.filter((id) => !asked.has(id)),
      ...order.filter((id) => asked.has(id)),
    ];
    if (!request.source) orderAfterFailedStart(places, failed);
    const look = async (id: string, signal: AbortSignal): Promise<Look<Found> | null> => {
      this.tell(device, id, "asking");
      const timedOut = () => {
        if (
          signal.reason?.name === "TimeoutError" &&
          !request.signal.aborted &&
          this.newest.get(device) === request
        ) {
          asked.add(id);
          failed.add(id);
          this.tell(device, id, "timeout");
        }
      };
      signal.addEventListener("abort", timedOut, { once: true });
      let had: PhoneAsked["state"] = "nothing";
      try {
        const answer = await this.resolve({ ...request, providerId: id, signal }, blocked, {
          alone: true,
          failed,
        });
        if (signal.aborted) return null;
        asked.add(id);
        const { stream: bare } = answer;
        if (!bare) had = answer.miss;
        if (!bare || blocked.includes(bare.url)) return null;
        const limit = AbortSignal.any([
          signal,
          AbortSignal.timeout(this.options.openingLimitMs ?? OPENING_LIMIT_MS),
        ]);
        const opens = (at: Place, probes: AbortSignal) =>
          opensAlone(at, AbortSignal.any([limit, probes]), get).catch(() => null);
        const [subtitled, { place, alone }] = await Promise.all([
          this.withSubtitles(bare, { ...request, signal }),
          quickestPlace(bare, blocked, opens),
        ]);
        if (signal.aborted) return null;
        const stream = place === bare ? subtitled : { ...subtitled, ...place };
        const opened = alone ? this.register(stream, alone.kind) : await this.open(stream, signal);
        if (!opened) {
          if (signal.aborted) return null;
          had = "unplayable";
          // Finding a stream already counted for this source, and nobody can watch this one.
          if (providerHealth) {
            const at = new Date().toISOString();
            recordPlaybackStreamOutcome(providerHealth, { providerId: id, survived: false, at });
          }
          blocked.push(stream.url);
          failed.add(answer.providerId);
          return null;
        }
        const direct = alone ? stream.url : undefined;
        return {
          found: { stream, providerId: answer.providerId, opened, direct },
          best: alone?.quick === true,
          poor: alone?.quick === false,
        };
      } finally {
        signal.removeEventListener("abort", timedOut);
        if (!signal.aborted && this.newest.get(device) === request) this.tell(device, id, had);
      }
    };
    return firstToPlay(
      places,
      async (id, signal) => {
        const answer = await look(id, signal);
        if (answer && !signal.aborted && this.newest.get(device) === request)
          this.tell(device, id, "found");
        return answer;
      },
      ({ opened }) => opened.gateway.stop(),
      request.signal,
      this.options.race ?? RACE,
    );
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

  /** A cancelled start can arrive after the device has selected another session. */
  release(device: string, id: string): void {
    if (this.devices.get(device)?.id === id) this.stop(device);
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

  private async resolve(
    request: PhoneRequest,
    blocked: readonly string[],
    { alone = false, early = false, failed = new Set<string>() } = {},
  ) {
    const { title, episode, known, providerId, source, audio, signal } = request;
    const { config } = this.container;
    const mode = modeOf(known.lane);
    const profile = { mode, title, config } as const;
    const audioPreference = audio ?? playbackAudioPreference(profile);
    const answer = await this.container.playbackResolveWork.resolve(
      {
        title,
        episode,
        mode,
        providerId,
        audioPreference,
        subtitlePreference: playbackSubtitlePreference(profile),
        qualityPreference: playbackQualityPreference(profile),
        startupPriority: config.startupPriority,
        favoriteSourceNames: config.favoriteSources,
        // In a race the others are already being asked, and a picked source stands alone.
        recoveryMode: alone || source ? "manual" : config.recoveryMode,
        preferFreshStream: blocked.length > 0,
        blockedStreamUrls: blocked,
        failedStartupProviders: source ? undefined : [...failed],
        excludeStremioAddons: true,
        signal,
      },
      early
        ? { intentKind: "prefetch", budgetLane: "background" }
        : { intentKind: "playback", budgetLane: "user-blocking" },
    );
    // Never silently substitute a different soundtrack for an anime request.
    if (
      answer.stream &&
      isAnimeBackup(request, providerId) &&
      !matchesAudio(answer.stream, audioPreference) &&
      (!source || audio)
    )
      return { ...answer, stream: null, miss: "audio" as const };
    return { ...answer, miss: whyNothing(answer.attempts) };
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
      season: series
        ? (linkedSeason(request, this.container.catalogIdentityService) ?? episode.season)
        : undefined,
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

  private register(stream: StreamInfo, kind: BrowserMedia): Opened | null {
    const { gateway, mediaUrl, subtitleUrls } = this.mount(stream);
    const token = mediaUrl.split("/")[2];
    if (token) return { gateway, mediaUrl, subtitleUrls, kind, token };
    gateway.stop();
    return null;
  }

  private mount(stream: StreamInfo) {
    const gateway = this.options.openGateway?.() ?? createStreamGateway({ mounted: true });
    const session = gateway.registerSession({
      url: stream.url,
      headers: stream.headers,
      subtitles: phoneSubtitles(stream).map(({ url }) => url),
    });
    return { gateway, ...session };
  }

  /** Opens a stream for a browser, or closes it again when a browser could not play it. */
  private async open(stream: StreamInfo, signal: AbortSignal): Promise<Opened | null> {
    // A generated document is always DASH, which no phone browser opens by itself.
    if (stream.deferredLocator?.trim()) return null;
    const { gateway, mediaUrl, subtitleUrls } = this.mount(stream);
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

  private newSession({ known, title, episode, start }: PhoneRequest, providerId: string) {
    const ledger = this.newLedger();
    const quiet = { tracking: false, position: start, duration: 0, paused: false, heard: 0 };
    // Bound unattended URLs even when a device disconnects before acknowledging Play.
    return { known, title, episode, providerId, ledger, leftAt: Date.now(), ...quiet };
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
