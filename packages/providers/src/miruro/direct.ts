import {
  combineAbortSignals,
  createProviderCycleFailureError,
  createProviderCachePolicy,
  createResolveTrace,
  createTraceStep,
  runProviderCycle,
  type CoreProviderModule,
  providerCycleCandidateTimeoutMs,
} from "@kunai/core";
import type {
  CachePolicy,
  ProviderCycleCandidate,
  ProviderEpisodeOption,
  ProviderFailure,
  ProviderResolveInput,
  ProviderResolveResult,
  ProviderRuntimeContext,
  ProviderSearchResult,
  ProviderSourceCandidate,
  ProviderTraceEvent,
  ResolveErrorCode,
  ProviderVariantCandidate,
  StreamCandidate,
  SubtitleCandidate,
  TitleIdentity,
} from "@kunai/types";
import { ProviderHttpError, providerHttpErrorForStatus } from "@kunai/types";

import { miruroInventorySourceId } from "../catalogs/miruro";
import { resolveAnimeAudioIntent } from "../shared/anime-audio-intent";
import {
  type AnimeEpisodeMetadata,
  fetchAnimeEpisodeMetadataByNumber,
  formatAnimeEpisodeLabel,
  mergeMiruroPipeEpisodeMetadata,
  shouldSkipExternalEpisodeMetadataEnrichment,
} from "../shared/anime-metadata";
import {
  animeQualityFields,
  formatAnimeSourceArchetype,
  formatAnimeSourceDetail,
  miruroSubtitleDeliveryToMode,
} from "../shared/anime-source-presentation";
import {
  expandHlsMasterInventory,
  isHlsDeadHostStatus,
  looksLikeHlsMasterUrl,
} from "../shared/hls-ladder";
import { isJsonNumber, isJsonString, type JsonObject } from "../shared/json-value";
import { TTLCache } from "../shared/provider-cache";
import { appendCycleEventsToResult, cycleExhaustionFailure } from "../shared/provider-cycle";
import { selectProviderEpisodeNumber } from "../shared/provider-episode-number";
import { resolveGateBudgetMs, verifyCandidateStream } from "../shared/resolve-gate";
import { createExhaustedResult, emitTraceEvent } from "../shared/resolve-helpers";
import { finalizeCycleSourceInventory } from "../shared/source-inventory";
import { selectReadyStream } from "../shared/startup-selection";
import {
  isStreamReachabilityVerified,
  type StreamReachabilityProbeResult,
} from "../shared/stream-reachability";
import { inferSubtitleFormat } from "../shared/subtitle-helpers";
import { CHROME_124_USER_AGENT } from "../shared/user-agent";
import { miruroManifest, MIRURO_PROVIDER_ID, MIRURO_SERVER_TRY_ORDER } from "./manifest";
import {
  MIRURO_KNOWN_PIPE_BASE_URLS,
  miruroPipeBaseUrls,
  recordMiruroMirrorSuccess,
} from "./mirrors";
import {
  bytesToBase64url,
  decodeMiruroPipePayload,
  MiruroPipeDecodeError,
  type MiruroPipeDecodeFailureCode,
  type MiruroPipeExpectedKind,
  type MiruroSearchMedia,
} from "./pipe-codec";
import {
  buildMiruroPipeHeaders,
  describeMiruroPipeFailure,
  fetchMiruroPipeBody,
  interpretMiruroCurlResult,
  isMiruroObfuscatedPipeBody,
  MIRURO_REFERER,
  setMiruroPipeRetrySleepForTest,
} from "./pipe-transport";
import {
  createMiruroServerProfile,
  createMiruroSubtitles,
  createMiruroTimingMetadata,
  displayMiruroSourceLabel,
  firstMiruroThumbnailUrl,
  hostOf,
  miruroInventoryHost,
  resolveMiruroPlaybackHost,
  resolveMiruroSubtitlePresentation,
} from "./presentation";
import { isMiruroPlaceholderStream, rankMiruroStreams } from "./stream-ranking";
import {
  buildMiruroV1Candidates,
  miruroV1AvailableAudioModes,
  normalizeMiruroV1SubtitleLanguage,
  parseMiruroV1EpisodesResponse,
  parseMiruroV1SearchResponse,
  requestMiruroV1Json,
  type MiruroV1Candidate,
  type MiruroV1EpisodeRow,
  type MiruroV1PlayPayload,
  type MiruroV1SearchRow,
} from "./v1-api";

export {
  decodeMiruroPipePayload,
  describeMiruroPipeFailure,
  fetchMiruroPipeBody,
  interpretMiruroCurlResult,
  MIRURO_PROVIDER_ID,
  MIRURO_REFERER,
  MIRURO_SERVER_TRY_ORDER,
  MiruroPipeDecodeError,
  setMiruroPipeRetrySleepForTest,
  type MiruroPipeDecodeFailureCode,
  type MiruroPipeExpectedKind,
  type MiruroSearchMedia,
};
/**
 * The statically known pipe hosts. `mirrors.ts` owns the live order and can add
 * mirrors Miruro's status page lists; this stays as the cold-start fallback.
 *
 * `www.` only: that is what Chrome hits for `/api/secure/pipe`, and the bare
 * origins are 301 redirects to it. `miruro.com` is excluded because it serves a
 * landing page with no pipe at all.
 */
export const MIRURO_PIPE_BASE_URLS = MIRURO_KNOWN_PIPE_BASE_URLS;

/**
 * Consecutive Cloudflare HTML 403s before abandoning the remaining mirrors.
 *
 * Two different mirror domains refusing in a row is already evidence the block
 * follows the client rather than the host, and every further mirror would cost a
 * full request to learn the same thing. Deliberately not raised alongside the
 * mirror list: more mirrors makes fail-fast worth more, not less.
 */
export const MIRURO_WAF_FAIL_FAST_THRESHOLD = 2;

const USER_AGENT = CHROME_124_USER_AGENT;

/**
 * One Cloudflare-gated pipe call. Short on purpose: when a mirror is blocked it
 * fails fast enough that the next mirror is still reachable inside the attempt
 * budget, which is what turned a dub request into a ~24s wait.
 */
const PIPE_KEY = "71951034f8fbcf53d89db52ceb3dc22c";

/**
 * Ceilings for the module-level caches. They were unbounded, so a long anime
 * session accumulated one entry per title/episode probed and never freed them —
 * the same growth class already bounded for the Videasy Wings transports.
 */
export const MIRURO_CACHE_LIMITS = {
  episodeEntries: 128,
  sourceEntries: 256,
} as const;

/** Cache episode lists per AniList ID. TTL 30 minutes (episode data is stable). */
const episodeCache = new TTLCache<string, unknown>(1_800_000, {
  maxEntries: MIRURO_CACHE_LIMITS.episodeEntries,
});
/** Cache source responses per episode+category. TTL 5 minutes. */
const sourceCache = new TTLCache<string, unknown>(300_000, {
  maxEntries: MIRURO_CACHE_LIMITS.sourceEntries,
});
/** Cache AniList ID -> Miruro v1 opaque anime ID. TTL 30 minutes. */
const v1IdCache = new TTLCache<string, string>(1_800_000, {
  maxEntries: MIRURO_CACHE_LIMITS.episodeEntries,
});
/** Cache Miruro v1 episode rows per v1 anime ID. TTL 30 minutes. */
const v1EpisodesCache = new TTLCache<string, readonly MiruroV1EpisodeRow[]>(1_800_000, {
  maxEntries: MIRURO_CACHE_LIMITS.episodeEntries,
});
/** Cache Miruro v1 play payloads per v1 anime ID + episode. TTL 5 minutes. */
const v1PlayCache = new TTLCache<string, { payload: MiruroV1PlayPayload; baseUrl: string }>(
  300_000,
  {
    maxEntries: MIRURO_CACHE_LIMITS.sourceEntries,
  },
);

/**
 * Clear the module caches. The smoke's `KITSUNE_CLEAR_CACHE=1` cleared the CLI
 * cache store but not these, so a "cache cleared" run still answered from them.
 */
export function clearMiruroCachesForTest(): void {
  episodeCache.clear();
  sourceCache.clear();
  v1IdCache.clear();
  v1EpisodesCache.clear();
  v1PlayCache.clear();
}

export type MiruroPipeStream = {
  readonly url?: string;
  readonly type?: "hls" | "embed" | "mp4";
  readonly quality?: string;
  readonly referer?: string;
  readonly resolution?: { readonly width?: number; readonly height?: number };
  readonly codec?: string;
  readonly audio?: string;
  readonly fansub?: string;
  readonly isActive?: boolean;
};

function isNumericQualityLabel(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed.toLowerCase().endsWith("p")) return false;
  const digits = trimmed.slice(0, -1);
  if (digits.length === 0) return false;
  for (const ch of digits) {
    if (ch < "0" || ch > "9") return false;
  }
  return true;
}

export type MiruroSourcesResponse = {
  readonly streams?: readonly MiruroPipeStream[];
  readonly subtitles?: readonly MiruroPipeSubtitle[];
  readonly thumbnails?: readonly MiruroPipeThumbnail[];
  readonly intro?: { readonly start: number; readonly end: number };
  readonly outro?: { readonly start: number; readonly end: number };
  readonly download?: string;
};

export type MiruroPipeSubtitle = {
  readonly url?: string;
  readonly file?: string;
  readonly lang?: string;
  readonly language?: string;
  readonly label?: string;
};

export type MiruroPipeThumbnail = {
  readonly url?: string;
  readonly file?: string;
  readonly type?: string;
};

export type MiruroAudioCategory = "sub" | "dub";
export type MiruroServerKey = string;
export type MiruroSubtitleDelivery = "hardcoded" | "embedded" | "unknown";
export type MiruroServerProfile = {
  readonly id: MiruroServerKey;
  readonly label: string;
  readonly subtitleDelivery: MiruroSubtitleDelivery;
  readonly hardSubLanguage?: string;
};

export type MiruroResolvePayloadOptions = {
  readonly input: ProviderResolveInput;
  readonly sourceData: MiruroSourcesResponse;
  readonly audioCategory: MiruroAudioCategory;
  readonly serverProfile: MiruroServerProfile;
  readonly cachePolicy?: CachePolicy;
  readonly context?: ProviderRuntimeContext;
  readonly startedAt?: string;
  readonly events?: ProviderTraceEvent[];
  readonly failures?: readonly ProviderFailure[];
  /**
   * Bounded probe evidence for the stream this payload selects. Reachability is
   * attested only when a probe actually reported `reachable`; absent, timed-out,
   * and unreachable probes all leave reachability unknown so the CLI's own
   * stream-health gate keeps probing instead of trusting an unproven claim.
   */
  readonly streamReachabilityProbe?: StreamReachabilityProbeResult;
};

