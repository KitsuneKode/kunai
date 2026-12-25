import {
  createProviderCachePolicy,
  createResolveTrace,
  createTraceStep,
  type CoreProviderModule,
} from "@kunai/core";
import type {
  ProviderEpisodeOption,
  ProviderFailure,
  ProviderResolveInput,
  ProviderResolveResult,
  ProviderRuntimeContext,
  ProviderSearchInput,
  ProviderSearchResult,
  ProviderTraceEvent,
  StreamCandidate,
  SubtitleCandidate,
  ProviderVariantCandidate,
  YouTubeLiveStatus,
  YouTubeResultKind,
} from "@kunai/types";

import { createExhaustedResult, emitTraceEvent } from "../shared/resolve-helpers";
import { formatDurationSeconds } from "./format-duration";
import {
  buildYoutubeWatchUrl,
  parseYoutubeCatalogId,
  toYoutubeChannelCatalogId,
  toYoutubePlaylistCatalogId,
  toYoutubeVideoCatalogId,
  youtubeThumbnailUrl,
} from "./ids";
import {
  invidiousGetChannelVideos,
  invidiousGetPlaylist,
  invidiousSearch,
} from "./invidious-client";
import { YOUTUBE_PROVIDER_ID, youtubeManifest } from "./manifest";
import { mapInvidiousSearchResults, mapPipedSearchResults } from "./map-search-result";
import { classifyYoutubeMetadataFailure } from "./metadata-failure";
import { parseUploadDate } from "./metadata-normalize";
import { pipedSearch } from "./piped-client";
import { selectYoutubeQuality, youtubeQualityHeight } from "./quality-selection";
import { spawnYtDlpWithTimeout } from "./spawn-ytdlp";
import { boundYoutubeSubtitleTracks } from "./subtitle-language";
import type {
  YoutubeMetadataCachePort,
  YoutubeMetadataService,
  YoutubeVideoMetadata,
  YoutubeVideoQuality,
} from "./youtube-metadata";
import { createYoutubeMetadataService } from "./youtube-metadata-service";
import {
  buildAudioOnlyYtdlFormatSelector,
  buildExactYtdlFormatSelector,
  buildYtdlFormatSelector,
  defaultYtdlPlaybackFormat,
  normalizeYoutubeAudioLanguage,
} from "./yt-dlp-metadata";
import { parseYoutubePlayerClients, withYoutubePlayerClient } from "./ytdl-options";

export { YOUTUBE_PROVIDER_ID, youtubeManifest };

type YoutubeProviderConfig = {
  readonly invidiousInstanceUrl?: string;
  readonly pipedApiUrl?: string;
  readonly cookiesFromBrowser?: string;
  readonly cookiesFile?: string;
  readonly extractorArgs?: string;
  readonly poToken?: string;
  readonly sponsorblockRemove?: string;
  readonly audioOnly?: boolean;
  readonly metadataService?: YoutubeMetadataService;
  /** @deprecated Prefer metadataService; kept for tests and lazy service bootstrap. */
  readonly metadataCache?: YoutubeMetadataCachePort;
};

function resolveMetadataService(config: YoutubeProviderConfig): YoutubeMetadataService | undefined {
  if (config.metadataService) return config.metadataService;
  if (!config.metadataCache) return undefined;
  return createYoutubeMetadataService({
    cache: config.metadataCache,
    extractOptions: {
      cookiesFromBrowser: config.cookiesFromBrowser,
      cookiesFile: config.cookiesFile,
      extractorArgs: config.extractorArgs,
      poToken: config.poToken,
    },
  });
}

export function getCachedYoutubeVideoMetadata(videoId: string): YoutubeVideoMetadata | null {
  return globalYoutubeConfig.metadataService?.get(videoId) ?? null;
}

export function getYoutubeProviderConfig(): Readonly<YoutubeProviderConfig> {
  return globalYoutubeConfig;
}

let globalYoutubeConfig: YoutubeProviderConfig & { metadataService?: YoutubeMetadataService } = {};

export function configureYoutubeProvider(config: YoutubeProviderConfig): void {
  const metadataService = resolveMetadataService(config);
  globalYoutubeConfig = { ...config, metadataService };
}

