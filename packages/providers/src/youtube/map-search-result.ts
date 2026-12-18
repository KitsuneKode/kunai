import type { ProviderSearchResult, YouTubeLiveStatus } from "@kunai/types";

import {
  toYoutubeChannelCatalogId,
  toYoutubePlaylistCatalogId,
  toYoutubeVideoCatalogId,
  youtubeThumbnailUrl,
} from "./ids";
import type {
  InvidiousRecommendedVideo,
  InvidiousSearchItem,
  InvidiousSearchVideo,
} from "./invidious-client";
import { extractPipedVideoId, type PipedSearchItem } from "./piped-client";

function normalizeThumbnailUrl(candidate: string | undefined): string | null {
  const url = candidate?.trim();
  if (!url) return null;
  if (/^\/vi(?:_webp)?\/[\w-]{11}\/[\w-]+\.(?:jpg|webp)$/.test(url)) {
    return `https://i.ytimg.com${url}`;
  }
  return /^https:\/\//i.test(url) ? url : null;
}

function pickInvidiousThumbnail(
  thumbnails: InvidiousSearchVideo["videoThumbnails"] | undefined,
): string | null {
  if (!thumbnails?.length) return null;
  const preferred =
    thumbnails.find((thumb) => thumb.quality === "medium") ??
    thumbnails.find((thumb) => thumb.quality === "high") ??
    thumbnails[thumbnails.length - 1];
  return normalizeThumbnailUrl(preferred?.url);
}

export { pickInvidiousThumbnail };

function publishedYearFromEpochSeconds(epochSeconds?: number): string | undefined {
  if (!epochSeconds || !Number.isFinite(epochSeconds)) return undefined;
  return String(new Date(epochSeconds * 1000).getUTCFullYear());
}

function publishedAtFromEpochSeconds(epochSeconds?: number): string | undefined {
  if (!epochSeconds || !Number.isFinite(epochSeconds)) return undefined;
  return new Date(epochSeconds * 1000).toISOString();
}

type LiveStatusSource = {
  readonly liveNow?: boolean;
  readonly liveStatus?: string;
  readonly publishedText?: string;
};

/** `premiere`/`premieres` as whole words — deliberately not `premiered`. */
const UPCOMING_PREMIERE_TEXT = /\bpremieres?\b/;

function mapLiveStatus(item: LiveStatusSource): YouTubeLiveStatus {
  if (item.liveNow) return "live";
  const status = item.liveStatus?.trim().toLowerCase();
  if (status === "live" || status === "is_live") return "live";
  if (status === "upcoming" || status === "is_upcoming") return "upcoming";
  if (status === "post_live" || status === "was_live") return "post_live";
  // Last resort: no structured field, so read the human-readable date line. Tense
  // is the whole signal here — "Premieres in 2 hours" has not started, while
  // "Premiered 2 years ago" is an ordinary video that happens to have begun as a
  // premiere. Matching `premiere` as a substring collapses those two into
  // "upcoming" and puts a years-old video behind a "has not started yet" notice,
  // so the word boundary is load-bearing rather than tidiness.
  const publishedText = item.publishedText?.toLowerCase() ?? "";
  if (
    publishedText.includes("scheduled") ||
    UPCOMING_PREMIERE_TEXT.test(publishedText) ||
    publishedText.includes("upcoming")
  ) {
    return "upcoming";
  }
  if (publishedText.includes("streamed") || publishedText.includes("was live")) {
    return "post_live";
  }
  return "none";
}

function buildInvidiousVideoResult(
  item: {
    readonly videoId: string;
    readonly title: string;
    readonly author?: string;
    readonly authorId?: string;
    readonly description?: string;
    readonly viewCount?: number;
    readonly published?: number;
    readonly publishedText?: string;
    readonly lengthSeconds?: number;
    readonly liveNow?: boolean;
    readonly liveStatus?: string;
    readonly isShort?: boolean;
    readonly url?: string;
    readonly paid?: boolean;
    readonly premium?: boolean;
    readonly videoThumbnails?: InvidiousSearchVideo["videoThumbnails"];
  },
  includeEmptyChannelId: boolean,
): ProviderSearchResult {
  const poster = pickInvidiousThumbnail(item.videoThumbnails) ?? youtubeThumbnailUrl(item.videoId);
  return {
    id: toYoutubeVideoCatalogId(item.videoId),
    type: "movie",
    title: item.title,
    year: publishedYearFromEpochSeconds(item.published),
    overview: item.description ?? "",
    posterPath: poster,
    metadataSource: "Invidious",
    durationSeconds: item.lengthSeconds,
    channelTitle: item.author,
    channelId: item.authorId,
    viewCount: item.viewCount,
    publishedAt: publishedAtFromEpochSeconds(item.published),
    liveStatus: mapLiveStatus(item),
    ...(item.premium !== undefined ? { premium: item.premium } : undefined),
    ...(item.paid !== undefined ? { paid: item.paid } : undefined),
    resultKind: item.isShort === true || /\/shorts\//i.test(item.url ?? "") ? "short" : "video",
    externalIds: {
      youtubeId: item.videoId,
      ...(includeEmptyChannelId || item.authorId ? { youtubeChannelId: item.authorId } : {}),
    },
    artwork: {
      thumbnailUrl: poster,
      posterUrl: poster,
    },
  };
}

