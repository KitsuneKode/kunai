import {
  playbackAudioPreference,
  playbackQualityPreference,
  playbackSubtitlePreference,
  type PlaybackProfileContextInput,
} from "@/app/playback/playback-profile-context";
import type { Container } from "@/container";
import { seasonEpisodeCode } from "@/domain/media/spoken-episode";
import type { EpisodeInfo, StreamInfo, TitleInfo } from "@/domain/types";
import type { StreamGateway } from "@/infra/player/stream-gateway";
import { AniSkipTimingSource } from "@/infra/timing/AniSkipTimingSource";
import { IntroDbTimingSource } from "@/infra/timing/IntroDbTimingSource";
import { PlaybackTimingAggregator } from "@/infra/timing/PlaybackTimingAggregator";
import type {
  PlaybackResolveInput,
  PlaybackResolveOutput,
} from "@/services/playback/PlaybackResolveService";
import type { PlaybackResolveWorkRequest } from "@/services/playback/PlaybackResolveWorkService";
import { orderAfterFailedStart } from "@/services/playback/provider-ordering";
import { recordPlaybackStreamOutcome } from "@/services/playback/record-source-outcome";
import { resolveWyzieApiKey, type resolveSubtitlesByTmdbId } from "@/subtitle";
import { isStremioAddonProviderId, normalizeIsoLanguageCode } from "@kunai/providers";
import type { HistoryProgress } from "@kunai/storage";

import { firstToPlay, type Look, type Pace } from "./first-to-play";
import { elsewhere, NO_GATEWAY } from "./phone-elsewhere";
import { modeOf, type KnownTitle } from "./phone-library";
import { opensAlone } from "./phone-opens";
import {
  applySessionProgress,
  attachLateSubtitles,
  lateTrackText,
  createSessionState,
  finishSessionTracking,
  openBrowserStream,
  OPENING_LIMIT_MS,
  readSubtitleVtt,
  registerStream,
  type OpenedStream,
  type PlaybackSession,
} from "./phone-playback-media";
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
import { phoneSubtitles } from "./phone-subtitles";
import type {
  PhoneAsked,
  PhoneAudio,
  PhoneElsewhere,
  PhonePlay,
  PhoneProgress,
  PhoneSkip,
  PhoneSubtitle,
  PhoneSubtitleSearch,
} from "./phone-types";

/** Streams looked at for one Play before saying none of them suits a browser. */
const MAX_STREAMS = 5;
/** How long a page that ended or closed can still play the same address. */
const COME_BACK_MS = 30 * 60_000;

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
  readonly onTiming?: (findMs: number, checkMs: number, prepared: boolean) => void;
  /** Told after the history has it, so a watch on the phone reaches AniList and Trakt too. */
  readonly onSaved?: (titleId: string, saved: HistoryProgress) => void;
};

/** Sources asked at once, and how far apart they start, when the phone opens streams itself. */
const RACE = { immediate: 2, nextAfterMs: 650, patienceMs: 1_200, atOnce: 3 } as const;
const READY_MS = 15_000;