type MiruroEpisodeEntry = {
  readonly id: string;
  readonly number: number;
  readonly title?: string;
  readonly airDate?: string;
  readonly description?: string;
  readonly image?: string;
  readonly filler?: boolean;
};

type MiruroProviderEpisodes = {
  readonly sub?: readonly MiruroEpisodeEntry[];
  readonly dub?: readonly MiruroEpisodeEntry[];
};

type MiruroProviderEntry = {
  readonly episodes?: MiruroProviderEpisodes;
};

export type MiruroEpisodesResponse = {
  readonly mappings?: JsonObject;
  readonly providers?: Record<string, MiruroProviderEntry | undefined>;
};

type MiruroCycleCandidateMetadata = {
  readonly audioCategory: MiruroAudioCategory;
  readonly episodeId: string;
  readonly serverId: MiruroServerKey;
  readonly subtitleDelivery: MiruroSubtitleDelivery;
  readonly sourceDetail?: string;
};

export function createMiruroPipeRequestUrls(
  encodedPayload: string,
  baseUrls: readonly string[] = MIRURO_PIPE_BASE_URLS,
): string[] {
  return baseUrls.map((baseUrl) => `${baseUrl}/api/secure/pipe?e=${encodedPayload}`);
}

export async function createMiruroResultFromPayload({
  input,
  sourceData,
  audioCategory,
  serverProfile,
  cachePolicy,
  context,
  startedAt,
  events = [],
  failures = [],
  streamReachabilityProbe,
}: MiruroResolvePayloadOptions): Promise<ProviderResolveResult | null> {
  const policy =
    cachePolicy ??
    createProviderCachePolicy({
      providerId: MIRURO_PROVIDER_ID,
      title: input.title,
      episode: input.episode,
      subtitleLanguage: input.preferredSubtitleLanguage,
      qualityPreference: input.qualityPreference,
      startupPriority: input.startupPriority,
    });
  const sourceId = miruroInventorySourceId(serverProfile.id, audioCategory);
  const { streams: expandedStreams, deadHosts } = await expandMiruroPipeStreams(
    sourceData.streams ?? [],
    context,
    context?.signal,
  );
  if (deadHosts.length > 0) {
    emitTraceEvent(events, context, {
      type: "source:failed",
      providerId: MIRURO_PROVIDER_ID,
      sourceId,
      message: `${displayMiruroSourceLabel(serverProfile, audioCategory)} dropped ${deadHosts.length} dead stream(s): ${deadHosts.join(", ")}`,
    });
  }
  const rawStreams = rankMiruroStreams(
    expandedStreams.filter(
      (s) => (s.type === "hls" || s.type === "mp4") && s.url && !isMiruroPlaceholderStream(s),
    ),
  );
  if (rawStreams.length === 0) return null;
  const subtitlePresentation = resolveMiruroSubtitlePresentation(
    audioCategory,
    sourceData,
    input.preferredSubtitleLanguage,
  );
  const resolvedServerProfile: MiruroServerProfile = {
    ...serverProfile,
    subtitleDelivery: subtitlePresentation.subtitleDelivery,
    hardSubLanguage: subtitlePresentation.hardSubLanguage,
  };
  const displaySourceLabel = displayMiruroSourceLabel(resolvedServerProfile, audioCategory);
  const sourceDetail = formatAnimeSourceDetail({
    audio: audioCategory,
    subtitleMode: miruroSubtitleDeliveryToMode(resolvedServerProfile.subtitleDelivery),
  });
  const subtitleDelivery = subtitlePresentation.subtitleDelivery;
  const playbackHost = resolveMiruroPlaybackHost(rawStreams[0]?.url);
  const flavorArchetype = formatAnimeSourceArchetype({
    audio: audioCategory,
    detail: displaySourceLabel,
  });

  const seekBarVttUrl = firstMiruroThumbnailUrl(sourceData.thumbnails);
  const artwork = seekBarVttUrl ? { seekBarVttUrl } : undefined;
  const timingMetadata = createMiruroTimingMetadata(sourceData);
  const streams: StreamCandidate[] = [];
  const variants: ProviderVariantCandidate[] = [];
  const subtitles = subtitlePresentation.includeExternalSubtitles
    ? createMiruroSubtitles(sourceData.subtitles, sourceId, policy)
    : [];
  const languageEvidence = [
    {
      role: "audio" as const,
      normalizedLanguage: audioCategory === "sub" ? "ja" : "en",
      nativeLabel: audioCategory,
      sourceId,
      confidence: 0.85,
      metadata: { server: resolvedServerProfile.id },
    },
    ...(resolvedServerProfile.hardSubLanguage
      ? [
          {
            role: "hardsub" as const,
            normalizedLanguage: resolvedServerProfile.hardSubLanguage,
            nativeLabel: resolvedServerProfile.label,
            sourceId,
            confidence: 0.8,
            metadata: { server: resolvedServerProfile.id },
          },
        ]
      : []),
  ];
  const sourceEvidence = [
    {
      sourceId,
      serverId: resolvedServerProfile.id,
      nativeLabel: resolvedServerProfile.label,
      host: playbackHost,
      confidence: 0.9,
      metadata: {
        audioCategory,
        subtitleDelivery,
      },
    },
  ];

  for (const raw of rawStreams) {
    if (!raw.url) continue;
    const { qualityLabel, qualityRank } = animeQualityFields(raw.quality, raw.resolution?.height);
    const streamId = `stream:${MIRURO_PROVIDER_ID}:${Bun.hash(raw.url).toString(36)}`;
    const variantId = `variant:${MIRURO_PROVIDER_ID}:${sourceId}:${qualityLabel}`;
    const streamReferer = raw.referer || MIRURO_REFERER;
    const streamOrigin = (() => {
      try {
        return new URL(streamReferer).origin;
      } catch {
        return "https://www.miruro.bz";
      }
    })();
    // SAFETY: `subtitleDelivery` is already a MiruroSubtitleDelivery; the
    // literal union is the wire spelling of the same domain.
    const streamSubtitleDelivery =
      subtitleDelivery === "unknown"
        ? undefined
        : (subtitleDelivery as "hardcoded" | "embedded" | "external");
    const isMp4 = raw.type === "mp4";

    streams.push({
      id: streamId,
      providerId: MIRURO_PROVIDER_ID,
      sourceId,
      variantId,
      url: raw.url,
      protocol: isMp4 ? "mp4" : "hls",
      container: isMp4 ? "mp4" : "m3u8",
      audioLanguages: audioCategory === "sub" ? ["ja"] : ["en"],
      presentation: audioCategory,
      hardSubLanguage: resolvedServerProfile.hardSubLanguage,
      subtitleDelivery: streamSubtitleDelivery,
      subtitleLanguages: subtitlePresentation.subtitleLanguages,
      serverName: resolvedServerProfile.label,
      flavorArchetype,
      flavorLabel: displaySourceLabel,
      qualityLabel,
      qualityRank,
      languageEvidence,
      sourceEvidence,
      artwork,
      headers: {
        Referer: streamReferer,
        Origin: streamOrigin,
        "User-Agent": USER_AGENT,
      },
      confidence: 0.95,
      cachePolicy: policy,
      metadata: timingMetadata
        ? { ...timingMetadata, sourceDetail, server: resolvedServerProfile.id }
        : { sourceDetail, server: resolvedServerProfile.id },
    });

    variants.push({
      id: variantId,
      providerId: MIRURO_PROVIDER_ID,
      sourceId,
      qualityLabel,
      qualityRank,
      protocol: isMp4 ? "mp4" : "hls",
      container: isMp4 ? "mp4" : "m3u8",
      audioLanguages: audioCategory === "sub" ? ["ja"] : ["en"],
      presentation: audioCategory,
      hardSubLanguage: resolvedServerProfile.hardSubLanguage,
      subtitleDelivery: streamSubtitleDelivery,
      subtitleLanguages: subtitlePresentation.subtitleLanguages,
      flavorArchetype,
      flavorLabel: displaySourceLabel,
      streamIds: [streamId],
      subtitleIds: subtitles.map((subtitle) => subtitle.id),
      confidence: 0.95,
      languageEvidence,
      sourceEvidence,
      artwork,
    });
  }

  // Keep Miruro rank order (active → CDN → quality) for selection, then present
  // the inventory sorted by quality. preferProviderReadyOrder keeps CDN hosts
  // ahead of brittle direct rows when the user has not pinned quality.
  const selection = selectReadyStream(streams, {
    startupPriority: input.startupPriority,
    qualityPreference: input.qualityPreference,
    preferredStreamId: input.preferredStreamId,
    preferredSourceId: input.preferredSourceId,
    favoriteSourceNames: input.favoriteSourceNames,
    preferProviderReadyOrder: true,
  });
  const selectedStream = selection.selected;
  streams.sort((a, b) => (b.qualityRank || 0) - (a.qualityRank || 0));
  variants.sort((a, b) => (b.qualityRank || 0) - (a.qualityRank || 0));

  const endedAt = context?.now() ?? new Date().toISOString();
  return {
    status: "resolved",
    providerId: MIRURO_PROVIDER_ID,
    selectedStreamId: selectedStream.id,
    selectionDecision: selection.decision,
    streamReachabilityVerified:
      streamReachabilityProbe && isStreamReachabilityVerified(streamReachabilityProbe)
        ? true
        : undefined,
    sources: [
      {
        id: sourceId,
        providerId: MIRURO_PROVIDER_ID,
        kind: "provider-api",
        label: displaySourceLabel,
        host: miruroInventoryHost(),
        status: "selected",
        confidence: 0.9,
        requiresRuntime: "direct-http",
        cachePolicy: policy,
        sourceEvidence,
        artwork,
        metadata: {
          audioCategory,
          subtitleDelivery,
          server: serverProfile.id,
          nativeLabel: serverProfile.label,
          flavorLabel: displaySourceLabel,
          flavorArchetype,
          sourceDetail,
        },
      },
    ],
    streams,
    variants,
    subtitles,
    artwork,
    cachePolicy: policy,
    trace: createResolveTrace({
      title: input.title,
      episode: input.episode,
      providerId: MIRURO_PROVIDER_ID,
      streamId: selectedStream.id,
      cacheHit: false,
      runtime: "direct-http",
      startedAt,
      endedAt,
      steps: [
        createTraceStep("provider", "Resolved Miruro through pipe API", {
          providerId: MIRURO_PROVIDER_ID,
          attributes: { streams: streams.length },
        }),
      ],
      events,
      failures,
    }),
    failures,
    healthDelta: {
      providerId: MIRURO_PROVIDER_ID,
      outcome: "success",
      at: endedAt,
    },
  };
}

