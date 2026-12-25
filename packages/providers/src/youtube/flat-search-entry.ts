import type { ProviderSearchResult, YouTubeLiveStatus, YouTubeResultKind } from "@kunai/types";

import {
  toYoutubeChannelCatalogId,
  toYoutubePlaylistCatalogId,
  toYoutubeVideoCatalogId,
  youtubeThumbnailUrl,
} from "./ids";
import { parseUploadDate } from "./metadata-normalize";

/** One line of yt-dlp's flat results page. */
type FlatSearchEntry = {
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

/** A video, channel or playlist from a results page, or null for a line without a title. */
export function mapFlatSearchEntry(
  entry: FlatSearchEntry,
  requestedKind: YouTubeResultKind | undefined,
): ProviderSearchResult | null {
  if (!entry.id || !entry.title) return null;
  const entryUrl = entry.url ?? entry.webpage_url ?? entry.original_url ?? "";
  const flatThumb = entry.thumbnail ?? entry.thumbnails?.[entry.thumbnails.length - 1]?.url;
  if (
    requestedKind === "channel" ||
    /^UC[\w-]{20,}$/.test(entry.id) ||
    /\/(?:channel\/|@)/i.test(entryUrl)
  ) {
    const channelId = entry.channel_id ?? entry.id;
    return {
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
      ...(flatThumb ? { artwork: { thumbnailUrl: flatThumb, posterUrl: flatThumb } } : undefined),
    };
  }
  if (requestedKind === "playlist" || /\/playlist\?list=/i.test(entryUrl)) {
    return {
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
      ...(flatThumb ? { artwork: { thumbnailUrl: flatThumb, posterUrl: flatThumb } } : undefined),
    };
  }
  // `--flat-playlist` returns `thumbnail: null` on every entry (the images live
  // in a `thumbnails[]` array it does not flatten), so without this fallback the
  // whole yt-dlp search lane renders with empty posters.
  const poster = flatThumb ?? youtubeThumbnailUrl(entry.id);
  return {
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
  };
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
