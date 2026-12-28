import { isJsonObject, isJsonString } from "@kunai/types";

import {
  YOUTUBE_METADATA_SCHEMA_VERSION,
  type YoutubeVideoChapter,
  type YoutubeVideoMetadata,
  type YoutubeVideoSubtitle,
} from "./youtube-metadata";
import {
  extractYoutubeAudioLanguages,
  extractYoutubeAudioTracks,
  extractYoutubeOriginalAudioLanguage,
  mapYtDlpFormatsToQualityLabels,
  type YtDlpVideoInfo,
} from "./yt-dlp-metadata";

export function parseUploadDate(info: YtDlpVideoInfo): string | undefined {
  if (typeof info.release_timestamp === "number" && Number.isFinite(info.release_timestamp)) {
    return new Date(info.release_timestamp * 1000).toISOString();
  }
  if (typeof info.timestamp === "number" && Number.isFinite(info.timestamp)) {
    return new Date(info.timestamp * 1000).toISOString();
  }
  if (typeof info.upload_date === "string") {
    const match = info.upload_date.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (match) {
      return `${match[1]}-${match[2]}-${match[3]}T00:00:00.000Z`;
    }
  }
  return undefined;
}

const MAX_YOUTUBE_CHAPTERS = 200;

function normalizeChapters(info: YtDlpVideoInfo): readonly YoutubeVideoChapter[] {
  const out: YoutubeVideoChapter[] = [];
  for (const chapter of info.chapters ?? []) {
    const start = chapter.start_time;
    const end = chapter.end_time;
    const title = chapter.title?.trim();
    if (
      start === undefined ||
      end === undefined ||
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      end <= start ||
      !title
    ) {
      continue;
    }
    out.push({ startSeconds: start, endSeconds: end, title });
    if (out.length >= MAX_YOUTUBE_CHAPTERS) break;
  }
  return out;
}

export function normalizeYtDlpVideoInfo(
  info: YtDlpVideoInfo,
  videoId: string,
): YoutubeVideoMetadata {
  const qualities = mapYtDlpFormatsToQualityLabels(info.formats);
  const audioTracks = extractYoutubeAudioTracks(info.formats);
  const audioLanguages = extractYoutubeAudioLanguages(info.formats, info.language);
  const originalAudioLanguage = extractYoutubeOriginalAudioLanguage(info.formats, info.language);
  const chapters = normalizeChapters(info);
  return {
    schemaVersion: YOUTUBE_METADATA_SCHEMA_VERSION,
    videoId: info.id ?? videoId,
    title: info.title,
    durationSeconds: typeof info.duration === "number" ? info.duration : undefined,
    thumbnail: info.thumbnail,
    uploader: info.uploader,
    channelId: info.channel_id,
    viewCount: typeof info.view_count === "number" ? info.view_count : undefined,
    uploadDate: info.upload_date,
    publishedAt: parseUploadDate(info),
    isLive: info.is_live === true,
    liveStatus: info.live_status,
    qualities,
    ...(audioTracks.length > 0 ? { audioTracks } : undefined),
    ...(audioLanguages.length > 0 ? { audioLanguages } : undefined),
    ...(originalAudioLanguage ? { originalAudioLanguage } : undefined),
    ...(chapters.length > 0 ? { chapters } : undefined),
    subtitles: mapSubtitleTracks(info),
  };
}

export function parseCachedYoutubeMetadata(
  payloadJson: string,
  videoId: string,
): YoutubeVideoMetadata | null {
  try {
    const parsed: unknown = JSON.parse(payloadJson);
    if (!parsed || typeof parsed !== "object") return null;
    if ("schemaVersion" in parsed) {
      // A payload that declares a version at all was written by this normalizer, in
      // camelCase. Running a *stale* one through the raw-blob path below silently
      // strips every field whose key name differs from yt-dlp's -- duration, channel,
      // upload date and the entire quality ladder -- and hands back a hollow record
      // that looks valid. A version we do not recognise is a cache miss, so the
      // caller refetches instead of serving a stripped one until the TTL expires.
      if (parsed.schemaVersion !== YOUTUBE_METADATA_SCHEMA_VERSION) return null;
      if (
        !("qualities" in parsed) ||
        !Array.isArray(parsed.qualities) ||
        !parsed.qualities.every(
          (quality) =>
            isJsonObject(quality) &&
            "formatId" in quality &&
            isJsonString(quality.formatId) &&
            /^[\w.-]+$/.test(quality.formatId),
        )
      )
        return null;
      if ("videoId" in parsed && typeof parsed.videoId === "string") {
        return parsed as YoutubeVideoMetadata;
      }
      return null;
    }
    // No declared version: a raw `yt-dlp -J` blob from before the cache was normalized.
    return normalizeYtDlpVideoInfo(parsed as YtDlpVideoInfo, videoId);
  } catch {
    return null;
  }
}

function mapSubtitleTracks(info: YtDlpVideoInfo): readonly YoutubeVideoSubtitle[] {
  const subtitles: YoutubeVideoSubtitle[] = [];
  const seen = new Set<string>();
  const groups: readonly (readonly ["manual" | "auto", YtDlpVideoInfo["subtitles"]])[] = [
    ["manual", info.subtitles],
    ["auto", info.automatic_captions],
  ];

  for (const [source, bucket] of groups) {
    for (const [language, tracks] of Object.entries(bucket ?? {})) {
      if (seen.has(language)) continue;
      const track = tracks[tracks.length - 1];
      if (!track?.url) continue;
      seen.add(language);
      subtitles.push({ language, ext: track.ext, url: track.url, source });
    }
  }

  return subtitles;
}