function sortMiruroProviderEntries(
  entries: readonly (readonly [string, MiruroProviderEntry | undefined])[],
): readonly (readonly [string, MiruroProviderEntry | undefined])[] {
  const rank = (key: string): number => {
    // SAFETY: indexOf only checks membership; a non-member returns -1.
    const index = MIRURO_SERVER_TRY_ORDER.indexOf(key as (typeof MIRURO_SERVER_TRY_ORDER)[number]);
    return index >= 0 ? index : MIRURO_SERVER_TRY_ORDER.length;
  };
  return [...entries].sort(([a], [b]) => rank(a) - rank(b));
}

/**
 * Did Miruro resolve a different audio presentation than the one asked for?
 *
 * Miruro walks the fallback audio when the requested one has no working server,
 * so a dub request can resolve a sub. Callers emit `audio:fallback` on a true
 * result so the downgrade stops being silent.
 */
export function isMiruroAudioFallback(
  requested: MiruroAudioCategory,
  resolved: string | undefined,
): boolean {
  // Only sub/dub are audio presentations; anything else is not a downgrade.
  return (resolved === "sub" || resolved === "dub") && resolved !== requested;
}

/**
 * Priority bands for the cycle builder. The audio is the user's choice, so each
 * audio category owns a band no boost inside it can leave; a subtitle-delivery
 * match only reorders servers within the band, and a source the user picked
 * outranks every band.
 */
const MIRURO_AUDIO_BAND = 10_000;
const MIRURO_DELIVERY_MATCH_BOOST = 1_000;
const MIRURO_PICKED_SOURCE_BOOST = 100_000;

export function buildMiruroCycleCandidates({
  providers,
  episodes,
  episodeNum,
  targetAudio,
  fallbackAudio,
  preferredSubtitleDelivery,
  preferredSourceId,
}: {
  readonly providers?: Record<string, MiruroProviderEntry | undefined>;
  readonly episodes?: MiruroProviderEpisodes;
  readonly episodeNum: number;
  readonly targetAudio: MiruroAudioCategory;
  readonly fallbackAudio: MiruroAudioCategory;
  readonly preferredSubtitleDelivery?: MiruroSubtitleDelivery;
  readonly preferredSourceId?: string;
}): ProviderCycleCandidate[] {
  const candidates: ProviderCycleCandidate[] = [];
  const audioOrder: readonly MiruroAudioCategory[] =
    targetAudio === fallbackAudio ? [targetAudio] : [targetAudio, fallbackAudio];
  const providerEntries = providers
    ? sortMiruroProviderEntries(Object.entries(providers))
    : MIRURO_SERVER_TRY_ORDER.map((server) => [server, { episodes }] as const);

  for (const [audioRank, audioCategory] of audioOrder.entries()) {
    let serverRank = 0;
    for (const [providerKey, providerEntry] of providerEntries) {
      const episodeEntry = findMiruroEpisodeEntry(
        providerEntry?.episodes?.[audioCategory],
        episodeNum,
      );
      if (!episodeEntry?.id) continue;
      const serverProfile = createMiruroServerProfile(providerKey, audioCategory);
      const sourceId = miruroInventorySourceId(serverProfile.id, audioCategory);
      const characterLabel = displayMiruroSourceLabel(serverProfile, audioCategory);
      const sourceDetail = formatAnimeSourceDetail({
        audio: audioCategory,
        subtitleMode: miruroSubtitleDeliveryToMode(serverProfile.subtitleDelivery),
      });
      // Delivery ranks servers within the requested audio, never across it. It
      // used to lift every sub server by 5000, and the adapter prefers hard
      // subs for all anime, so a dub request played a sub whenever one worked.
      const deliveryBoost =
        preferredSubtitleDelivery !== undefined &&
        preferredSubtitleDelivery !== "unknown" &&
        serverProfile.subtitleDelivery === preferredSubtitleDelivery
          ? MIRURO_DELIVERY_MATCH_BOOST
          : 0;
      const pickedBoost = sourceId === preferredSourceId ? MIRURO_PICKED_SOURCE_BOOST : 0;
      candidates.push({
        id: `candidate:${sourceId}:${audioCategory}:${episodeEntry.id}`,
        providerId: MIRURO_PROVIDER_ID,
        sourceId,
        serverId: serverProfile.id,
        groupId: audioCategory,
        label: characterLabel,
        nativeLabel: serverProfile.label,
        normalizedAudioLanguage: audioCategory === "sub" ? "ja" : "en",
        normalizedSubtitleLanguage: serverProfile.hardSubLanguage,
        presentation: audioCategory,
        priority: audioRank * MIRURO_AUDIO_BAND + serverRank - deliveryBoost - pickedBoost,
        metadata: {
          audioCategory,
          episodeId: episodeEntry.id,
          serverId: serverProfile.id,
          subtitleDelivery: serverProfile.subtitleDelivery,
          sourceDetail,
        } satisfies MiruroCycleCandidateMetadata & { readonly sourceDetail: string },
      });
      serverRank += 1;
    }
  }

  return candidates;
}

function findMiruroEpisodeEntry(
  episodeList: readonly MiruroEpisodeEntry[] | undefined,
  episodeNum: number,
): MiruroEpisodeEntry | undefined {
  if (!episodeList?.length) return undefined;
  return episodeList.find((entry) => entry.number === episodeNum);
}

/**
 * Normalise Miruro pipe stream rows into final, playable leaves.
 *
 * Miruro servers return two incompatible shapes:
 *  - Labeled leaf playlists (e.g. `kiwi`): each row carries `quality` /
 *    `resolution` (`1080p`, `720p`, `360p`) and a direct `.m3u8` URL. The
 *    quality ladder comes straight from the pipe.
 *  - Unlabeled master playlists (e.g. `bonk`, `pewe`, `bee`): rows have no
 *    `quality`, and the HLS row is a `master.m3u8`.
 *
 * For labeled streams the quality is already final and passes through.
 * For unlabeled masters we attempt a brief fetch to expand into quality
 * variants (most direct-play CDNs respond in <500ms). If the fetch fails
 * ambiguously (403 / timeout / non-master body) the original URL passes
 * through as a single `auto` row — mpv plays a master playlist directly.
 * If the fetch gets a definitive dead answer (5xx / 404 / 410) the stream is
 * dropped instead: mpv would fail identically, and a candidate whose every
 * stream is dead must lose to the next server in the cycle.
 *
 * Expansion fetches are run in parallel and capped at 1.5 s so that
 * gatekept CDNs (owocdn via kwik.cx) do not block the pipeline.
 */
async function expandMiruroPipeStreams(
  streams: readonly MiruroPipeStream[],
  context: ProviderRuntimeContext | undefined,
  signal?: AbortSignal,
): Promise<{ streams: MiruroPipeStream[]; deadHosts: string[] }> {
  const seen = new Set<string>();
  const out: MiruroPipeStream[] = [];
  const deadHosts: string[] = [];

  function push(stream: MiruroPipeStream): void {
    if (!stream.url || seen.has(stream.url)) return;
    seen.add(stream.url);
    out.push({ ...stream, isActive: stream.isActive ?? true });
  }

  const expandable: { stream: MiruroPipeStream; url: string; referer: string }[] = [];

  for (const stream of streams) {
    if (!stream.url || stream.type === "embed") continue;
    if (
      stream.type === "mp4" ||
      (isJsonString(stream.quality) && isNumericQualityLabel(stream.quality))
    ) {
      push(stream);
      continue;
    }
    if (looksLikeHlsMasterUrl(stream.url)) {
      expandable.push({ stream, url: stream.url, referer: stream.referer || MIRURO_REFERER });
      continue;
    }
    push(stream);
  }

  if (expandable.length === 0) return { streams: out, deadHosts };

  const fetchImpl =
    context?.fetch?.fetch.bind(context.fetch) ??
    ((url: string, init?: RequestInit) => fetch(url, init));

  const results = await Promise.allSettled(
    expandable.map(async ({ url, referer }) => {
      const fetchHeaders = {
        "User-Agent": USER_AGENT,
        Referer: referer,
        Origin: (() => {
          try {
            return new URL(referer).origin;
          } catch {
            return "https://www.miruro.bz";
          }
        })(),
      };
      const expandSignal = AbortSignal.timeout(1_500);
      const combinedSignal = signal ? combineAbortSignals([signal, expandSignal]) : expandSignal;
      return expandHlsMasterInventory({
        fetch: fetchImpl,
        resolvesLocally: context?.fetch?.resolvesLocally,
        masterUrl: url,
        headers: fetchHeaders,
        signal: combinedSignal,
      });
    }),
  );

  for (let i = 0; i < expandable.length; i++) {
    const entry = expandable[i];
    if (!entry) continue;
    const { stream } = entry;
    const settled = results[i];
    if (!settled || settled.status !== "fulfilled") {
      push(stream);
      continue;
    }

    const { variants, probe } = settled.value;
    if (probe.kind === "http-error" && isHlsDeadHostStatus(probe.httpStatus)) {
      deadHosts.push(`${hostOf(stream.url)} (HTTP ${probe.httpStatus})`);
      continue;
    }
    const first = variants[0];
    const isAutoFallback =
      variants.length === 1 &&
      first?.qualityLabel === "auto" &&
      first?.url === stream.url &&
      (first?.qualityRank ?? 0) <= 0;

    if (isAutoFallback) {
      push(stream);
      continue;
    }

    for (const variant of variants) {
      if (seen.has(variant.url)) continue;
      seen.add(variant.url);
      out.push({
        ...stream,
        url: variant.url,
        quality: variant.qualityLabel,
        resolution:
          variant.qualityRank > 0
            ? { width: Math.round((variant.qualityRank * 16) / 9), height: variant.qualityRank }
            : stream.resolution,
        isActive: stream.isActive ?? true,
      });
    }
  }

  return { streams: out, deadHosts };
}

const MIRURO_ANILIST_ID_PREFIX = "anilist:";

/** Complete positive decimal only — no trimming, no partial parse, no zero. */
function parsePositiveDecimalId(value: string | undefined): string | null {
  if (!value || !/^[1-9]\d*$/.test(value)) return null;
  return value;
}

