import { setBoundedMapEntry } from "@kunai/core";

import {
  earliestYoutubeMetadataExpiryMs,
  isYoutubeMetadataDirectMediaFresh,
  YOUTUBE_DIRECT_URL_EXPIRY_MARGIN_MS,
} from "./direct-media";
import { classifyYoutubeMetadataFailure } from "./metadata-failure";
import { normalizeYtDlpVideoInfo } from "./metadata-normalize";
import {
  createYoutubeRateLimitBackoff,
  type YoutubeRateLimitBackoff,
  type YoutubeRateLimitBackoffOptions,
} from "./rate-limit-backoff";
import type {
  YoutubeMetadataCachePort,
  YoutubeMetadataService,
  YoutubeVideoMetadata,
} from "./youtube-metadata";
import { extractYtDlpVideoInfo, type YtDlpExtractOptions } from "./yt-dlp-metadata";

const MAX_MEMORY_CACHE_ENTRIES = 64;
export const YOUTUBE_METADATA_TTL_MS = 15 * 60 * 1000;

export type YoutubeMetadataJoiner = (
  videoId: string,
  work: (signal: AbortSignal) => Promise<YoutubeVideoMetadata | null>,
  signal?: AbortSignal,
) => Promise<YoutubeVideoMetadata | null>;

export type CreateYoutubeMetadataServiceOptions = {
  readonly now?: () => number;
  readonly cache?: YoutubeMetadataCachePort;
  readonly extractOptions?: Omit<YtDlpExtractOptions, "signal">;
  readonly extract?: typeof extractYtDlpVideoInfo;
  /**
   * The extractor args are Kunai's own quick choice of clients, not the user's:
   * when those clients are refused, ask once more and let yt-dlp choose.
   */
  readonly retryWithYtDlpClients?: boolean;
  readonly rateLimitBackoff?: YoutubeRateLimitBackoff;
  readonly rateLimitBackoffOptions?: YoutubeRateLimitBackoffOptions;
  /** Optional keyed joiner so concurrent callers for one videoId share one yt-dlp lookup. */
  readonly join?: YoutubeMetadataJoiner;
};

function effectiveCacheExpiryMs(metadata: YoutubeVideoMetadata, nowMs: number): number {
  const defaultExpiry = nowMs + YOUTUBE_METADATA_TTL_MS;
  const earliestUrl = earliestYoutubeMetadataExpiryMs(metadata);
  if (earliestUrl === undefined) return defaultExpiry;
  return Math.min(
    defaultExpiry,
    Math.max(nowMs, earliestUrl - YOUTUBE_DIRECT_URL_EXPIRY_MARGIN_MS),
  );
}

export function createYoutubeMetadataService(
  options: CreateYoutubeMetadataServiceOptions,
): YoutubeMetadataService {
  const extract = options.extract ?? extractYtDlpVideoInfo;
  const now = options.now ?? Date.now;
  const backoff =
    options.rateLimitBackoff ??
    createYoutubeRateLimitBackoff({
      now,
      ...options.rateLimitBackoffOptions,
    });
  const memoryCache = options.cache
    ? null
    : new Map<string, { value: YoutubeVideoMetadata; expires: number }>();

  function get(videoId: string): YoutubeVideoMetadata | null {
    const nowMs = now();
    if (options.cache) {
      const value = options.cache.get(videoId) ?? null;
      if (!value) return null;
      if (!isYoutubeMetadataDirectMediaFresh(value, nowMs)) {
        options.cache.delete?.(videoId);
        return null;
      }
      return value;
    }
    const entry = memoryCache?.get(videoId);
    if (!entry) return null;
    if (entry.expires > nowMs && isYoutubeMetadataDirectMediaFresh(entry.value, nowMs)) {
      return entry.value;
    }
    memoryCache?.delete(videoId);
    return null;
  }

  function invalidate(videoId: string): void {
    options.cache?.delete?.(videoId);
    memoryCache?.delete(videoId);
  }

  async function ask(watchUrl: string, signal?: AbortSignal) {
    try {
      return await extract(watchUrl, { ...options.extractOptions, signal });
    } catch (error) {
      if (!options.retryWithYtDlpClients || signal?.aborted) throw error;
      if (!classifyYoutubeMetadataFailure(error).clientMayMatter) throw error;
      return await extract(watchUrl, {
        ...options.extractOptions,
        extractorArgs: undefined,
        signal,
      });
    }
  }

  async function fetchFresh(
    videoId: string,
    watchUrl: string,
    signal?: AbortSignal,
  ): Promise<YoutubeVideoMetadata | null> {
    try {
      await backoff.waitIfNeeded(signal);
      const raw = await ask(watchUrl, signal);
      backoff.recordSuccess();
      const normalized = normalizeYtDlpVideoInfo(raw, videoId);
      const nowMs = now();
      const cacheable = !normalized.isLive && normalized.liveStatus !== "is_upcoming";
      if (cacheable) {
        if (options.cache) {
          options.cache.set(videoId, normalized);
        } else if (memoryCache) {
          const expires = effectiveCacheExpiryMs(normalized, nowMs);
          if (expires > nowMs) {
            setBoundedMapEntry(
              memoryCache,
              videoId,
              { value: normalized, expires },
              MAX_MEMORY_CACHE_ENTRIES,
            );
          }
        }
      }
      return normalized;
    } catch (error) {
      if (!signal?.aborted && classifyYoutubeMetadataFailure(error).code === "rate-limited") {
        backoff.recordRateLimit();
      }
      throw error;
    }
  }

  return {
    get,
    invalidate,
    getRateLimitRemainingMs: () => backoff.remainingMs(),
    async getOrFetch(
      videoId: string,
      watchUrl: string,
      fetchOptions: { readonly signal?: AbortSignal; readonly skipIfRateLimited?: boolean } = {},
    ): Promise<YoutubeVideoMetadata | null> {
      const cached = get(videoId);
      if (cached) return cached;
      if (fetchOptions.skipIfRateLimited && backoff.remainingMs() > 0) return null;
      if (options.join) {
        return options.join(
          videoId,
          (upstream) => fetchFresh(videoId, watchUrl, upstream),
          fetchOptions.signal,
        );
      }
      return fetchFresh(videoId, watchUrl, fetchOptions.signal);
    },
  };
}
