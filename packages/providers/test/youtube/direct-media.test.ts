import { describe, expect, test } from "bun:test";

import {
  buildDirectYoutubeMediaForQuality,
  earliestYoutubeMetadataExpiryMs,
  isYoutubeDirectUrlFresh,
  normalizeYtDlpVideoInfo,
  parseYoutubeUrlExpiryMs,
  sanitizeYoutubeMediaHeaders,
  selectYoutubeDirectAudioTrack,
  YOUTUBE_DIRECT_URL_EXPIRY_MARGIN_MS,
} from "@kunai/providers/youtube";

const FUTURE_EXPIRE_SEC = 1_900_000_000;
const FUTURE_NOW_MS = (FUTURE_EXPIRE_SEC - 3_600) * 1000;

describe("youtube direct media extraction", () => {
  test("parses expire from both query string and HLS manifest path", () => {
    expect(
      parseYoutubeUrlExpiryMs(
        `https://rr2---sn-a.googlevideo.com/videoplayback?expire=${FUTURE_EXPIRE_SEC}&itag=137`,
      ),
    ).toBe(FUTURE_EXPIRE_SEC * 1000);
    expect(
      parseYoutubeUrlExpiryMs(
        `https://manifest.googlevideo.com/api/manifest/hls_playlist/expire/${FUTURE_EXPIRE_SEC}/itag/270/playlist/index.m3u8`,
      ),
    ).toBe(FUTURE_EXPIRE_SEC * 1000);
    expect(parseYoutubeUrlExpiryMs("https://example.com/no-expire.mp4")).toBeUndefined();
    expect(
      parseYoutubeUrlExpiryMs("http://insecure.example/video?expire=1900000000"),
    ).toBeUndefined();
  });

  test("enforces expiry margin on direct URLs", () => {
    const expiresAt = FUTURE_EXPIRE_SEC * 1000;
    expect(
      isYoutubeDirectUrlFresh(expiresAt, expiresAt - YOUTUBE_DIRECT_URL_EXPIRY_MARGIN_MS - 1),
    ).toBe(true);
    expect(
      isYoutubeDirectUrlFresh(expiresAt, expiresAt - YOUTUBE_DIRECT_URL_EXPIRY_MARGIN_MS),
    ).toBe(false);
    expect(isYoutubeDirectUrlFresh(expiresAt, expiresAt + 10_000)).toBe(false);
    expect(isYoutubeDirectUrlFresh(undefined, FUTURE_NOW_MS)).toBe(true);
  });

  test("sanitizes headers while keeping User-Agent and dropping comma-bearing Accept headers", () => {
    const clean = sanitizeYoutubeMediaHeaders({
      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36",
      Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
      "Accept-Language": "en-us,en;q=0.5",
      "Sec-Fetch-Mode": "navigate",
      Referer: "https://www.youtube.com/",
    });
    expect(clean).toEqual({
      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36",
      "Sec-Fetch-Mode": "navigate",
      Referer: "https://www.youtube.com/",
    });
  });

  test("pairs video quality with matching original or dubbed audio and respects expiry", () => {
    const metadata = normalizeYtDlpVideoInfo(
      {
        id: "vid12345678",
        title: "4K HDR Multi-Audio",
        formats: [
          {
            format_id: "337",
            width: 3840,
            height: 2160,
            vcodec: "vp09.02.51",
            acodec: "none",
            dynamic_range: "HDR10",
            protocol: "https",
            url: `https://rr1---sn-a.googlevideo.com/videoplayback?expire=${FUTURE_EXPIRE_SEC}&itag=337`,
            http_headers: { "User-Agent": "UA-V" },
          },
          {
            format_id: "251",
            vcodec: "none",
            acodec: "opus",
            abr: 160,
            language: "en-US",
            language_preference: 10,
            format_note: "original",
            protocol: "https",
            url: `https://rr1---sn-a.googlevideo.com/videoplayback?expire=${FUTURE_EXPIRE_SEC - 100}&itag=251`,
            http_headers: { "User-Agent": "UA-A" },
          },
          {
            format_id: "251-drc",
            vcodec: "none",
            acodec: "opus",
            abr: 160,
            language: "en-US",
            language_preference: 10,
            protocol: "https",
            url: `https://rr1---sn-a.googlevideo.com/videoplayback?expire=${FUTURE_EXPIRE_SEC}&itag=251-drc`,
          },
          {
            format_id: "251-es",
            vcodec: "none",
            acodec: "opus",
            abr: 128,
            language: "es-419",
            language_preference: -1,
            protocol: "https",
            url: `https://rr1---sn-a.googlevideo.com/videoplayback?expire=${FUTURE_EXPIRE_SEC}&itag=251-es`,
          },
        ],
      },
      "vid12345678",
    );

    const quality4k = metadata.qualities[0];
    if (!quality4k) throw new Error("Expected 4K quality entry");
    expect(quality4k.dynamicRange).toBe("hdr10");
    expect(earliestYoutubeMetadataExpiryMs(metadata)).toBe((FUTURE_EXPIRE_SEC - 100) * 1000);

    // Original audio chosen by default (non-DRC 251 beats 251-drc)
    const directOrig = buildDirectYoutubeMediaForQuality({
      quality: quality4k,
      audioTracks: metadata.audioTracks,
      preferredAudioLanguage: "en",
      now: FUTURE_NOW_MS,
    });
    expect(directOrig?.url).toContain("itag=337");
    expect(directOrig?.audioUrl).toContain("itag=251");
    expect(directOrig?.audioUrl).not.toContain("251-drc");
    expect(directOrig?.expiresAt).toBe((FUTURE_EXPIRE_SEC - 100) * 1000);
    expect(directOrig?.headers["User-Agent"]).toBe("UA-V");

    // Dubbed Spanish track selected when requested
    const directEs = buildDirectYoutubeMediaForQuality({
      quality: quality4k,
      audioTracks: metadata.audioTracks,
      preferredAudioLanguage: "es",
      now: FUTURE_NOW_MS,
    });
    expect(directEs?.audioUrl).toContain("itag=251-es");

    // Audio-only mode emits only audio url
    const directAudioOnly = buildDirectYoutubeMediaForQuality({
      quality: quality4k,
      audioTracks: metadata.audioTracks,
      preferredAudioLanguage: "es",
      audioOnly: true,
      now: FUTURE_NOW_MS,
    });
    expect(directAudioOnly?.url).toContain("itag=251-es");
    expect(directAudioOnly?.audioUrl).toBeUndefined();

    // Past expire returns undefined so playback falls back to ytdl_hook
    const expired = buildDirectYoutubeMediaForQuality({
      quality: quality4k,
      audioTracks: metadata.audioTracks,
      preferredAudioLanguage: "en",
      now: FUTURE_EXPIRE_SEC * 1000,
    });
    expect(expired).toBeUndefined();
  });

  test("rejects non-direct protocols like http_dash_segments", () => {
    const metadata = normalizeYtDlpVideoInfo(
      {
        id: "dash1234567",
        formats: [
          {
            format_id: "137",
            height: 1080,
            vcodec: "avc1",
            acodec: "none",
            protocol: "http_dash_segments",
            url: `https://rr1---sn-a.googlevideo.com/videoplayback?expire=${FUTURE_EXPIRE_SEC}`,
          },
        ],
      },
      "dash1234567",
    );
    expect(metadata.qualities[0]?.url).toBeUndefined();
    expect(
      selectYoutubeDirectAudioTrack(metadata.audioTracks, undefined, FUTURE_NOW_MS),
    ).toBeUndefined();
  });

  test("for live streams, only muxed manifests go direct and split live video-only falls back", () => {
    const metadata = normalizeYtDlpVideoInfo(
      {
        id: "live1234567",
        is_live: true,
        formats: [
          {
            format_id: "270",
            height: 1080,
            vcodec: "avc1",
            acodec: "none",
            protocol: "m3u8_native",
            url: `https://manifest.googlevideo.com/api/manifest/hls_playlist/expire/${FUTURE_EXPIRE_SEC}/itag/270/playlist/index.m3u8`,
          },
          {
            format_id: "96",
            height: 1080,
            vcodec: "avc1",
            acodec: "mp4a.40.2",
            protocol: "m3u8_native",
            url: `https://manifest.googlevideo.com/api/manifest/hls_playlist/expire/${FUTURE_EXPIRE_SEC}/itag/96/playlist/index.m3u8`,
          },
          {
            format_id: "234",
            vcodec: "none",
            audio_ext: "mp4",
            protocol: "m3u8_native",
            url: `https://manifest.googlevideo.com/api/manifest/hls_playlist/expire/${FUTURE_EXPIRE_SEC}/itag/234/playlist/index.m3u8`,
          },
        ],
      },
      "live1234567",
    );
    const split = metadata.qualities.find((q) => q.formatId === "270");
    const muxed = metadata.qualities.find((q) => q.formatId === "96");
    if (!split || !muxed) throw new Error("Expected live formats");

    expect(
      buildDirectYoutubeMediaForQuality({
        quality: split,
        audioTracks: metadata.audioTracks,
        isLive: true,
        now: FUTURE_NOW_MS,
      }),
    ).toBeUndefined();
    const directMuxed = buildDirectYoutubeMediaForQuality({
      quality: muxed,
      audioTracks: metadata.audioTracks,
      isLive: true,
      now: FUTURE_NOW_MS,
    });
    expect(directMuxed?.url).toContain("/itag/96/");
    expect(directMuxed?.audioUrl).toBeUndefined();
  });
});