/**
 * The single AniList identity reader for both `listEpisodes()` and `resolve()`.
 * Every Miruro pipe query is keyed on a real AniList id, so a bare, padded, or
 * foreign-catalog id must fail closed here rather than reach the API and come
 * back as an unexplained empty catalog.
 */
export function resolveMiruroAnilistId(title: TitleIdentity): string | null {
  const explicit = parsePositiveDecimalId(title.anilistId);
  if (explicit) return explicit;
  if (!title.id.startsWith(MIRURO_ANILIST_ID_PREFIX)) return null;
  return parsePositiveDecimalId(title.id.slice(MIRURO_ANILIST_ID_PREFIX.length));
}

const MIRURO_EPISODES_CACHE_NAMESPACE = "miruro:episodes";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/**
 * A finished catalog does not change, so it earns the long persistence that
 * makes the restart win worthwhile — the ~6s Cloudflare-gated pipe call is paid
 * once every 12h rather than once per session.
 */
const MIRURO_EPISODES_TTL_FINISHED_MS = 12 * HOUR_MS;
/**
 * An airing catalog never persists longer than this, so a just-aired episode is
 * at most this stale even when the next-air estimate is far off.
 */
const MIRURO_EPISODES_TTL_AIRING_FLOOR_MS = 2 * HOUR_MS;
/** Weekly cadence covers almost every simulcast; the next episode is ~7d after the last. */
const MIRURO_EPISODES_WEEKLY_CADENCE_MS = 7 * DAY_MS;
/**
 * If the newest listed episode aired more than this ago the show is treated as
 * finished. A weekly show is at most ~7d between episodes; the extra slack
 * absorbs a late simulcast or an irregular gap before we commit to the long TTL.
 */
const MIRURO_EPISODES_AIRING_WINDOW_MS = 10 * DAY_MS;

/**
 * How long to persist a Miruro episode catalog, from its own episodes' air dates.
 *
 * The catalog is stable for a finished show and volatile for an airing one, so a
 * single flat TTL either wastes the restart win on finished shows or shows a
 * stale catalog for airing ones. Instead:
 *
 * - No parseable air date (edge/empty catalog): treat as finished. Miruro
 *   supplies air dates for airing catalogs, so the missing-date case is not one.
 * - Newest episode aired more than the airing window ago: finished → 12h.
 * - Otherwise airing: the catalog does not change until the next episode airs, so
 *   persist until the approximate next air date (last + ~7d), clamped to
 *   [2h, one week]. An airing catalog can therefore out-persist a finished one,
 *   because its next change point is predictable where a finished show's is not.
 *   The 2h floor keeps a show that is overdue for an episode from thrashing.
 *
 * Pure and exported for unit tests; `now` is injected.
 */
export function computeMiruroEpisodesPersistTtlMs(
  entries: readonly MiruroEpisodeEntry[],
  now: number = Date.now(),
): number {
  let latestAirMs = Number.NEGATIVE_INFINITY;
  for (const entry of entries) {
    if (!entry.airDate) continue;
    const parsed = Date.parse(entry.airDate);
    if (Number.isFinite(parsed) && parsed > latestAirMs) latestAirMs = parsed;
  }

  if (latestAirMs === Number.NEGATIVE_INFINITY) return MIRURO_EPISODES_TTL_FINISHED_MS;
  if (latestAirMs < now - MIRURO_EPISODES_AIRING_WINDOW_MS) return MIRURO_EPISODES_TTL_FINISHED_MS;

  const untilNextAir = latestAirMs + MIRURO_EPISODES_WEEKLY_CADENCE_MS - now;
  return Math.min(
    MIRURO_EPISODES_WEEKLY_CADENCE_MS,
    Math.max(MIRURO_EPISODES_TTL_AIRING_FLOOR_MS, untilNextAir),
  );
}

/** Shared episode list fetch for listEpisodes + resolve. */
export async function getMiruroEpisodesResponse(
  context: ProviderRuntimeContext,
  anilistId: string,
  signal?: AbortSignal,
): Promise<MiruroEpisodesResponse | null> {
  const cacheKey = `episodes:${anilistId}`;

  // 1. In-memory: instant within a session.
  // SAFETY: this cache key namespace only ever holds MiruroEpisodesResponse
  // values written by pipeCall below.
  const memoryHit = episodeCache.get(cacheKey) as MiruroEpisodesResponse | null;
  if (memoryHit) return memoryHit;

  // 2. Persistent: survives a restart, so the cold ~6s pipe call is paid once
  //    per catalog per TTL rather than once per session.
  const persistentHit = await context.cache?.read<MiruroEpisodesResponse>(
    MIRURO_EPISODES_CACHE_NAMESPACE,
    anilistId,
  );
  if (persistentHit) {
    episodeCache.set(cacheKey, persistentHit);
    return persistentHit;
  }

  // 3. Network.
  const epData = await pipeCall(context, "episodes", { anilistId: Number(anilistId) }, signal);
  episodeCache.set(cacheKey, epData);
  const catalogEntries = selectMiruroEpisodeCatalogEntries(epData);
  if (catalogEntries.length > 0) {
    // Only persist a catalog that actually has episodes. `providers: {}` is
    // truthy, so guarding on it alone would cache an empty body as "this show
    // has no episodes" and starve every later resolve. The TTL is derived from
    // the catalog's own air dates so a finished show persists long and an airing
    // one expires around its next episode.
    void context.cache?.write(
      MIRURO_EPISODES_CACHE_NAMESPACE,
      anilistId,
      epData,
      computeMiruroEpisodesPersistTtlMs(catalogEntries),
    );
  }
  return epData;
}

function selectMiruroEpisodeCatalogEntries(
  epData: MiruroEpisodesResponse | null,
): readonly MiruroEpisodeEntry[] {
  const providers = epData?.providers;
  if (!providers) return [];

  let best: readonly MiruroEpisodeEntry[] = [];
  for (const providerEntry of Object.values(providers)) {
    for (const category of ["sub", "dub"] as const) {
      const entries = providerEntry?.episodes?.[category] ?? [];
      if (entries.length > best.length) best = entries;
    }
  }

  if (best.length > 0) return best;
  const kiwiSub = providers.kiwi?.episodes?.sub;
  const kiwiDub = providers.kiwi?.episodes?.dub;
  return (kiwiSub?.length ? kiwiSub : kiwiDub) ?? [];
}

function readMiruroMappingMalId(mappings: JsonObject | undefined): string | undefined {
  const malId = mappings?.malId;
  if (isJsonNumber(malId) && malId > 0) return String(malId);
  if (isJsonString(malId) && malId.trim()) return malId.trim();
  return undefined;
}

export async function fetchMiruroEpisodeCatalog(
  context: ProviderRuntimeContext,
  anilistId: string,
  signal?: AbortSignal,
): Promise<readonly ProviderEpisodeOption[] | null> {
  const epData = await getMiruroEpisodesResponse(context, anilistId, signal);
  const entries = selectMiruroEpisodeCatalogEntries(epData);
  if (entries.length === 0) return null;

  const metadata = new Map<number, AnimeEpisodeMetadata>();
  mergeMiruroPipeEpisodeMetadata(metadata, entries);

  const malId = readMiruroMappingMalId(epData?.mappings);
  const skipExternal = shouldSkipExternalEpisodeMetadataEnrichment(metadata, entries.length);

  if (!skipExternal) {
    const sharedMetadata = await fetchAnimeEpisodeMetadataByNumber({ anilistId, malId }, signal);
    for (const [number, meta] of sharedMetadata) {
      const existing = metadata.get(number);
      if (!existing) {
        metadata.set(number, meta);
        continue;
      }
      metadata.set(number, {
        ...existing,
        title:
          meta.title && (!existing.title || meta.title.length > existing.title.length)
            ? meta.title
            : existing.title,
        synopsis: existing.synopsis ?? meta.synopsis,
        airDate: existing.airDate ?? meta.airDate,
        thumbnail: existing.thumbnail ?? meta.thumbnail,
        isFiller: existing.isFiller ?? meta.isFiller,
        isRecap: existing.isRecap ?? meta.isRecap,
        source: "merged",
      });
    }
  }

  return entries.map((entry) => {
    const meta = metadata.get(entry.number);
    const title = meta?.title?.trim() || entry.title?.trim();
    const synopsis = meta?.synopsis?.trim() || entry.description?.trim();
    const thumbnail = meta?.thumbnail?.trim() || entry.image?.trim();
    return {
      index: entry.number,
      label: formatAnimeEpisodeLabel(entry.number, title, { filler: meta?.isFiller }),
      name: title || undefined,
      detail: synopsis || entry.id,
      release:
        entry.airDate || meta?.airDate ? { airDate: entry.airDate ?? meta?.airDate } : undefined,
      artwork: thumbnail ? { thumbnailUrl: thumbnail } : undefined,
    };
  });
}