async function tryPipedSearch(
  query: string,
  context: ProviderRuntimeContext,
  kind: YouTubeResultKind | undefined,
): Promise<readonly ProviderSearchResult[] | null> {
  if (!globalYoutubeConfig.pipedApiUrl?.trim()) return null;
  try {
    const piped = await pipedSearch(query, {
      apiBaseUrl: globalYoutubeConfig.pipedApiUrl,
      signal: context.signal,
    });
    const mapped = filterYoutubeResultKind(mapPipedSearchResults(piped.items), kind);
    return mapped.length > 0 ? mapped : null;
  } catch {
    return null;
  }
}

async function searchYoutube(
  input: ProviderSearchInput,
  context: ProviderRuntimeContext,
): Promise<readonly ProviderSearchResult[] | null> {
  const query = input.query.trim();
  if (!query) return [];

  // Invidious does not consistently identify Shorts. Prefer a provider path
  // that carries an explicit kind signal when the caller asks for them, and
  // never return regular videos under a `type:short` filter.
  if (input.preferredResultKind === "short") {
    // yt-dlp reads YouTube's own Shorts filter, so when it answers at all its
    // answer is authoritative -- including an empty one. Falling through to a
    // backend that cannot filter by kind would either invent non-Shorts results
    // or, when that backend is down, report "search failed" for a query that
    // simply has no Shorts.
    const ytsearch = await searchYoutubeViaYtsearch(query, context, "short");
    if (ytsearch) return ytsearch;
    const piped = await tryPipedSearch(query, context, "short");
    if (piped) return piped;
  }

  try {
    const invidiousType =
      input.preferredResultKind === "video" ||
      input.preferredResultKind === "playlist" ||
      input.preferredResultKind === "channel"
        ? input.preferredResultKind
        : "all";
    const items = await invidiousSearch(query, {
      preferredInstanceUrl: globalYoutubeConfig.invidiousInstanceUrl,
      signal: context.signal,
      type: invidiousType,
    });
    const mapped = filterYoutubeResultKind(
      mapInvidiousSearchResults(items),
      input.preferredResultKind,
    );
    if (mapped.length > 0 || !input.preferredResultKind) return mapped;
    // Some public Invidious instances ignore `type=channel` or `type=playlist`
    // and return an empty set. Fall back to YouTube's own filtered results page
    // via yt-dlp before claiming nothing matched.
    const ytsearch = await searchYoutubeViaYtsearch(query, context, input.preferredResultKind);
    return ytsearch ?? mapped;
  } catch (invidiousError) {
    const piped = await tryPipedSearch(query, context, input.preferredResultKind);
    if (piped) return piped;

    if (context.signal?.aborted) return null;

    const ytsearchResults = await searchYoutubeViaYtsearch(
      query,
      context,
      input.preferredResultKind,
    );
    // Last-resort lane: an empty answer here should surface the original backend
    // error rather than a bare "no results", so only a non-empty list short-circuits.
    if (ytsearchResults?.length) return ytsearchResults;

    throw invidiousError;
  }
}

function filterYoutubeResultKind(
  results: readonly ProviderSearchResult[],
  kind: YouTubeResultKind | undefined,
): readonly ProviderSearchResult[] {
  return kind ? results.filter((result) => result.resultKind === kind) : results;
}

const YTSEARCH_RESULT_LIMIT = 12;

/**
 * YouTube's own search filter `sp` tokens for non-video shapes.
 *
 * `ytsearch:` runs the ordinary search, which excludes Shorts and mostly omits
 * channels/playlists. The results page with YouTube's own `sp` filter is read
 * as an ordinary flat playlist by yt-dlp.
 */
function youtubeSearchFilterSp(kind: YouTubeResultKind | undefined): string | undefined {
  if (kind === "short") return "EgIYAQ%3D%3D";
  if (kind === "channel") return "EgIQAg%3D%3D";
  if (kind === "playlist") return "EgIQAw%3D%3D";
  return undefined;
}