type Found = {
  readonly stream: StreamInfo;
  readonly providerId: string;
  readonly opened: OpenedStream;
  readonly timing?: readonly [findMs: number, checkMs: number, prepared: boolean];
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

/**
 * Plays for the phones, one stream each.
 *
 * Kunai finds and checks a stream as it does for mpv, then reads its first
 * bytes through the same gateway the phone will use, because a browser plays
 * fewer formats than mpv. What the phone reports goes into the same history,
 * by the same rules for "started" and "finished".
 */
export class PhonePlayback {
  private readonly devices = new Map<string, PlaybackSession>();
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
    if (found.timing) this.options.onTiming?.(...found.timing);
    this.stop(device);
    const session: PlaybackSession = {
      ...createSessionState(this.container, { ...request, providerId: found.providerId }),
      id: crypto.randomUUID(),
      streamUrl: stream.url,
      gateway: opened.gateway,
      token: opened.token,
      stream,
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
      ...createSessionState(this.container, { ...request, providerId }),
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
      const stream = found.stream;
      const opened = await openBrowserStream(stream, request.signal, this.options);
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

  // The single phone page can reuse both an in-flight check and its result.
  // Never hold a gateway, open a session or write history for a title preview.
  private prepared?:
    | {
        key: string;
        expires: number;
        signal: AbortSignal;
        work: ReturnType<PhonePlayback["prepare"]>;
      }
    | undefined;

  private preparationKey(request: PhoneRequest, id: string) {
    const { device, known, title, episode, audio } = request;
    const profile = { mode: modeOf(known.lane), title, config: this.container.config } as const;
    return JSON.stringify([
      device,
      id,
      known.lane,
      title.id,
      title.type,
      episode.season,
      episode.episode,
      audio ?? playbackAudioPreference(profile),
      playbackSubtitlePreference(profile),
      playbackQualityPreference(profile),
      profile.config.startupPriority,
      profile.config.favoriteSources,
    ]);
  }

  private async prepare(request: PhoneRequest) {
    const answer = await this.resolve(request, [], { alone: true, early: true });
    const { stream } = answer;
    if (!stream || request.signal.aborted || stream.deferredLocator?.trim()) return null;
    const alone = await opensAlone(stream, request.signal, this.options.direct?.get).catch(
      () => null,
    );
    return { answer, alone };
  }

  async ready(request: PhoneRequest): Promise<void> {
    if (request.signal.aborted) return;
    const { direct } = this.options;
    if (!direct) {
      await this.resolve(request, [], { alone: true, early: true });
      return;
    }
    const [providerId] = this.raceOrder(request, direct.first);
    if (!providerId) return;
    const key = this.preparationKey(request, providerId);
    // The title delay can finish after a quick tap has already started Play.
    const active = this.newest.get(request.device);
    if (active && !active.signal.aborted && this.preparationKey(active, providerId) === key) return;
    const previous = this.prepared;
    if (previous?.key === key && !previous.signal.aborted && previous.expires > Date.now()) return;
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(READY_MS)]);
    const work = this.prepare({ ...request, providerId, signal }).catch(() => null);
    const item = { key, signal, work, expires: Date.now() + READY_MS };
    this.prepared = item;
    if (!(await work) && this.prepared === item) this.prepared = undefined;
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
    const prepared = this.prepared;
    this.prepared = undefined;
    const warm =
      prepared &&
      !request.failed &&
      !request.avoid &&
      !prepared.signal.aborted &&
      prepared.expires > Date.now() &&
      order[0] &&
      prepared.key === this.preparationKey(request, order[0])
        ? prepared
        : null;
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
        const start = performance.now();
        const ready = id === order[0] && warm ? await warm.work : null;
        if (signal.aborted) return null;
        const answer =
          ready?.answer ??
          (await this.resolve({ ...request, providerId: id, signal }, blocked, {
            alone: true,
            failed,
          }));
        if (signal.aborted) return null;
        asked.add(id);
        const { stream: bare } = answer;
        if (!bare) had = answer.miss;
        if (!bare || blocked.includes(bare.url)) return null;
        const foundAt = performance.now();
        const limit = AbortSignal.any([
          signal,
          AbortSignal.timeout(this.options.openingLimitMs ?? OPENING_LIMIT_MS),
        ]);
        const opens = (at: Place, probes: AbortSignal) =>
          ready && at === bare
            ? Promise.resolve(ready.alone)
            : opensAlone(at, AbortSignal.any([limit, probes]), get).catch(() => null);
        const { place, alone } = await quickestPlace(bare, blocked, opens);
        if (signal.aborted) return null;
        const stream = place === bare ? bare : { ...bare, ...place };
        const opened = alone
          ? registerStream(stream, alone.kind, this.options.openGateway)
          : await openBrowserStream(stream, signal, this.options);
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
          found: {
            stream,
            providerId: answer.providerId,
            opened,
            direct,
            timing: [foundAt - start, performance.now() - foundAt, !!ready],
          },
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
      this.options.race ?? (warm ? { ...RACE, immediate: 1 } : RACE),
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

  private readonly offeredSearch = new Set<string>();

  async subtitles(
    device: string,
    id: string,
    signal: AbortSignal,
    more = false,
    requested?: string,
  ): Promise<PhoneSubtitleSearch> {
    const session = this.devices.get(device);
    const empty = { subtitles: [] };
    if (session?.id !== id || !session.stream || signal.aborted) return empty;
    if (session.leftAt !== undefined && Date.now() - session.leftAt > COME_BACK_MS) return empty;
    const { known, title, episode, providerId, stream } = session;
    const { config } = this.container;
    const raw = config.getRaw();
    if (!more && raw.subtitleAddon !== true && !resolveWyzieApiKey(raw.wyzieApiKey)) return empty;
    const language = normalizeIsoLanguageCode(
      (more ? requested : undefined) ??
        playbackSubtitlePreference({ mode: modeOf(known.lane), title, config }),
    );
    if (!language) return more ? { subtitles: [], needsLanguage: true } : empty;
    const cached = session.late?.find((item) => item.track.language === language);
    if (cached) return { subtitles: [cached.track] };
    if ((session.late?.length ?? 0) >= 8) return empty;
    const limit = AbortSignal.any([signal, AbortSignal.timeout(9000)]);
    const { stream: found, message } = await attachLateSubtitles(
      this.container,
      stream,
      { device, known, title, episode, providerId, start: 0, signal: limit },
      this.options.searchSubtitles,
      more,
      language,
    );
    if (limit.aborted || this.devices.get(device) !== session) return empty;
    if (found === stream)
      return more
        ? { subtitles: [], message: message ?? "Subtitle search is unavailable." }
        : empty;
    const track = phoneSubtitles(found)[0];
    if (
      !track ||
      track.url !== found.subtitle ||
      phoneSubtitles(stream).some((item) => item.url === track.url)
    )
      return empty;
    const text = await lateTrackText(found, limit, this.options.openGateway).catch(() => null);
    if (!text || limit.aborted || this.devices.get(device) !== session) return empty;
    const files = (session.late ??= []);
    const existing = files.find((item) => item.track.language === language);
    if (existing) return { subtitles: [existing.track] };
    if (files.length >= 8) return empty;
    const saved = { label: track.label, language, src: `/s/${id}/${99 - files.length}` };
    files.push({ track: saved, text });
    if (more && config.getRaw().subtitleAddon !== true && !this.offeredSearch.has(device)) {
      this.offeredSearch.add(device);
      return { subtitles: [saved], offerAutomatic: true };
    }
    return { subtitles: [saved] };
  }

  /** `/s/…`: a subtitle, turned into the one format a browser reads. */
  async subtitle(device: string, id: string, index: number): Promise<Response> {
    const session = this.devices.get(device);
    const late = session?.id === id ? session.late?.[99 - index] : undefined;
    if (late)
      return new Response(late.text, {
        headers: { "content-type": "text/vtt; charset=utf-8", "cache-control": "no-store" },
      });
    const path = session?.id === id ? session.subtitleUrls[index] : undefined;
    if (!session || !path) return new Response("not found", { status: 404 });
    return readSubtitleVtt(session, path);
  }

  /** What the page says happened. True when the episode or film was finished by it. */
  progress(device: string, report: PhoneProgress): boolean {
    const session = this.devices.get(device);
    if (!session) return false;
    const newer = report.session === session.id && report.order > session.heard;
    const finished = applySessionProgress(this.container, session, report, this.options.onSaved);
    // Scriptable can disappear without a final pause or stop notification.
    if (
      this.options.direct &&
      newer &&
      session.tracking &&
      (report.state === "playing" || report.state === "seeked")
    )
      session.ledger.checkpoint();
    return finished;
  }

  /** A cancelled start can arrive after the device has selected another session. */
  release(device: string, id: string): void {
    if (this.devices.get(device)?.id === id) this.stop(device);
  }

  /** Resolves and probes a stream (through verifyCandidateStream) for offline saving. */
  async resolveForDownload(
    known: KnownTitle,
    title: TitleInfo,
    episode: EpisodeInfo,
    signal: AbortSignal,
  ): Promise<{ readonly stream: StreamInfo; readonly providerId: string } | null> {
    const providerId =
      known.lane === "anime"
        ? this.container.config.getRaw().animeProvider
        : this.container.config.getRaw().provider;
    const request: PhoneRequest = {
      device: "download",
      known,
      title,
      episode,
      providerId,
      start: 0,
      signal,
    };
    const sources = this.sourcesOf(request);
    const ordered = [
      ...(sources.includes(providerId) ? [providerId] : []),
      ...sources.filter((id) => id !== providerId),
    ];
    for (const source of ordered.slice(0, MAX_STREAMS)) {
      signal.throwIfAborted();
      const found = await this.resolve({ ...request, providerId: source }, [], {
        alone: true,
      });
      if (found.stream) {
        const { stream } = await attachLateSubtitles(
          this.container,
          found.stream,
          request,
          this.options.searchSubtitles,
        );
        return { stream, providerId: found.providerId };
      }
    }
    return null;
  }

  /** Ends what a device was playing, keeping its place. */
  stop(device: string): void {
    const session = this.devices.get(device);
    if (!session) return;
    this.devices.delete(device);
    finishSessionTracking(this.container, session, false, this.options.onSaved);
    session.gateway.stop();
  }

  close(): void {
    this.prepared = undefined;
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
}