async function pipeCall(
  context: ProviderRuntimeContext,
  path: "episodes",
  query: Record<string, string | number>,
  signal?: AbortSignal,
): Promise<MiruroEpisodesResponse>;
async function pipeCall(
  context: ProviderRuntimeContext,
  path: "sources",
  query: Record<string, string | number>,
  signal?: AbortSignal,
): Promise<MiruroSourcesResponse>;
async function pipeCall(
  context: ProviderRuntimeContext,
  path: "search",
  query: Record<string, string | number>,
  signal?: AbortSignal,
): Promise<readonly MiruroSearchMedia[]>;
async function pipeCall(
  context: ProviderRuntimeContext,
  path: MiruroPipeExpectedKind,
  query: Record<string, string | number>,
  signal?: AbortSignal,
): Promise<MiruroEpisodesResponse | MiruroSourcesResponse | readonly MiruroSearchMedia[]> {
  const q: Record<string, string> = {};
  for (const [k, v] of Object.entries(query)) q[k] = String(v);

  const payload = { path, method: "GET" as const, query: q, body: null, version: "0.2.0" };
  const encoded = bytesToBase64url(new TextEncoder().encode(JSON.stringify(payload)));
  let lastError: Error | undefined;
  let wafHits = 0;

  const anilistId =
    isJsonNumber(query.anilistId) || isJsonString(query.anilistId) ? String(query.anilistId) : null;

  const baseUrls = miruroPipeBaseUrls({
    fetchImpl: context.fetch?.fetch.bind(context.fetch),
  });
  for (const url of createMiruroPipeRequestUrls(encoded, baseUrls)) {
    const baseUrl = new URL(url).origin;
    // Match browser watch-page referer when we have an AniList id (user capture pattern).
    const referer = anilistId ? `${baseUrl}/watch/${anilistId}` : `${baseUrl}/`;
    const headers = buildMiruroPipeHeaders(baseUrl, referer);
    try {
      const candidate = await fetchMiruroPipeBody(
        url,
        headers,
        signal ?? context.signal,
        context.fetch,
        { wafLikely: wafHits > 0 },
      );
      if (
        candidate.status >= 200 &&
        candidate.status < 300 &&
        isMiruroObfuscatedPipeBody(candidate.text, candidate.xObfuscated)
      ) {
        // Reachability to individual mirrors flaps, so the one that just worked
        // leads the next call rather than paying to rediscover it.
        recordMiruroMirrorSuccess(baseUrl);
        // Decode failures are a key/version/schema problem, not a mirror problem —
        // every remaining mirror would fail identically, so surface it immediately
        // instead of burning the budget and reporting it as a network error.
        return decodeMiruroPipePayload({
          body: candidate.text,
          obfuscationVersion: candidate.xObfuscated,
          expectedKind: path,
          keyHex: PIPE_KEY,
        });
      }
      if (candidate.cloudflareHtml) {
        wafHits += 1;
        lastError = providerHttpErrorForStatus({
          status: candidate.status || 403,
          message: `HTTP ${candidate.status || 403} (cloudflare html)`,
          providerId: MIRURO_PROVIDER_ID,
          stage: "pipe-fetch",
        });
        if (wafHits >= MIRURO_WAF_FAIL_FAST_THRESHOLD) {
          throw new Error(miruroWafBlockMessage(), { cause: lastError });
        }
        continue;
      }
      lastError = providerHttpErrorForStatus({
        status: candidate.status,
        message: describeMiruroPipeFailure(candidate.status, candidate.text),
        providerId: MIRURO_PROVIDER_ID,
        stage: "pipe-fetch",
      });
      // Try next mirror; curl fallback already attempted inside fetchMiruroPipeBody.
    } catch (error) {
      if (error instanceof MiruroPipeDecodeError) throw error;
      lastError = error instanceof Error ? error : new Error("pipe request failed");
      if (error instanceof Error && isMiruroWafBlockError(error)) {
        throw error;
      }
    }
  }

  const message = lastError instanceof Error ? lastError.message : "request failed";
  // A status-bearing failure keeps its verdict through the wrap — otherwise a
  // persistent 429/5xx re-enters the engine as an untyped retryable error and
  // never reaches quarantine (#458).
  if (lastError instanceof ProviderHttpError) {
    throw new ProviderHttpError({
      message: `Miruro pipe network request failed: ${message}`,
      providerId: MIRURO_PROVIDER_ID,
      stage: "pipe-fetch",
      status: lastError.status,
      code: lastError.code,
      retryable: lastError.retryable,
      cause: lastError,
    });
  }
  throw new Error(`Miruro pipe network request failed: ${message}`, { cause: lastError });
}

/**
 * One owner for the WAF-block signal. `runProviderCycle` stops the whole cycle on
 * it, so this prefix and `isMiruroWafBlockError` must not drift apart.
 */
const MIRURO_WAF_BLOCK_PREFIX =
  "Miruro pipe blocked by Cloudflare WAF on multiple mirrors (HTTP 403 HTML).";

export function miruroWafBlockMessage(): string {
  return `${MIRURO_WAF_BLOCK_PREFIX} Choose another anime provider.`;
}

function isMiruroWafBlockError(error: Error): boolean {
  return error.message.includes(MIRURO_WAF_BLOCK_PREFIX);
}

/**
 * Map a pipe exception onto a distinct resolve failure. Decode drift is not a
 * network fault and is not retryable; a WAF block is neither of those.
 */
type MiruroPipeFailure = {
  readonly code: ResolveErrorCode;
  readonly message: string;
  readonly retryable: boolean;
};

function classifyMiruroPipeError<T>(error: T): MiruroPipeFailure {
  if (error instanceof MiruroPipeDecodeError) {
    return {
      code: "parse-failed",
      message: `Miruro pipe payload could not be decoded (${error.code})`,
      retryable: false,
    };
  }
  if (error instanceof ProviderHttpError) {
    return {
      code: error.code,
      message: error.message,
      retryable: error.retryable,
    };
  }
  if (error instanceof Error && isMiruroWafBlockError(error)) {
    return { code: "blocked", message: error.message, retryable: true };
  }
  return {
    code: "network-error",
    message: error instanceof Error ? error.message : "Miruro pipe API failed",
    retryable: true,
  };
}

/**
 * One request, short on purpose: it runs on every accepted candidate, and its
 * only job is to catch a backend host that is down before mpv is handed it.
 */
const MIRURO_BACKEND_PROBE_TIMEOUT_MS = 2_000;

/**
 * HTTP statuses that mean the backend behind a Miruro server cannot serve this
 * stream — gone, down, or refusing everyone — as opposed to refusing this
 * particular client.
 *
 * Deliberately narrow, because a status a CDN returns only to a non-player is a
 * working server this would otherwise skip:
 *
 * - 401/403 — owocdn behind kwik (`kiwi`) answers Bun's fetch with 403 while
 *   mpv plays the same URL.
 * - plain 500 — AnimeGG (`moo`, the most reliable backend) redirects to a
 *   vidcache host that answers `{"error":"Invalid request (bad hand off)"}` with
 *   500 to anything that is not its player, including a bare ranged GET. mpv
 *   plays those URLs.
 *
 * 429 is here, unlike 401/403, because a rate-limited master is refused to
 * everyone: on 2026-09-12 `pewe`'s hls.anidb.app answered 429 to mpv, to curl
 * with the stream's headers, and to curl with none, so the release signoff's
 * anime lane resolved a stream no player could open. Accepting it costs a failed
 * play and a slow recovery on the default anime provider; rejecting it costs one
 * more server attempt.
 */
export function isMiruroBackendDownStatus(status: number): boolean {
  return (
    status === 404 ||
    status === 410 ||
    status === 429 ||
    status === 502 ||
    status === 503 ||
    status === 504
  );
}

/**
 * Whether a response came back from the host that was asked. An empty or
 * unparseable `response.url` (some fetch implementations and every mocked
 * Response) counts as same-host, so a missing field can never turn into a
 * rejection.
 */
function isSameHost(requestedUrl: string, responseUrl: string | undefined): boolean {
  if (!responseUrl) return true;
  try {
    return new URL(requestedUrl).host === new URL(responseUrl).host;
  } catch {
    return true;
  }
}

/**
 * The status that proves a backend down, or `null` when there is no such proof.
 *
 * This only ever rejects; it never attests a stream as verified. A fetch that
 * succeeds says little about whether mpv will — Videasy's resolve gate got 200
 * from URLs mpv could not open (issue #361) — so a pass here is not evidence of
 * playability, only the absence of evidence of death.
 */
/**
 * Stream hosts this probe cannot judge from Bun, so it does not ask them.
 *
 * AnimeGG's `/play` (every `moo` stream) never answers Bun's fetch — it hung
 * past a 6s timeout on 2026-09-12, redirect followed or not, while curl and mpv
 * got a 302 at once. The probe returns null on a timeout, so asking only ever
 * spent the full `MIRURO_BACKEND_PROBE_TIMEOUT_MS` to learn nothing, on every
 * resolve that landed on Moo — the backend that plays now that `pewe` is down.
 * AnimeGG's own dossier already says a probe cannot judge these streams.
 */
const MIRURO_UNPROBEABLE_STREAM_HOSTS: ReadonlySet<string> = new Set([
  "www.animegg.org",
  "animegg.org",
]);

