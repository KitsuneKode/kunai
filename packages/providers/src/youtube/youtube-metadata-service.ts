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

export type CreateYoutubeMetadataServiceOptions = {
  readonly now?: () => number;
  readonly cache?: YoutubeMetadataCachePort;
  readonly extractOptions?: Omit<YtDlpExtractOptions, "signal">;
  readonly extract?: typeof extractYtDlpVideoInfo;
  readonly rateLimitBackoff?: YoutubeRateLimitBackoff;
  readonly rateLimitBackoffOptions?: YoutubeRateLimitBackoffOptions;
};

type InFlightEntry = {
  readonly controller: AbortController;
  readonly promise: Promise<YoutubeVideoMetadata | null>;
  waiters: number;
};

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException("The operation was aborted.", "AbortError");
}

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
  const inFlight = new Map<string, InFlightEntry>();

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

  function joinInFlight(
    videoId: string,
    watchUrl: string,
    signal?: AbortSignal,
  ): Promise<YoutubeVideoMetadata | null> {
    if (signal?.aborted) return Promise.reject(abortError(signal));

    let entry = inFlight.get(videoId);
    if (!entry || entry.controller.signal.aborted) {
      const controller = new AbortController();
      const promise = (async (): Promise<YoutubeVideoMetadata | null> => {
        try {
          await backoff.waitIfNeeded(controller.signal);
          const raw = await extract(watchUrl, {
            ...options.extractOptions,
            signal: controller.signal,
          });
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
          if (!controller.signal.aborted) {
            if (classifyYoutubeMetadataFailure(error).code === "rate-limited") {
              backoff.recordRateLimit();
            }
          }
          throw error;
        } finally {
          if (inFlight.get(videoId) === entry) {
            inFlight.delete(videoId);
          }
        }
      })();
      entry = { controller, promise, waiters: 0 };
      inFlight.set(videoId, entry);
    }

    const active = entry;
    active.waiters += 1;
    return new Promise<YoutubeVideoMetadata | null>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        signal?.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        active.waiters = Math.max(0, active.waiters - 1);
        if (active.waiters === 0) {
          if (inFlight.get(videoId) === active) inFlight.delete(videoId);
          active.controller.abort(signal?.reason);
        }
        reject(
          signal
            ? abortError(signal)
            : new DOMException("The operation was aborted.", "AbortError"),
        );
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      void active.promise.then(
        (value) => {
          if (settled) return undefined;
          settled = true;
          cleanup();
          active.waiters = Math.max(0, active.waiters - 1);
          resolve(value);
          return undefined;
        },
        (error) => {
          if (settled) return undefined;
          settled = true;
          cleanup();
          active.waiters = Math.max(0, active.waiters - 1);
          reject(error);
          return undefined;
        },
      );
    });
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
      return joinInFlight(videoId, watchUrl, fetchOptions.signal);
    },
  };
}