export function youtubeSearchTarget(
  query: string,
  requestedKind: YouTubeResultKind | undefined,
): string {
  const sp = youtubeSearchFilterSp(requestedKind);
  if (!sp) return `ytsearch${YTSEARCH_RESULT_LIMIT}:${query}`;
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=${sp}`;
}

async function spawnFlatPlaylistLines(
  limit: number,
  targetArgs: readonly [string, string],
  context: ProviderRuntimeContext,
): Promise<readonly string[] | null> {
  if (!Bun.which("yt-dlp", { PATH: process.env.PATH })) return null;
  try {
    const proc = await spawnYtDlpWithTimeout({
      args: [
        "--flat-playlist",
        "--dump-json",
        "--no-warnings",
        "--playlist-end",
        String(limit),
        ...targetArgs,
      ],
      signal: context.signal,
      timeoutMs: 30_000,
    });
    if (proc.exitCode !== 0 || !proc.stdout.trim()) return null;
    return proc.stdout
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return null;
  }
}

async function searchYoutubeViaYtsearch(
  query: string,
  context: ProviderRuntimeContext,
  requestedKind?: YouTubeResultKind,
): Promise<readonly ProviderSearchResult[] | null> {
  // Operand boundary, matching every other yt-dlp invocation.
  const lines = await spawnFlatPlaylistLines(
    YTSEARCH_RESULT_LIMIT,
    ["--", youtubeSearchTarget(query, requestedKind)],
    context,
  );
  if (!lines) return null;

  const results: ProviderSearchResult[] = [];
  for (const line of lines) {
    try {
      const entry = JSON.parse(line) as {
        id?: string;
        title?: string;
        description?: string;
        duration?: number;
        uploader?: string;
        channel?: string;
        channel_id?: string;
        view_count?: number;
        playlist_count?: number;
        upload_date?: string;
        timestamp?: number;
        release_timestamp?: number;
        thumbnail?: string;
        thumbnails?: readonly { readonly url?: string }[];
        // `--flat-playlist` emits `url`; the full-extraction fields are absent.
        // Reading only those meant a `/shorts/` result was still labelled a video.
        url?: string;
        webpage_url?: string;
        original_url?: string;
        is_short?: boolean;
        is_live?: boolean;
        live_status?: string;
      };
      if (!entry.id || !entry.title) continue;
      const entryUrl = entry.url ?? entry.webpage_url ?? entry.original_url ?? "";
      const flatThumb = entry.thumbnail ?? entry.thumbnails?.[entry.thumbnails.length - 1]?.url;
      if (
        requestedKind === "channel" ||
        /^UC[\w-]{20,}$/.test(entry.id) ||
        /\/(?:channel\/|@)/i.test(entryUrl)
      ) {
        const channelId = entry.channel_id ?? entry.id;
        results.push({
          id: toYoutubeChannelCatalogId(channelId),
          type: "series",
          title: entry.title,
          overview: entry.description ?? "",
          posterPath: flatThumb ?? null,
          metadataSource: "yt-dlp",
          channelTitle: entry.channel ?? entry.title,
          channelId,
          resultKind: "channel",
          externalIds: { youtubeChannelId: channelId },
          ...(flatThumb
            ? { artwork: { thumbnailUrl: flatThumb, posterUrl: flatThumb } }
            : undefined),
        });
        continue;
      }
      if (requestedKind === "playlist" || /\/playlist\?list=/i.test(entryUrl)) {
        results.push({
          id: toYoutubePlaylistCatalogId(entry.id),
          type: "series",
          title: entry.title,
          overview: entry.description ?? "",
          posterPath: flatThumb ?? null,
          metadataSource: "yt-dlp",
          episodeCount: entry.playlist_count,
          channelTitle: entry.uploader ?? entry.channel,
          channelId: entry.channel_id,
          resultKind: "playlist",
          externalIds: { youtubePlaylistId: entry.id, youtubeChannelId: entry.channel_id },
          ...(flatThumb
            ? { artwork: { thumbnailUrl: flatThumb, posterUrl: flatThumb } }
            : undefined),
        });
        continue;
      }
      // `--flat-playlist` returns `thumbnail: null` on every entry (the images live
      // in a `thumbnails[]` array it does not flatten), so without this fallback the
      // whole yt-dlp search lane renders with empty posters.
      const poster = flatThumb ?? youtubeThumbnailUrl(entry.id);
      results.push({
        id: toYoutubeVideoCatalogId(entry.id),
        type: "movie",
        title: entry.title,
        overview: "",
        posterPath: poster,
        metadataSource: "yt-dlp",
        durationSeconds: entry.duration,
        channelTitle: entry.uploader,
        channelId: entry.channel_id,
        viewCount: entry.view_count,
        publishedAt: parseUploadDate(entry),
        liveStatus: mapYtDlpLiveStatus(entry.is_live, entry.live_status),
        resultKind:
          entry.is_short === true ||
          [entry.url, entry.webpage_url, entry.original_url].some((url) =>
            /\/shorts\//i.test(url ?? ""),
          )
            ? "short"
            : "video",
        externalIds: { youtubeId: entry.id, youtubeChannelId: entry.channel_id },
        artwork: {
          thumbnailUrl: poster,
          posterUrl: poster,
        },
      });
    } catch {
      // skip malformed line
    }
  }
  // An empty array means "this search ran and found nothing"; `null` is reserved
  // for "the search could not run". The Shorts caller relies on that distinction
  // so a genuine no-Shorts answer is not mistaken for a dead lane.
  return filterYoutubeResultKind(results, requestedKind);
}

/**
 * yt-dlp's `live_status` vocabulary is closed: `not_live`, `is_live`,
 * `is_upcoming`, `was_live`, `post_live`. Bare `live`/`upcoming` are what the
 * Invidious and Piped mappers emit, so they are handled there rather than
 * carried here as aliases that can never match.
 */
export function mapYtDlpLiveStatus(isLive?: boolean, liveStatus?: string): YouTubeLiveStatus {
  const normalized = liveStatus?.trim().toLowerCase();
  if (normalized === "is_upcoming") return "upcoming";
  if (normalized === "was_live" || normalized === "post_live") return "post_live";
  if (isLive || normalized === "is_live") return "live";
  return "none";
}

function formatEpisodeLabel(index: number, durationSeconds?: number): string {
  return `#${index}${durationSeconds ? ` · ${formatDurationSeconds(durationSeconds)}` : ""}`;
}