export async function probeMiruroBackendDown(
  url: string,
  headers: Readonly<Record<string, string>> | undefined,
  context: Pick<ProviderRuntimeContext, "fetch">,
  signal?: AbortSignal,
): Promise<number | null> {
  if (!/^https?:\/\//i.test(url)) return null;
  let hostname: string;
  try {
    hostname = new URL(url).hostname;
  } catch {
    // "https://" satisfies the prefix test but has no host — an unparseable
    // stream row is a dud, not probe evidence.
    return null;
  }
  if (MIRURO_UNPROBEABLE_STREAM_HOSTS.has(hostname)) return null;
  const requester = context.fetch?.fetch.bind(context.fetch) ?? fetch;
  const timeout = AbortSignal.timeout(MIRURO_BACKEND_PROBE_TIMEOUT_MS);
  try {
    const response = await requester(url, {
      method: "GET",
      headers: { ...headers, Range: "bytes=0-0" },
      signal: signal ? combineAbortSignals([signal, timeout]) : timeout,
    });
    void response.body?.cancel().catch(() => {});
    // A redirect to another host means the backend answered and handed us on;
    // what the CDN then says about one odd request is not evidence about the
    // backend. AnimeGG hands off to vidcache, which 500s anything but its player.
    if (!isSameHost(url, response.url)) return null;
    return isMiruroBackendDownStatus(response.status) ? response.status : null;
  } catch {
    // A timeout or connection error is as likely to be this client's network as
    // the backend's, and being offline must not read as "every server is dead".
    return null;
  }
}

/**
 * Mirrors `contentTypeFromAniListFormat` in the CLI's domain layer, which this
 * package cannot import. A one-shot OVA/SPECIAL/TV_SHORT/MUSIC is a film; TV and
 * ONA stay series even with one episode aired; unknown stays series.
 */
const ANILIST_ONE_SHOT_FORMATS = new Set(["OVA", "SPECIAL", "TV_SHORT", "MUSIC"]);

function miruroSearchContentType(
  format: string | null | undefined,
  episodes: number | null | undefined,
): "movie" | "series" {
  const normalized = format?.trim().toUpperCase();
  if (normalized === "MOVIE") return "movie";
  if (normalized && ANILIST_ONE_SHOT_FORMATS.has(normalized) && episodes === 1) return "movie";
  return "series";
}

function stripSearchDescription(value: string | null | undefined): string {
  let text = (value ?? "").replace(/<br\s*\/?>/gi, " ");
  // Strip tags to a fixpoint: one pass over `<<script>script>` leaves a
  // re-formed `<script>` behind, so pass until nothing changes.
  let previous: string;
  do {
    previous = text;
    text = text.replace(/<[^>]*>/g, "");
  } while (text !== previous);
  return (
    text
      // `&amp;` decodes last: decoding it first would let `&amp;quot;` or
      // `&amp;#39;` double-unescape into a quote the author deliberately hid.
      .replace(/&quot;/g, '"')
      .replace(/&#0?39;/g, "'")
      .replace(/&amp;/g, "&")
      // After every decode, a lone bracket can only be a truncated tag remnant;
      // real descriptions write them as &lt;/&gt;, which this deliberately
      // never decodes. Nothing after this line can put a bracket back.
      .replace(/[<>]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 240)
  );
}

/**
 * Map one pipe search row onto a provider search result with exactly the
 * identity the AniList search service produces — `id` is the bare AniList id and
 * `externalIds.anilistId` carries it — so a show found here and the same show
 * found through AniList are one title in history, not two.
 *
 * Filters match that service's query (`type:ANIME`, `isAdult:false`,
 * `status_not:NOT_YET_RELEASED`). The server honours `type`, but a missing or
 * ignored filter would leak manga and novels into an anime picker, so it is
 * enforced here as well.
 *
 * `dubLanguages` on these rows is deliberately unused: it is voice-actor
 * language data, not availability — the One Piece manga lists eleven dubs.
 */
export function mapMiruroSearchMedia(media: MiruroSearchMedia): ProviderSearchResult | null {
  if (!isJsonNumber(media.id) || !Number.isInteger(media.id) || media.id <= 0) return null;
  if (media.type && media.type !== "ANIME") return null;
  if (media.isAdult === true) return null;
  if (media.status === "NOT_YET_RELEASED") return null;

  const english = media.title?.english?.trim() || undefined;
  const romaji = media.title?.romaji?.trim() || undefined;
  const native = media.title?.native?.trim() || undefined;
  const title = english ?? romaji ?? native ?? media.title?.userPreferred?.trim();
  if (!title) return null;

  const anilistId = String(media.id);
  const malId =
    isJsonNumber(media.idMal) && Number.isInteger(media.idMal) && media.idMal > 0
      ? String(media.idMal)
      : undefined;
  const posterUrl = media.coverImage?.extraLarge ?? media.coverImage?.large ?? undefined;
  const year = media.startDate?.year ?? media.seasonYear ?? undefined;
  const episodeCount =
    isJsonNumber(media.episodes) && media.episodes > 0 ? media.episodes : undefined;
  const altNames = romaji && romaji !== title ? [romaji] : [];

  return {
    id: anilistId,
    type: miruroSearchContentType(media.format, media.episodes),
    title,
    ...(year ? { year: String(year) } : null),
    overview: stripSearchDescription(media.description),
    posterPath: posterUrl ?? null,
    // The catalog data is AniList's, relayed by Miruro. Declaring it lets search
    // routing skip a redundant AniList enrichment pass — which is the call that
    // fails when AniList's API is down, the case this search exists for.
    metadataSource: "AniList",
    rating: isJsonNumber(media.averageScore) ? media.averageScore / 10 : null,
    popularity: isJsonNumber(media.popularity) ? media.popularity : null,
    ...(episodeCount ? { episodeCount } : null),
    ...(isJsonNumber(media.duration) && media.duration > 0
      ? { durationSeconds: media.duration * 60 }
      : null),
    ...(english && english !== title ? { englishTitle: english } : null),
    ...(native ? { nativeTitle: native } : null),
    ...(altNames.length > 0 ? { altNames } : null),
    externalIds: { anilistId, ...(malId ? { malId } : null) },
    ...(posterUrl || media.bannerImage
      ? {
          artwork: {
            ...(posterUrl ? { posterUrl, thumbnailUrl: posterUrl } : null),
            ...(media.bannerImage ? { backdropUrl: media.bannerImage } : null),
          },
        }
      : null),
  };
}

const MIRURO_V1_CANDIDATE_TIMEOUT_MS = 8_000;
const MIRURO_V1_MAX_PROBE_CANDIDATES = 6;

function miruroV1SearchQueries(title: TitleIdentity): string[] {
  const raw = [title.title, ...(title.aliases ?? [])];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const trimmed = item?.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= 2) break;
  }
  return out;
}

function mapMiruroV1SearchRow(row: MiruroV1SearchRow): ProviderSearchResult | null {
  if (row.is_adult === true) return null;
  if (row.status === "NOT_YET_RELEASED") return null;

  const anilistId = row.external_ids?.anilist?.[0]?.trim();
  if (!anilistId || !/^\d+$/.test(anilistId)) return null;

  v1IdCache.set(anilistId, row.id);

  const english = row.title?.english?.trim() || undefined;
  const romaji = row.title?.romaji?.trim() || undefined;
  const native = row.title?.native?.trim() || undefined;
  const title = english ?? romaji ?? native ?? row.title?.user_preferred?.trim();
  if (!title) return null;

  const malRaw = row.external_ids?.mal?.[0]?.trim();
  const malId = malRaw && /^\d+$/.test(malRaw) ? malRaw : undefined;
  const posterUrl = row.cover_url?.trim() || undefined;
  const bannerUrl = row.banner_url?.trim() || undefined;
  const year = isJsonNumber(row.season_year) && row.season_year > 0 ? row.season_year : undefined;
  const episodeCount =
    isJsonNumber(row.episode_count) && row.episode_count > 0 ? row.episode_count : undefined;
  const altNames = romaji && romaji !== title ? [romaji] : [];

  return {
    id: anilistId,
    type: miruroSearchContentType(row.format ?? null, row.episode_count ?? null),
    title,
    ...(year ? { year: String(year) } : null),
    overview: stripSearchDescription(row.description ?? null),
    posterPath: posterUrl ?? null,
    metadataSource: "AniList",
    rating: isJsonNumber(row.average_score) ? row.average_score / 10 : null,
    popularity: isJsonNumber(row.popularity) ? row.popularity : null,
    ...(episodeCount ? { episodeCount } : null),
    ...(isJsonNumber(row.episode_duration_minutes) && row.episode_duration_minutes > 0
      ? { durationSeconds: row.episode_duration_minutes * 60 }
      : null),
    ...(english && english !== title ? { englishTitle: english } : null),
    ...(native ? { nativeTitle: native } : null),
    ...(altNames.length > 0 ? { altNames } : null),
    externalIds: { anilistId, ...(malId ? { malId } : null) },
    ...(posterUrl || bannerUrl
      ? {
          artwork: {
            ...(posterUrl ? { posterUrl, thumbnailUrl: posterUrl } : null),
            ...(bannerUrl ? { backdropUrl: bannerUrl } : null),
          },
        }
      : null),
  };
}

async function searchMiruroV1Rows(
  context: ProviderRuntimeContext,
  query: string,
  signal?: AbortSignal,
): Promise<{ readonly rows: MiruroV1SearchRow[]; readonly baseUrl: string }> {
  const baseUrls = miruroPipeBaseUrls();
  let succeededBaseUrl = baseUrls[0] ?? "https://www.miruro.bz";
  const payload = await requestMiruroV1Json<unknown>({
    // Miruro v1 strictly requires limit=15 on /api/v1/anime.
    path: `/api/v1/anime?limit=15&q=${encodeURIComponent(query)}`,
    baseUrls,
    context,
    signal,
    onMirrorSuccess: (baseUrl) => {
      succeededBaseUrl = baseUrl;
      recordMiruroMirrorSuccess(baseUrl);
    },
  });
  return { rows: parseMiruroV1SearchResponse(payload), baseUrl: succeededBaseUrl };
}

