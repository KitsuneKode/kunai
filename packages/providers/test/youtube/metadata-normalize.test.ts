import { describe, expect, test } from "bun:test";

import {
  normalizeYtDlpVideoInfo,
  parseCachedYoutubeMetadata,
} from "../../src/youtube/metadata-normalize";
import { YOUTUBE_METADATA_SCHEMA_VERSION } from "../../src/youtube/youtube-metadata";

describe("normalizeYtDlpVideoInfo", () => {
  test("maps yt-dlp -J payload into compact current-schema metadata", () => {
    const metadata = normalizeYtDlpVideoInfo(
      {
        id: "dQw4w9WgXcQ",
        title: "Never Gonna Give You Up",
        duration: 212,
        thumbnail: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
        uploader: "Rick Astley",
        channel_id: "UCuAXFkgsw1L7xaCfnd5JJOw",
        view_count: 1_500_000_000,
        upload_date: "20091025",
        formats: [
          { format_id: "18", height: 360, vcodec: "avc1", acodec: "mp4a", tbr: 500 },
          { format_id: "22", height: 720, vcodec: "avc1", acodec: "mp4a", tbr: 2000 },
          { format_id: "137", height: 1080, vcodec: "avc1", acodec: "none", tbr: 5000 },
        ],
        subtitles: {
          en: [{ ext: "vtt", url: "https://example.com/en.vtt" }],
        },
        automatic_captions: {
          en: [{ ext: "vtt", url: "https://example.com/en-auto.vtt" }],
          es: [{ ext: "vtt", url: "https://example.com/es-auto.vtt" }],
        },
      },
      "dQw4w9WgXcQ",
    );

    expect(metadata).toMatchObject({
      schemaVersion: YOUTUBE_METADATA_SCHEMA_VERSION,
      videoId: "dQw4w9WgXcQ",
      title: "Never Gonna Give You Up",
      durationSeconds: 212,
      thumbnail: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
      uploader: "Rick Astley",
      channelId: "UCuAXFkgsw1L7xaCfnd5JJOw",
      viewCount: 1_500_000_000,
      uploadDate: "20091025",
    });
    expect(
      [...metadata.qualities]
        .sort((left, right) => right.rank - left.rank)
        .map((entry) => entry.rank),
    ).toEqual([1080, 720, 360]);
    expect(metadata.subtitles).toHaveLength(2);
    expect(metadata.subtitles.find((track) => track.language === "en")?.source).toBe("manual");
    expect(metadata.subtitles.find((track) => track.language === "es")?.source).toBe("auto");
  });

  test("extracts alternate audio languages from the same yt-dlp payload", () => {
    const metadata = normalizeYtDlpVideoInfo(
      {
        id: "multiAudio1",
        title: "Multi Audio",
        formats: [
          { format_id: "313", width: 3840, height: 2160, vcodec: "vp9", acodec: "none" },
          {
            format_id: "251",
            vcodec: "none",
            acodec: "opus",
            language: "en-US",
            language_preference: 10,
          },
          {
            format_id: "251-1",
            vcodec: "none",
            acodec: "opus",
            language: "es-419",
            language_preference: -1,
          },
        ],
      },
      "multiAudio1",
    );
    expect(metadata.schemaVersion).toBe(YOUTUBE_METADATA_SCHEMA_VERSION);
    expect(metadata.audioLanguages).toEqual(["en", "es"]);
    expect(metadata.originalAudioLanguage).toBe("en");
  });

  test("normalizes valid creator chapters and drops malformed spans", () => {
    const metadata = normalizeYtDlpVideoInfo(
      {
        id: "chap1234567",
        title: "Chapters video",
        chapters: [
          { start_time: 0, end_time: 67, title: "Intro" },
          { start_time: 67, end_time: 162, title: "Main topic" },
          { start_time: 200, end_time: 100, title: "Inverted" },
          { start_time: 300, end_time: 400, title: "   " },
        ],
      },
      "chap1234567",
    );
    expect(metadata.chapters).toEqual([
      { startSeconds: 0, endSeconds: 67, title: "Intro" },
      { startSeconds: 67, endSeconds: 162, title: "Main topic" },
    ]);
  });
});