async function listYoutubeEpisodes(
  input: Parameters<NonNullable<CoreProviderModule["listEpisodes"]>>[0],
  context: ProviderRuntimeContext,
): Promise<readonly ProviderEpisodeOption[] | null> {
  const parsed = parseYoutubeCatalogId(input.title.id);
  if (parsed.kind === "playlist") {
    try {
      const playlist = await invidiousGetPlaylist(parsed.nativeId, {
        preferredInstanceUrl: globalYoutubeConfig.invidiousInstanceUrl,
        signal: context.signal,
      });
      return (playlist.videos ?? []).map((video, index) => {
        // Invidious `/api/v1/playlists/:id` returns 0-based `index`, whereas Kunai
        // numbers episodes 1-based across the UI and yt-dlp fallback.
        const episodeIndex =
          video.index !== undefined && Number.isInteger(video.index) && video.index >= 0
            ? video.index + 1
            : index + 1;
        return {
          index: episodeIndex,
          label: formatEpisodeLabel(episodeIndex, video.lengthSeconds),
          name: video.title,
          detail: video.title,
          totalEpisodeCount: playlist.videoCount ?? playlist.videos?.length,
          externalIds: video.videoId ? { youtubeId: video.videoId } : undefined,
        };
      });
    } catch {
      // The public instance pool is thin — fall through to local yt-dlp.
    }
    return listYoutubeEpisodesViaYtdlp(
      `https://www.youtube.com/playlist?list=${encodeURIComponent(parsed.nativeId)}`,
      context,
    );
  }

  if (parsed.kind === "channel") {
    if (!parsed.nativeId.startsWith("@")) {
      try {
        const channel = await invidiousGetChannelVideos(parsed.nativeId, {
          preferredInstanceUrl: globalYoutubeConfig.invidiousInstanceUrl,
          signal: context.signal,
        });
        const channelVideos = channel.latestVideos ?? channel.videos ?? [];
        return channelVideos.map((video, index) => ({
          index: index + 1,
          label: formatEpisodeLabel(index + 1, video.lengthSeconds),
          name: video.title,
          detail: video.title,
          externalIds: video.videoId ? { youtubeId: video.videoId } : undefined,
        }));
      } catch {
        // The public instance pool is thin — fall through to local yt-dlp.
      }
    }
    const channelUrl = parsed.nativeId.startsWith("@")
      ? `https://www.youtube.com/@${encodeURIComponent(parsed.nativeId.slice(1))}/videos`
      : `https://www.youtube.com/channel/${encodeURIComponent(parsed.nativeId)}/videos`;
    return listYoutubeEpisodesViaYtdlp(channelUrl, context);
  }

  return null;
}