async function resolveMiruroV1Id(
  context: ProviderRuntimeContext,
  title: TitleIdentity,
  anilistId: string,
  signal?: AbortSignal,
): Promise<{ readonly v1Id: string; readonly baseUrl: string } | null> {
  const cached = v1IdCache.get(anilistId);
  if (cached) {
    return {
      v1Id: cached,
      baseUrl: miruroPipeBaseUrls()[0] ?? "https://www.miruro.bz",
    };
  }

  const malId = title.externalIds?.malId?.trim();
  const queries = miruroV1SearchQueries(title);
  if (queries.length === 0) return null;

  let lastError: unknown;
  let anySucceeded = false;

  for (const query of queries) {
    try {
      const { rows, baseUrl } = await searchMiruroV1Rows(context, query, signal);
      anySucceeded = true;
      for (const row of rows) {
        for (const id of row.external_ids?.anilist ?? []) {
          if (/^\d+$/.test(id)) v1IdCache.set(id, row.id);
        }
      }
      const byAnilist = rows.find((row) => row.external_ids?.anilist?.includes(anilistId));
      if (byAnilist) return { v1Id: byAnilist.id, baseUrl };
      if (malId) {
        const byMal = rows.find((row) => row.external_ids?.mal?.includes(malId));
        if (byMal) {
          v1IdCache.set(anilistId, byMal.id);
          return { v1Id: byMal.id, baseUrl };
        }
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      if (
        error instanceof ProviderHttpError &&
        (error.code === "blocked" || error.code === "parse-failed")
      ) {
        throw error;
      }
      lastError = error;
    }
  }

  if (!anySucceeded && lastError !== undefined) throw lastError;
  return null;
}

async function getMiruroV1Episodes(
  context: ProviderRuntimeContext,
  v1Id: string,
  signal?: AbortSignal,
): Promise<readonly MiruroV1EpisodeRow[]> {
  const cached = v1EpisodesCache.get(v1Id);
  if (cached) return cached;
  const payload = await requestMiruroV1Json<unknown>({
    // Miruro v1 strictly requires limit=10000 on /episodes.
    path: `/api/v1/anime/${encodeURIComponent(v1Id)}/episodes?limit=10000`,
    baseUrls: miruroPipeBaseUrls(),
    context,
    signal,
    onMirrorSuccess: recordMiruroMirrorSuccess,
  });
  const rows = parseMiruroV1EpisodesResponse(payload);
  if (rows.length > 0) v1EpisodesCache.set(v1Id, rows);
  return rows;
}

async function getMiruroV1PlayPayload(
  context: ProviderRuntimeContext,
  v1Id: string,
  episodeNum: number,
  signal?: AbortSignal,
): Promise<{ readonly payload: MiruroV1PlayPayload; readonly baseUrl: string }> {
  const cacheKey = `${v1Id}:${episodeNum}`;
  const cached = v1PlayCache.get(cacheKey);
  if (cached) return cached;

  const baseUrls = miruroPipeBaseUrls();
  let succeededBaseUrl = baseUrls[0] ?? "https://www.miruro.bz";
  const payload = await requestMiruroV1Json<MiruroV1PlayPayload>({
    path: `/api/v1/anime/${encodeURIComponent(v1Id)}/episodes/${episodeNum}/play`,
    baseUrls,
    context,
    signal,
    onMirrorSuccess: (baseUrl) => {
      succeededBaseUrl = baseUrl;
      recordMiruroMirrorSuccess(baseUrl);
    },
  });
  const entry = { payload, baseUrl: succeededBaseUrl };
  v1PlayCache.set(cacheKey, entry);
  return entry;
}

function miruroV1SourceId(candidate: MiruroV1Candidate): string {
  return `source:${MIRURO_PROVIDER_ID}:v1:${candidate.provider}:${candidate.audioMode}`;
}

function miruroV1SourceLabel(candidate: MiruroV1Candidate): string {
  const audioLabel = candidate.audioMode === "dub" ? "Dub" : "Sub";
  const providerLabel = candidate.provider.charAt(0).toUpperCase() + candidate.provider.slice(1);
  return `${providerLabel} (${audioLabel})`;
}

function createMiruroV1Subtitles(
  candidate: MiruroV1Candidate,
  sourceId: string,
  cachePolicy: CachePolicy,
): SubtitleCandidate[] {
  const seen = new Set<string>();
  const out: SubtitleCandidate[] = [];
  for (const sub of candidate.subtitles) {
    const url = (sub.file ?? sub.url)?.trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({
      id: `subtitle:${MIRURO_PROVIDER_ID}:${Bun.hash(url).toString(36)}`,
      providerId: MIRURO_PROVIDER_ID,
      sourceId,
      url,
      language: normalizeMiruroV1SubtitleLanguage(sub.language, sub.label),
      label: sub.label ?? sub.language ?? undefined,
      format: inferSubtitleFormat(url, sub.format ?? undefined),
      source: "provider" as const,
      confidence: 0.9,
      cachePolicy: { ...cachePolicy, ttlClass: "subtitle-list" as const },
    });
  }
  return out;
}

function buildMiruroV1Result(input: {
  readonly resolveInput: ProviderResolveInput;
  readonly candidate: MiruroV1Candidate;
  readonly sourceId: string;
  readonly cachePolicy: CachePolicy;
  readonly context: ProviderRuntimeContext;
  readonly startedAt: string;
  readonly events: ProviderTraceEvent[];
  readonly failures: ProviderFailure[];
  readonly verified: boolean;
}): ProviderResolveResult {
  const { resolveInput, candidate, sourceId, cachePolicy, context } = input;
  const subtitles = createMiruroV1Subtitles(candidate, sourceId, cachePolicy);
  const subtitleLanguages = [
    ...new Set(
      subtitles.map((sub) => sub.language).filter((lang): lang is string => Boolean(lang)),
    ),
  ];
  const qualityHeight = candidate.resolutionHeight;
  const qualityLabel = candidate.quality?.trim() || (qualityHeight ? `${qualityHeight}p` : "auto");
  const qualityRank =
    qualityHeight ??
    (/(\d{3,4})p/i.exec(qualityLabel)?.[1]
      ? Number.parseInt(/(\d{3,4})p/i.exec(qualityLabel)?.[1] ?? "0", 10)
      : 0);
  const sourceDetail = formatAnimeSourceDetail({
    audio: candidate.audioMode,
    subtitleMode: miruroSubtitleDeliveryToMode(candidate.subtitleDelivery),
  });
  const label = miruroV1SourceLabel(candidate);
  const streamId = `stream:${MIRURO_PROVIDER_ID}:v1:${Bun.hash(`${candidate.provider}:${candidate.server}:${candidate.track}:${candidate.streamUrl}`).toString(36)}`;
  const variantId = `variant:${MIRURO_PROVIDER_ID}:v1:${Bun.hash(`${sourceId}:${qualityLabel}:${candidate.streamUrl}`).toString(36)}`;
  const streamSubtitleDelivery =
    candidate.subtitleDelivery === "unknown" ? undefined : candidate.subtitleDelivery;
  const stream: StreamCandidate = {
    id: streamId,
    providerId: MIRURO_PROVIDER_ID,
    sourceId,
    variantId,
    url: candidate.streamUrl,
    protocol: candidate.protocol,
    container: candidate.protocol === "mp4" ? "mp4" : "m3u8",
    audioLanguages: candidate.audioMode === "dub" ? ["en"] : ["ja"],
    presentation: candidate.audioMode,
    hardSubLanguage: candidate.subtitleDelivery === "hardcoded" ? "en" : undefined,
    subtitleDelivery: streamSubtitleDelivery,
    subtitleLanguages: subtitleLanguages.length > 0 ? subtitleLanguages : undefined,
    serverName: `${candidate.provider}/${candidate.server}`,
    flavorArchetype: formatAnimeSourceArchetype({
      audio: candidate.audioMode,
      detail: candidate.subtitleDelivery === "external" ? "soft sub" : undefined,
    }),
    flavorLabel: label,
    qualityLabel,
    qualityRank,
    headers: { ...candidate.headers },
    confidence: input.verified ? 0.96 : 0.85,
    cachePolicy,
    metadata: {
      sourceDetail,
      v1Provider: candidate.provider,
      v1Server: candidate.server,
      v1Track: candidate.track,
      ...(candidate.intro ? { intro: candidate.intro } : null),
      ...(candidate.outro ? { outro: candidate.outro } : null),
    },
  };
  const variant: ProviderVariantCandidate = {
    id: variantId,
    providerId: MIRURO_PROVIDER_ID,
    sourceId,
    qualityLabel,
    qualityRank,
    protocol: candidate.protocol,
    container: candidate.protocol === "mp4" ? "mp4" : "m3u8",
    audioLanguages: candidate.audioMode === "dub" ? ["en"] : ["ja"],
    presentation: candidate.audioMode,
    hardSubLanguage: candidate.subtitleDelivery === "hardcoded" ? "en" : undefined,
    subtitleDelivery: streamSubtitleDelivery,
    subtitleLanguages: subtitleLanguages.length > 0 ? subtitleLanguages : undefined,
    flavorArchetype: stream.flavorArchetype,
    flavorLabel: label,
    streamIds: [streamId],
    subtitleIds: subtitles.map((sub) => sub.id),
    confidence: stream.confidence,
  };
  const selection = selectReadyStream([stream], {
    startupPriority: resolveInput.startupPriority,
    qualityPreference: resolveInput.qualityPreference,
    preferredStreamId: resolveInput.preferredStreamId,
    preferredSourceId: resolveInput.preferredSourceId,
    favoriteSourceNames: resolveInput.favoriteSourceNames,
    preferProviderReadyOrder: true,
  });

  return {
    status: "resolved",
    providerId: MIRURO_PROVIDER_ID,
    selectedStreamId: selection.selected.id,
    selectionDecision: selection.decision,
    streamReachabilityVerified: input.verified ? true : undefined,
    sources: [
      {
        id: sourceId,
        providerId: MIRURO_PROVIDER_ID,
        kind: "provider-api",
        label,
        host: hostOf(candidate.streamUrl),
        status: "selected",
        confidence: stream.confidence,
        requiresRuntime: "direct-http",
        cachePolicy,
      },
    ],
    variants: [variant],
    streams: [stream],
    subtitles,
    failures: input.failures,
    trace: createResolveTrace({
      title: resolveInput.title,
      episode: resolveInput.episode,
      providerId: MIRURO_PROVIDER_ID,
      streamId: selection.selected.id,
      runtime: "direct-http",
      startedAt: input.startedAt,
      endedAt: context.now(),
      events: input.events,
      failures: input.failures,
      steps: [
        createTraceStep("provider", `Resolved ${label} (${candidate.server})`, {
          providerId: MIRURO_PROVIDER_ID,
        }),
      ],
    }),
    cachePolicy,
  };
}

export const miruroProviderModule: CoreProviderModule = {
  providerId: MIRURO_PROVIDER_ID,
  manifest: miruroManifest,
  /**
   * Search through Miruro's v1 catalog API (`/api/v1/anime?limit=15&q=...`).
   *
   * Every failure returns `null` rather than throwing so `searchTitles` falls
   * through to AniList rather than aborting the search.
   */
  async search(input, context) {
    const query = input.query.trim();
    if (!query) return null;
    try {
      const { rows } = await searchMiruroV1Rows(context, query, context.signal);
      return rows
        .map(mapMiruroV1SearchRow)
        .filter((result): result is ProviderSearchResult => result !== null);
    } catch (error) {
      context.emit?.({
        type: "source:failed",
        at: context.now(),
        providerId: MIRURO_PROVIDER_ID,
        sourceId: "source:miruro:search",
        message: `Miruro search failed; falling back to the compatible catalog: ${
          error instanceof Error ? error.message : String(error)
        }`,
      });
      return null;
    }
  },
  async listEpisodes(input, context) {
    const anilistId = resolveMiruroAnilistId(input.title);
    if (!anilistId) return null;
    try {
      const idMatch = await resolveMiruroV1Id(context, input.title, anilistId, context.signal);
      if (!idMatch) return null;
      const rows = await getMiruroV1Episodes(context, idMatch.v1Id, context.signal);
      if (rows.length === 0) return null;
      return rows.map((row) => ({
        index: row.episode_number,
        label: formatAnimeEpisodeLabel(row.episode_number, row.title ?? undefined),
        name: row.title ?? undefined,
        detail: row.synopsis ?? undefined,
        release:
          row.aired_on || row.air_at
            ? { airDate: row.aired_on ?? row.air_at ?? undefined }
            : undefined,
        artwork:
          row.thumbnail_url || row.image_url
            ? { thumbnailUrl: row.thumbnail_url ?? row.image_url ?? undefined }
            : undefined,
      }));
    } catch {
      return null;
    }
  },
  async resolve(input, context) {
    if (input.mediaKind !== "anime") {
      return createExhaustedResult(input, context, MIRURO_PROVIDER_ID, {
        code: "unsupported-title",
        message: "Miruro resolver only supports anime",
        retryable: false,
      });
    }

    if (!input.allowedRuntimes.includes("direct-http")) {
      return createExhaustedResult(input, context, MIRURO_PROVIDER_ID, {
        code: "runtime-missing",
        message: "Miruro resolver requires direct-http runtime",
        retryable: false,
      });
    }

    const anilistId = resolveMiruroAnilistId(input.title);
    if (!anilistId) {
      return createExhaustedResult(input, context, MIRURO_PROVIDER_ID, {
        code: "unsupported-title",
        message: "Miruro resolver requires a numeric AniList ID",
        retryable: false,
      });
    }

    const episodeNum = selectProviderEpisodeNumber(input.episode);
    const startedAt = context.now();
    const events: ProviderTraceEvent[] = [];
    const failures: ProviderFailure[] = [];

    emitTraceEvent(events, context, {
      type: "provider:start",
      providerId: MIRURO_PROVIDER_ID,
      message: "Started Miruro v1 resolution",
    });

    const cachePolicy = createProviderCachePolicy({
      providerId: MIRURO_PROVIDER_ID,
      title: input.title,
      episode: input.episode,
      subtitleLanguage: input.preferredSubtitleLanguage,
      qualityPreference: input.qualityPreference,
      startupPriority: input.startupPriority,
    });

    const episodesStartedAt = performance.now();
    const emitEpisodesStage = (count: number, failed: boolean) =>
      emitTraceEvent(events, context, {
        type: failed ? "source:failed" : "source:success",
        providerId: MIRURO_PROVIDER_ID,
        sourceId: "source:miruro:episodes",
        message: "Fetched Miruro episode catalog",
        durationMs: performance.now() - episodesStartedAt,
        attributes: { episodes: count },
      });

    try {
      let idMatch: { readonly v1Id: string; readonly baseUrl: string } | null;
      let episodes: readonly MiruroV1EpisodeRow[];
      try {
        idMatch = await resolveMiruroV1Id(context, input.title, anilistId, context.signal);
        if (!idMatch) {
          emitEpisodesStage(0, true);
          return createExhaustedResult(input, context, MIRURO_PROVIDER_ID, {
            code: "not-found",
            message: `Miruro v1 catalog has no match for AniList ID ${anilistId}`,
            retryable: false,
          });
        }
        episodes = await getMiruroV1Episodes(context, idMatch.v1Id, context.signal);
      } catch (episodesError) {
        emitEpisodesStage(0, true);
        if (episodesError instanceof ProviderHttpError && episodesError.code === "parse-failed") {
          context.endpointHealth?.recordFailure(MIRURO_PROVIDER_ID, "v1-api", {
            class: "server-error",
            titleId: input.title.id,
            at: context.now(),
          });
        }
        throw episodesError;
      }

      emitEpisodesStage(episodes.length, episodes.length === 0);
      if (episodes.length === 0) {
        return createExhaustedResult(input, context, MIRURO_PROVIDER_ID, {
          code: "not-found",
          message: "No episode data from Miruro v1 API",
          retryable: true,
        });
      }

      const targetAudio: MiruroAudioCategory = resolveAnimeAudioIntent(
        input.preferredAudioLanguage ?? input.preferredPresentation ?? "original",
      ).catalogMode;

      const { payload: playPayload, baseUrl } = await getMiruroV1PlayPayload(
        context,
        idMatch.v1Id,
        episodeNum,
        context.signal,
      ).catch((error) => {
        if (error instanceof ProviderHttpError && error.code === "parse-failed") {
          context.endpointHealth?.recordFailure(MIRURO_PROVIDER_ID, "v1-api", {
            class: "server-error",
            titleId: input.title.id,
            at: context.now(),
          });
        }
        throw error;
      });

      const availableModes = miruroV1AvailableAudioModes(playPayload);
      if (availableModes.length > 0) {
        emitTraceEvent(events, context, {
          type: "inventory:audio-modes",
          providerId: MIRURO_PROVIDER_ID,
          message: `Episode catalog exposes ${availableModes.join(" and ")} audio modes`,
          attributes: { modes: availableModes.join(",") },
        });
      }

      const v1Candidates = buildMiruroV1Candidates(
        playPayload,
        targetAudio,
        baseUrl,
        input.preferredSourceId,
      ).slice(0, MIRURO_V1_MAX_PROBE_CANDIDATES);

      if (v1Candidates.length === 0) {
        return createExhaustedResult(input, context, MIRURO_PROVIDER_ID, {
          code: "not-found",
          message: `No ${targetAudio} episodes available`,
          retryable: true,
        });
      }

      const byCandidateId = new Map<string, MiruroV1Candidate>();
      const sourceInventorySeeds: ProviderSourceCandidate[] = [];
      const seenSourceIds = new Set<string>();
      const cycleCandidates: ProviderCycleCandidate[] = v1Candidates.map((entry, index) => {
        const sourceId = miruroV1SourceId(entry);
        const candidateId = `candidate:${sourceId}:${entry.server}:${index}`;
        byCandidateId.set(candidateId, entry);
        if (!seenSourceIds.has(sourceId)) {
          seenSourceIds.add(sourceId);
          sourceInventorySeeds.push({
            id: sourceId,
            providerId: MIRURO_PROVIDER_ID,
            kind: "provider-api",
            label: miruroV1SourceLabel(entry),
            host: hostOf(entry.streamUrl),
            status: "pending",
            confidence: 0.85,
            requiresRuntime: "direct-http",
            cachePolicy,
          });
        }
        return {
          id: candidateId,
          providerId: MIRURO_PROVIDER_ID,
          sourceId,
          serverId: entry.provider,
          groupId: entry.audioMode,
          label: miruroV1SourceLabel(entry),
          nativeLabel: `${entry.provider}/${entry.server}`,
          normalizedAudioLanguage: entry.audioMode === "dub" ? "en" : "ja",
          presentation: entry.audioMode,
          priority: index,
        };
      });

      const candidateTimeoutMs = providerCycleCandidateTimeoutMs(
        input.startupPriority ?? "balanced",
        MIRURO_V1_CANDIDATE_TIMEOUT_MS,
      );
      const gateTimeoutMs = resolveGateBudgetMs(candidateTimeoutMs);
      const cycleStartedAt = performance.now();

      const cycleResult = await runProviderCycle({
        providerId: MIRURO_PROVIDER_ID,
        candidates: cycleCandidates,
        signal: context.signal,
        now: context.now,
        emit: context.emit,
        endpointHealth: context.endpointHealth,
        titleId: input.title.id,
        maxAttemptsPerCandidate: 1,
        candidateTimeoutMs,
        resolveCandidate: async (candidate, cycleContext) => {
          const entry = byCandidateId.get(candidate.id);
          if (!entry) {
            throw createProviderCycleFailureError(candidate, {
              failureClass: "candidate-empty",
              message: "Miruro v1 candidate missing metadata",
              retryable: false,
              at: context.now(),
            });
          }

          // Probe with the candidate's own headers via the shared resolve gate;
          // keep multi-audio HLS masters (like icarus) whole for mpv.
          const verdict = await verifyCandidateStream({
            stream: { url: entry.streamUrl, headers: { ...entry.headers } },
            context,
            signal: cycleContext.signal,
            timeoutMs: gateTimeoutMs,
          });

          if (!verdict.accepted) {
            const statusMatch = /\bHTTP\s+(\d{3})\b/i.exec(verdict.reason);
            const statusCode = statusMatch?.[1] ? Number.parseInt(statusMatch[1], 10) : null;
            if (
              statusCode !== null &&
              (statusCode === 429 || isMiruroBackendDownStatus(statusCode))
            ) {
              context.endpointHealth?.recordFailure(MIRURO_PROVIDER_ID, entry.provider, {
                class: "server-error",
                titleId: input.title.id,
                at: context.now(),
              });
            }
            throw createProviderCycleFailureError(candidate, {
              failureClass: "candidate-empty",
              message: `${miruroV1SourceLabel(entry)} (${entry.server}) rejected by probe: ${verdict.reason}`,
              retryable: true,
              at: context.now(),
            });
          }

          return buildMiruroV1Result({
            resolveInput: input,
            candidate: entry,
            sourceId: candidate.sourceId ?? miruroV1SourceId(entry),
            cachePolicy,
            context,
            startedAt,
            events,
            failures,
            verified: verdict.verified,
          });
        },
      });

      if (cycleResult.cancelled) {
        events.push(...cycleResult.events);
        return createExhaustedResult(
          input,
          context,
          MIRURO_PROVIDER_ID,
          {
            code: "cancelled",
            message: "Miruro source cycling was cancelled",
            retryable: false,
          },
          {
            cachePolicy,
            events,
            failures,
            sources: finalizeCycleSourceInventory({
              sources: sourceInventorySeeds,
              attempts: cycleResult.attempts,
            }),
            startedAt,
          },
        );
      }

      if (!cycleResult.selected) {
        events.push(...cycleResult.events);
        const failure = cycleExhaustionFailure(
          cycleResult,
          "No playable streams from Miruro v1 API",
        );
        return createExhaustedResult(input, context, MIRURO_PROVIDER_ID, failure, {
          cachePolicy,
          events,
          failures,
          sources: finalizeCycleSourceInventory({
            sources: sourceInventorySeeds,
            attempts: cycleResult.attempts,
          }),
          startedAt,
        });
      }

      emitTraceEvent(events, context, {
        type: "source:success",
        providerId: MIRURO_PROVIDER_ID,
        sourceId: "source:miruro:source-cycle",
        message: "Resolved a Miruro v1 source",
        durationMs: performance.now() - cycleStartedAt,
      });

      const selected = cycleResult.selected;
      const resolvedPresentation = selected.streams.find(
        (stream) => stream.id === selected.selectedStreamId,
      )?.presentation;
      if (isMiruroAudioFallback(targetAudio, resolvedPresentation)) {
        emitTraceEvent(events, context, {
          type: "audio:fallback",
          providerId: MIRURO_PROVIDER_ID,
          message: `Requested ${targetAudio} audio was unavailable; resolved ${String(resolvedPresentation)}`,
          attributes: { requested: targetAudio, resolved: String(resolvedPresentation) },
        });
      }

      emitTraceEvent(events, context, {
        type: "provider:success",
        providerId: MIRURO_PROVIDER_ID,
        message: `Resolved Miruro v1 stream for AniList ID ${anilistId}`,
      });

      return appendCycleEventsToResult(
        {
          ...cycleResult.selected,
          sources: finalizeCycleSourceInventory({
            sources: sourceInventorySeeds,
            attempts: cycleResult.attempts,
            selectedSources: cycleResult.selected.sources ?? [],
            streams: cycleResult.selected.streams,
            selectedStreamId: cycleResult.selected.selectedStreamId,
          }),
        },
        cycleResult.events,
      );
    } catch (error) {
      if (context.signal?.aborted) {
        return createExhaustedResult(input, context, MIRURO_PROVIDER_ID, {
          code: "cancelled",
          message: "Miruro resolution was cancelled",
          retryable: false,
        });
      }

      const classified = classifyMiruroPipeError(error);
      failures.push({
        providerId: MIRURO_PROVIDER_ID,
        ...classified,
        at: context.now(),
      });

      return createExhaustedResult(input, context, MIRURO_PROVIDER_ID, classified, {
        cachePolicy,
        events,
        failures,
        startedAt,
      });
    }
  },
};