describe("parseCachedYoutubeMetadata", () => {
  test("returns current-schema payloads without re-normalizing", () => {
    const payload = JSON.stringify({
      schemaVersion: YOUTUBE_METADATA_SCHEMA_VERSION,
      videoId: "abc123",
      title: "Cached title",
      qualities: [],
      subtitles: [],
    });
    expect(parseCachedYoutubeMetadata(payload, "abc123")?.title).toBe("Cached title");
  });

  test("lazy-migrates legacy full yt-dlp blobs", () => {
    const legacy = JSON.stringify({
      id: "abc123",
      title: "Legacy title",
      duration: 42,
      formats: [{ format_id: "18", height: 360, vcodec: "avc1", acodec: "mp4a", tbr: 500 }],
    });
    const migrated = parseCachedYoutubeMetadata(legacy, "abc123");
    expect(migrated?.schemaVersion).toBe(YOUTUBE_METADATA_SCHEMA_VERSION);
    expect(migrated?.title).toBe("Legacy title");
    expect(migrated?.durationSeconds).toBe(42);
  });
});

describe("parseCachedYoutubeMetadata schema drift", () => {
  test("a normalized ladder without exact format ids must refetch rather than pin undefined", () => {
    const broken = JSON.stringify({
      schemaVersion: YOUTUBE_METADATA_SCHEMA_VERSION,
      videoId: "abc123",
      qualities: [{ label: "1080p", rank: 1080 }],
      subtitles: [],
    });
    expect(parseCachedYoutubeMetadata(broken, "abc123")).toBeNull();
  });

  test("a payload from a previous schema version is a cache miss, not a hollow record", () => {
    // Bumping the version for `publishedAt` made every existing entry take the
    // raw-blob path, which reads yt-dlp's snake_case names. A normalized camelCase
    // payload has none of them, so it came back with no duration, no channel and an
    // empty quality ladder — worse than the missing field the bump was meant to fix.
    const stale = JSON.stringify({
      schemaVersion: YOUTUBE_METADATA_SCHEMA_VERSION - 1,
      videoId: "abc123",
      title: "Cached title",
      durationSeconds: 754,
      channelTitle: "Some Channel",
      uploadDate: "20240115",
      qualities: [{ label: "1080p", formatId: "137", rank: 1080 }],
      subtitles: [],
    });

    expect(parseCachedYoutubeMetadata(stale, "abc123")).toBeNull();
  });

  test("a payload from a future schema version is also a cache miss", () => {
    const future = JSON.stringify({
      schemaVersion: YOUTUBE_METADATA_SCHEMA_VERSION + 1,
      videoId: "abc123",
      title: "From a newer build",
      qualities: [],
      subtitles: [],
    });

    expect(parseCachedYoutubeMetadata(future, "abc123")).toBeNull();
  });

  test("a current payload keeps every field it was written with", () => {
    const current = JSON.stringify({
      schemaVersion: YOUTUBE_METADATA_SCHEMA_VERSION,
      videoId: "abc123",
      title: "Cached title",
      durationSeconds: 754,
      publishedAt: "2024-01-15T00:00:00.000Z",
      qualities: [{ label: "1080p", formatId: "137", rank: 1080 }],
      subtitles: [],
    });

    const parsed = parseCachedYoutubeMetadata(current, "abc123");
    expect(parsed?.durationSeconds).toBe(754);
    expect(parsed?.publishedAt).toBe("2024-01-15T00:00:00.000Z");
    expect(parsed?.qualities).toHaveLength(1);
    expect(parsed?.audioLanguages).toBeUndefined();
  });

  test("a current payload with audioLanguages preserves them without refetching", () => {
    const current = JSON.stringify({
      schemaVersion: YOUTUBE_METADATA_SCHEMA_VERSION,
      videoId: "abc123",
      qualities: [{ label: "2160p · VP9 · #313", formatId: "313", rank: 2160, hasAudio: false }],
      audioLanguages: ["en", "es", "ja"],
      subtitles: [],
    });
    expect(parseCachedYoutubeMetadata(current, "abc123")?.audioLanguages).toEqual([
      "en",
      "es",
      "ja",
    ]);
  });
});