const YTDLP_EPISODE_LIST_LIMIT = 50;

/**
 * Local yt-dlp fallback for playlist/channel episode listing when every
 * Invidious instance is down. `--flat-playlist` keeps it to one fast pass
 * with no media probing.
 */
async function listYoutubeEpisodesViaYtdlp(
  pageUrl: string,
  context: ProviderRuntimeContext,
): Promise<readonly ProviderEpisodeOption[] | null> {
  const lines = await spawnFlatPlaylistLines(YTDLP_EPISODE_LIST_LIMIT, ["--", pageUrl], context);
  if (!lines) return null;
  const episodes: ProviderEpisodeOption[] = [];
  for (const trimmed of lines) {
    try {
      // SAFETY: yt-dlp emits playlist JSON; required identity fields are checked before use.
      const entry = JSON.parse(trimmed) as { id?: string; title?: string; duration?: number };
      if (!entry.id || !entry.title) continue;
      const index = episodes.length + 1;
      episodes.push({
        index,
        label: formatEpisodeLabel(index, entry.duration),
        name: entry.title,
        detail: entry.title,
        externalIds: { youtubeId: entry.id },
      });
    } catch {
      // skip malformed line
    }
  }
  return episodes;
}

async function loadYtDlpVideoInfo(
  videoId: string,
  watchUrl: string,
  context: ProviderRuntimeContext,
): Promise<YoutubeVideoMetadata | null> {
  const service = globalYoutubeConfig.metadataService;
  if (!service) return null;

  return service.getOrFetch(videoId, watchUrl, { signal: context.signal });
}

