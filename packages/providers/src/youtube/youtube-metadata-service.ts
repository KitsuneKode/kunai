import { setBoundedMapEntry } from "@kunai/core";

import { normalizeYtDlpVideoInfo } from "./metadata-normalize";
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
};

export function createYoutubeMetadataService(
  options: CreateYoutubeMetadataServiceOptions,
): YoutubeMetadataService {
  const extract = options.extract ?? extractYtDlpVideoInfo;
  const now = options.now ?? Date.now;
  const memoryCache = options.cache
    ? null
    : new Map<string, { value: YoutubeVideoMetadata; expires: number }>();
  function get(videoId: string): YoutubeVideoMetadata | null {
    if (options.cache) return options.cache.get(videoId) ?? null;
    const entry = memoryCache?.get(videoId);
    if (!entry) return null;
    if (entry.expires > now()) return entry.value;
    memoryCache?.delete(videoId);
    return null;
  }
  return {
    get,
    async getOrFetch(
      videoId: string,
      watchUrl: string,
      fetchOptions: { readonly signal?: AbortSignal } = {},
    ): Promise<YoutubeVideoMetadata | null> {
      const cached = get(videoId);
      if (cached) return cached;

      const raw = await extract(watchUrl, {
        ...options.extractOptions,
        signal: fetchOptions.signal,
      });
      const normalized = normalizeYtDlpVideoInfo(raw, videoId);
      if (options.cache) {
        options.cache.set(videoId, normalized);
      } else if (memoryCache && !normalized.isLive && normalized.liveStatus !== "is_upcoming") {
        setBoundedMapEntry(
          memoryCache,
          videoId,
          { value: normalized, expires: now() + YOUTUBE_METADATA_TTL_MS },
          MAX_MEMORY_CACHE_ENTRIES,
        );
      }
      return normalized;
    },
  };
}