export function mapInvidiousSearchItem(item: InvidiousSearchItem): ProviderSearchResult | null {
  if (item.type === "video") {
    return buildInvidiousVideoResult(item, true);
  }

  if (item.type === "playlist") {
    const poster = normalizeThumbnailUrl(item.playlistThumbnail);
    return {
      id: toYoutubePlaylistCatalogId(item.playlistId),
      type: "series",
      title: item.title,
      overview: "",
      posterPath: poster,
      metadataSource: "Invidious",
      episodeCount: item.videoCount,
      channelTitle: item.author,
      channelId: item.authorId,
      resultKind: "playlist",
      externalIds: {
        youtubePlaylistId: item.playlistId,
        youtubeChannelId: item.authorId,
      },
      artwork: {
        posterUrl: poster ?? undefined,
        thumbnailUrl: poster ?? undefined,
      },
    };
  }

  if (item.type === "channel") {
    const channelPoster = pickInvidiousThumbnail(item.authorThumbnails);
    return {
      id: toYoutubeChannelCatalogId(item.authorId),
      type: "series",
      title: item.author,
      overview: item.description ?? "",
      posterPath: channelPoster,
      metadataSource: "Invidious",
      episodeCount: item.videoCount,
      channelTitle: item.author,
      channelId: item.authorId,
      resultKind: "channel",
      externalIds: {
        youtubeChannelId: item.authorId,
      },
      artwork: channelPoster
        ? {
            posterUrl: channelPoster,
            thumbnailUrl: channelPoster,
          }
        : undefined,
    };
  }

  return null;
}

export function mapPipedSearchItem(item: PipedSearchItem): ProviderSearchResult | null {
  const videoId = extractPipedVideoId(item);
  if (!videoId || !item.title) return null;
  const uploadedMs = item.uploaded && item.uploaded > 0 ? item.uploaded : undefined;
  const channelId = extractPipedChannelId(item.uploaderUrl);
  const poster = normalizeThumbnailUrl(item.thumbnail) ?? youtubeThumbnailUrl(videoId);
  return {
    id: toYoutubeVideoCatalogId(videoId),
    type: "movie",
    title: item.title,
    year: uploadedMs ? String(new Date(uploadedMs).getUTCFullYear()) : undefined,
    overview: item.shortDescription ?? "",
    posterPath: poster,
    metadataSource: "Piped",
    durationSeconds: item.duration,
    channelTitle: item.uploaderName,
    channelId: channelId ?? undefined,
    viewCount: item.views,
    publishedAt: uploadedMs ? new Date(uploadedMs).toISOString() : undefined,
    liveStatus: mapLiveStatus({ liveNow: item.isLive === true, liveStatus: item.liveStatus }),
    resultKind: item.isShort || /\/shorts\//i.test(item.url ?? "") ? "short" : "video",
    externalIds: {
      youtubeId: videoId,
      ...(channelId ? { youtubeChannelId: channelId } : {}),
    },
    artwork: {
      posterUrl: poster,
      thumbnailUrl: poster,
    },
  };
}

/** Extract a channel id from Piped `uploaderUrl` paths like `/channel/UCxxx`. */
export function extractPipedChannelId(uploaderUrl: string | undefined): string | null {
  if (!uploaderUrl?.trim()) return null;
  // Only canonical /channel/UC… ids — vanity /c/Name is not an Invidious channel id.
  const match = uploaderUrl.trim().match(/\/channel\/(UC[a-zA-Z0-9_-]+)/);
  return match?.[1] ?? null;
}

function mapNonNull<T>(
  items: readonly T[] | undefined,
  mapper: (item: T) => ProviderSearchResult | null,
): readonly ProviderSearchResult[] {
  const out: ProviderSearchResult[] = [];
  for (const item of items ?? []) {
    const mapped = mapper(item);
    if (mapped) out.push(mapped);
  }
  return out;
}

export function mapInvidiousSearchResults(
  items: readonly InvidiousSearchItem[],
): readonly ProviderSearchResult[] {
  return mapNonNull(items, mapInvidiousSearchItem);
}

/** Map a related/recommended video stub from `/api/v1/videos/{id}`. */
export function mapInvidiousRecommendedVideo(
  item: InvidiousRecommendedVideo,
): ProviderSearchResult | null {
  const videoId = item.videoId?.trim();
  const title = item.title?.trim();
  if (!videoId || !title) return null;
  return buildInvidiousVideoResult({ ...item, videoId, title }, false);
}

export function mapInvidiousRecommendedVideos(
  items: readonly InvidiousRecommendedVideo[] | undefined,
): readonly ProviderSearchResult[] {
  return mapNonNull(items, mapInvidiousRecommendedVideo);
}

/** Trending endpoint returns video objects (same shape as search videos). */
export function mapInvidiousTrendingVideos(
  items: readonly InvidiousSearchVideo[],
): readonly ProviderSearchResult[] {
  return mapNonNull(items, (item) => buildInvidiousVideoResult(item, true));
}

export function mapPipedSearchResults(
  items: readonly PipedSearchItem[] | undefined,
): readonly ProviderSearchResult[] {
  return mapNonNull(items, mapPipedSearchItem);
}