async function resolveYoutube(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
): Promise<ProviderResolveResult> {
  if (input.mediaKind !== "video" && input.mediaKind !== "movie") {
    return createExhaustedResult(input, context, YOUTUBE_PROVIDER_ID, {
      code: "unsupported-title",
      message: "YouTube provider only supports video playback",
      retryable: false,
    });
  }

  const parsed = parseYoutubeCatalogId(input.title.id);
  let videoId = parsed.kind === "video" ? parsed.nativeId : input.title.externalIds?.youtubeId;
  if (!videoId && input.episode?.episode !== undefined) {
    const episodeIndex = input.episode.episode;
    const episodes = await listYoutubeEpisodes(
      {
        title: input.title,
      },
      context,
    );
    const selected = episodes?.find((entry) => entry.index === episodeIndex);
    videoId = selected?.externalIds?.youtubeId;
  }

  if (!videoId) {
    return createExhaustedResult(input, context, YOUTUBE_PROVIDER_ID, {
      code: "missing-input",
      message: "YouTube video id is missing",
      retryable: false,
    });
  }

  if (!Bun.which("yt-dlp", { PATH: process.env.PATH })) {
    return createExhaustedResult(input, context, YOUTUBE_PROVIDER_ID, {
      code: "yt-dlp-missing",
      message: "yt-dlp is required for YouTube playback. Install yt-dlp and retry.",
      retryable: false,
    });
  }

  const startedAt = context.now();
  const events: ProviderTraceEvent[] = [];
  const failures: ProviderFailure[] = [];
  const watchUrl = buildYoutubeWatchUrl(videoId);
  const cachePolicy = createProviderCachePolicy({
    providerId: YOUTUBE_PROVIDER_ID,
    title: input.title,
    episode: input.episode,
    subtitleLanguage: input.preferredSubtitleLanguage,
    qualityPreference: input.qualityPreference,
  });

  emitTraceEvent(events, context, {
    type: "provider:start",
    providerId: YOUTUBE_PROVIDER_ID,
    message: "Resolving YouTube watch URL",
  });

  try {
    let ytInfo: YoutubeVideoMetadata | null = null;
    let metadataUnavailable = false;
    try {
      ytInfo = await loadYtDlpVideoInfo(videoId, watchUrl, context);
      // A null result (no metadata service configured, or nothing cached and no
      // fetch) is not a failure, but the quality ladder, duration and subtitles
      // are still unverified — mark it so the streams do not claim otherwise.
      if (!ytInfo) metadataUnavailable = true;
    } catch (error) {
      const classified = classifyYoutubeMetadataFailure(error);
      const failure: ProviderFailure = {
        providerId: YOUTUBE_PROVIDER_ID,
        code: classified.code,
        message: classified.message,
        retryable: !classified.terminal,
        at: context.now(),
      };
      failures.push(failure);
      emitTraceEvent(events, context, {
        type: "source:failed",
        providerId: YOUTUBE_PROVIDER_ID,
        sourceId: `source:${YOUTUBE_PROVIDER_ID}:metadata`,
        message: classified.message,
        attributes: { code: classified.code, terminal: classified.terminal },
      });
      // YouTube said no. Returning a "resolved" watch URL here is what sent
      // private, deleted, members-only and geo-blocked videos into mpv to die
      // with no diagnosis; fail closed so the reason reaches the shell.
      if (classified.terminal) {
        return createExhaustedResult(input, context, YOUTUBE_PROVIDER_ID, failure, {
          cachePolicy,
          events,
          failures,
          startedAt,
        });
      }
      metadataUnavailable = true;
    }

    const liveStatus = mapYtDlpLiveStatus(ytInfo?.isLive, ytInfo?.liveStatus);
    if (liveStatus === "upcoming") {
      return createExhaustedResult(input, context, YOUTUBE_PROVIDER_ID, {
        code: "unsupported-title",
        message: "This YouTube premiere has not started yet",
        retryable: false,
      });
    }

    const isLive = liveStatus === "live" || ytInfo?.isLive === true;

    const mappedFormats = ytInfo?.qualities ?? [];
    // Without metadata the ladder is unknown, but the ceiling is still known.
    // Falling back to a bare "best" here dropped the user's cap entirely and
    // asked yt-dlp for the highest rendition available.
    const fallbackLabel =
      input.qualityPreference && input.qualityPreference !== "best"
        ? input.qualityPreference
        : "best";
    const qualityLabels: readonly YoutubeVideoQuality[] =
      mappedFormats.length > 0
        ? mappedFormats
        : [
            {
              label: fallbackLabel,
              rank: youtubeQualityHeight(fallbackLabel) ?? 0,
              formatId: fallbackLabel,
            },
          ];
    const selectedQuality = selectYoutubeQuality(qualityLabels, input.qualityPreference);

    // One source per player client. Clients fail independently — one answers 403 on
    // media URLs while another plays the same video — and which one works rotates
    // without notice. Naming them separately lets the existing startup source
    // failover walk them, so a 403 retries the next client instead of ending
    // playback. A single configured client stays a single source.
    const playerClients = parseYoutubePlayerClients(globalYoutubeConfig.extractorArgs);
    const lanes =
      playerClients.length > 0
        ? playerClients.map((client, index) => ({
            client,
            sourceId: `source:${YOUTUBE_PROVIDER_ID}:${client}`,
            label:
              index === 0
                ? "YouTube · primary connection"
                : `YouTube · fallback connection ${index}`,
            extractorArgs: withYoutubePlayerClient(globalYoutubeConfig.extractorArgs, client),
          }))
        : [
            {
              client: null,
              sourceId: `source:${YOUTUBE_PROVIDER_ID}:youtube`,
              label: "YouTube",
              extractorArgs: globalYoutubeConfig.extractorArgs,
            },
          ];

    const streamId = (formatId: string, client: string | null) =>
      client
        ? `stream:${YOUTUBE_PROVIDER_ID}:${videoId}:${client}:${formatId}`
        : `stream:${YOUTUBE_PROVIDER_ID}:${videoId}:${formatId}`;

    const audioLangs = ytInfo?.audioLanguages;
    const requestedAudioRaw = input.preferredAudioLanguage?.trim().toLowerCase();
    const explicitAudio = normalizeYoutubeAudioLanguage(input.preferredAudioLanguage);
    // On multi-audio videos, "original" (or unset) must actively prefer the
    // creator's original track rather than letting `ba` pick an arbitrary dub.
    const preferredAudio =
      explicitAudio ??
      ((!requestedAudioRaw || requestedAudioRaw === "original") &&
      (audioLangs?.length ?? 0) > 1 &&
      ytInfo?.originalAudioLanguage
        ? ytInfo.originalAudioLanguage
        : undefined);
    const audioOnly = globalYoutubeConfig.audioOnly === true;
    const audioEntry: YoutubeVideoQuality = {
      label: "Audio only",
      rank: 0,
      formatId: "audio",
      hasAudio: true,
    };
    const preparedQualities = audioOnly
      ? [
          {
            entry: audioEntry,
            variantId: `variant:${YOUTUBE_PROVIDER_ID}:audio`,
            ytdlFormat: buildAudioOnlyYtdlFormatSelector(preferredAudio),
            audioLanguages: audioLangs,
          },
        ]
      : qualityLabels.map((entry) => ({
          entry,
          variantId: `variant:${YOUTUBE_PROVIDER_ID}:${entry.formatId}`,
          ytdlFormat:
            mappedFormats.length > 0
              ? buildExactYtdlFormatSelector(entry.formatId, entry.hasAudio, preferredAudio)
              : isLive
                ? defaultYtdlPlaybackFormat(preferredAudio)
                : buildYtdlFormatSelector(entry.label, preferredAudio),
          audioLanguages:
            entry.hasAudio === true
              ? entry.language
                ? [entry.language]
                : audioLangs?.length === 1
                  ? audioLangs
                  : undefined
              : audioLangs,
        }));

    const streams: StreamCandidate[] = lanes.flatMap((lane, laneIndex) =>
      preparedQualities.map(({ entry, variantId, ytdlFormat, audioLanguages }) => ({
        id: streamId(entry.formatId, lane.client),
        providerId: YOUTUBE_PROVIDER_ID,
        sourceId: lane.sourceId,
        variantId,
        url: watchUrl,
        protocol: "youtube" as const,
        container: "unknown" as const,
        qualityLabel: entry.label,
        qualityRank: entry.rank,
        dynamicRange: entry.dynamicRange,
        audioLanguages,
        requiresYtdl: true,
        headers: {},
        // Later lanes are fallbacks, so rank them below the first.
        confidence: (ytInfo ? 0.95 : 0.85) - laneIndex * 0.05,
        cachePolicy,
        metadata: {
          ytdlFormat,
          formatId: mappedFormats.length > 0 && !audioOnly ? entry.formatId : undefined,
          // Read back by the player so each lane asks yt-dlp for its own client
          // rather than the global default.
          extractorArgs: lane.extractorArgs,
          playerClient: lane.client,
          videoId,
          durationSeconds: ytInfo?.durationSeconds,
          isLive,
          liveStatus,
          audioOnly,
          originalAudioLanguage: ytInfo?.originalAudioLanguage,
          ...(ytInfo?.chapters?.length ? { chapters: ytInfo.chapters } : undefined),
          // Read back by diagnostics: a resolve that ran without metadata has an
          // unverified quality ladder, so a wrong rendition is explainable.
          metadataUnavailable,
        },
      })),
    );

    const primaryLane = lanes[0];
    const selectedStreamId = streamId(
      audioOnly ? "audio" : (selectedQuality?.formatId ?? "best"),
      primaryLane?.client ?? null,
    );

    // One variant per quality, listing that quality's stream in every lane so the
    // failover order is preserved when a viewer picks a specific quality.
    const variants: ProviderVariantCandidate[] = preparedQualities.map(
      ({ entry, variantId, audioLanguages }) => ({
        id: variantId,
        providerId: YOUTUBE_PROVIDER_ID,
        sourceId: primaryLane?.sourceId ?? `source:${YOUTUBE_PROVIDER_ID}:youtube`,
        qualityLabel: entry.label,
        qualityRank: entry.rank,
        audioLanguages,
        protocol: "youtube",
        streamIds: lanes.map((lane) => streamId(entry.formatId, lane.client)),
        confidence: 0.9,
      }),
    );

    const subtitles: SubtitleCandidate[] = mapYoutubeMetadataSubtitles(
      ytInfo,
      cachePolicy,
      input.preferredSubtitleLanguage,
    );

    const endedAt = context.now();
    emitTraceEvent(events, context, {
      type: "provider:success",
      providerId: YOUTUBE_PROVIDER_ID,
      message: "Resolved YouTube watch URL for mpv ytdl playback",
    });

    return {
      status: "resolved",
      providerId: YOUTUBE_PROVIDER_ID,
      selectedStreamId,
      sources: lanes.map((lane, laneIndex) => ({
        id: lane.sourceId,
        providerId: YOUTUBE_PROVIDER_ID,
        kind: "provider-api" as const,
        label: lane.label,
        host: "youtube.com",
        status: laneIndex === 0 ? ("selected" as const) : ("available" as const),
        confidence: 0.95 - laneIndex * 0.05,
        requiresRuntime: "direct-http" as const,
        cachePolicy,
        metadata: {
          sourceDetail: `Extractor connection method${lane.client ? ` (${lane.client})` : ""}; same video. Format availability can differ; playback is checked by mpv.`,
        },
      })),
      streams,
      variants: variants.length > 0 ? variants : undefined,
      subtitles,
      cachePolicy,
      trace: createResolveTrace({
        title: input.title,
        episode: input.episode,
        providerId: YOUTUBE_PROVIDER_ID,
        streamId: selectedStreamId,
        cacheHit: false,
        runtime: "direct-http",
        startedAt,
        endedAt,
        steps: [
          createTraceStep("provider", "Resolved YouTube watch URL", {
            providerId: YOUTUBE_PROVIDER_ID,
            attributes: {
              videoId,
              qualityCount: streams.length,
              selectedQuality: selectedQuality?.label ?? "best",
            },
          }),
        ],
        events,
        failures,
      }),
      failures,
      healthDelta: {
        providerId: YOUTUBE_PROVIDER_ID,
        outcome: "success",
        at: endedAt,
      },
    };
  } catch (error) {
    if (context.signal?.aborted) {
      return createExhaustedResult(input, context, YOUTUBE_PROVIDER_ID, {
        code: "cancelled",
        message: "YouTube resolution cancelled",
        retryable: false,
      });
    }
    return createExhaustedResult(input, context, YOUTUBE_PROVIDER_ID, {
      code: "network-error",
      message: error instanceof Error ? error.message : "YouTube resolve failed",
      retryable: true,
    });
  }
}

