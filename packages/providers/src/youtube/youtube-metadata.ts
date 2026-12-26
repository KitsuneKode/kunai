import type { VideoDynamicRange } from "@kunai/types";

// Bumped for direct media URLs, paired audio tracks, headers and `expire` timestamps; older cache rows must refetch.
export const YOUTUBE_METADATA_SCHEMA_VERSION = 6 as const;

export type YoutubeDirectMedia = {
  readonly url: string;
  readonly audioUrl?: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly expiresAt?: number;
};

export type YoutubeVideoQuality = {
  readonly label: string;
  readonly rank: number;
  readonly formatId: string;
  readonly hasAudio?: boolean;
  readonly language?: string;
  readonly dynamicRange?: VideoDynamicRange;
  readonly url?: string;
  readonly protocol?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly expiresAt?: number;
};

export type YoutubeVideoAudioTrack = {
  readonly formatId: string;
  readonly url: string;
  readonly protocol?: string;
  readonly acodec?: string;
  readonly abr?: number;
  readonly tbr?: number;
  readonly language?: string;
  readonly languagePreference?: number;
  readonly isOriginal?: boolean;
  readonly headers?: Readonly<Record<string, string>>;
  readonly expiresAt?: number;
};

export type YoutubeVideoChapter = {
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly title: string;
};

export type YoutubeVideoSubtitle = {
  readonly language: string;
  readonly ext?: string;
  readonly url: string;
  readonly source: "manual" | "auto";
};

export type YoutubeVideoMetadata = {
  readonly schemaVersion: typeof YOUTUBE_METADATA_SCHEMA_VERSION;
  readonly videoId: string;
  readonly title?: string;
  readonly durationSeconds?: number;
  readonly thumbnail?: string;
  readonly uploader?: string;
  readonly channelId?: string;
  readonly viewCount?: number;
  readonly uploadDate?: string;
  readonly publishedAt?: string;
  readonly isLive?: boolean;
  readonly liveStatus?: string;
  readonly qualities: readonly YoutubeVideoQuality[];
  readonly audioTracks?: readonly YoutubeVideoAudioTrack[];
  readonly audioLanguages?: readonly string[];
  readonly originalAudioLanguage?: string;
  readonly chapters?: readonly YoutubeVideoChapter[];
  readonly subtitles: readonly YoutubeVideoSubtitle[];
};

export type YoutubeMetadataCachePort = {
  readonly get: (videoId: string) => YoutubeVideoMetadata | null | undefined;
  readonly set: (videoId: string, metadata: YoutubeVideoMetadata) => void;
  readonly delete?: (videoId: string) => void;
};

export type YoutubeMetadataService = {
  readonly get: (videoId: string) => YoutubeVideoMetadata | null;
  readonly getOrFetch: (
    videoId: string,
    watchUrl: string,
    options?: { readonly signal?: AbortSignal; readonly skipIfRateLimited?: boolean },
  ) => Promise<YoutubeVideoMetadata | null>;
  readonly invalidate?: (videoId: string) => void;
  readonly getRateLimitRemainingMs?: () => number;
};
