import type { VideoDynamicRange } from "@kunai/types";

// Bumped for chapters, HDR and the original audio language; older cache rows must refetch.
export const YOUTUBE_METADATA_SCHEMA_VERSION = 5 as const;

export type YoutubeVideoQuality = {
  readonly label: string;
  readonly rank: number;
  readonly formatId: string;
  readonly hasAudio?: boolean;
  readonly language?: string;
  readonly dynamicRange?: VideoDynamicRange;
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
  readonly audioLanguages?: readonly string[];
  readonly originalAudioLanguage?: string;
  readonly chapters?: readonly YoutubeVideoChapter[];
  readonly subtitles: readonly YoutubeVideoSubtitle[];
};

export type YoutubeMetadataCachePort = {
  readonly get: (videoId: string) => YoutubeVideoMetadata | null | undefined;
  readonly set: (videoId: string, metadata: YoutubeVideoMetadata) => void;
};

export type YoutubeMetadataService = {
  readonly get: (videoId: string) => YoutubeVideoMetadata | null;
  readonly getOrFetch: (
    videoId: string,
    watchUrl: string,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<YoutubeVideoMetadata | null>;
};