function mapYoutubeMetadataSubtitles(
  info: YoutubeVideoMetadata | null,
  cachePolicy: StreamCandidate["cachePolicy"],
  subtitlePreference: string | undefined,
): SubtitleCandidate[] {
  if (!info) return [];
  const subtitles: SubtitleCandidate[] = [];
  // Bounded at resolve time, not in the cached metadata: the full inventory stays
  // cached so changing the language preference does not require a re-fetch.
  for (const track of boundYoutubeSubtitleTracks(info.subtitles, subtitlePreference)) {
    if (!track.url) continue;
    subtitles.push({
      id: `subtitle:${YOUTUBE_PROVIDER_ID}:${track.language}:${track.ext ?? "vtt"}`,
      providerId: YOUTUBE_PROVIDER_ID,
      url: track.url,
      language: track.language,
      label: track.language,
      format: track.ext === "vtt" ? "vtt" : track.ext === "srt" ? "srt" : "unknown",
      source: track.source === "manual" ? "provider" : "embedded",
      confidence: 0.8,
      cachePolicy,
    });
  }
  return subtitles;
}

export const youtubeProviderModule: CoreProviderModule = {
  providerId: YOUTUBE_PROVIDER_ID,
  manifest: youtubeManifest,
  search: searchYoutube,
  listEpisodes: listYoutubeEpisodes,
  resolve: resolveYoutube,
};
