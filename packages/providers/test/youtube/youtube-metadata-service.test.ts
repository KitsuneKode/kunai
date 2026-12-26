import { describe, expect, test } from "bun:test";

import { normalizeYtDlpVideoInfo } from "../../src/youtube/metadata-normalize";
import { YOUTUBE_METADATA_SCHEMA_VERSION } from "../../src/youtube/youtube-metadata";
import { createYoutubeMetadataService } from "../../src/youtube/youtube-metadata-service";

describe("createYoutubeMetadataService", () => {
  test("returns cached metadata on hit", async () => {
    const cached = normalizeYtDlpVideoInfo({ id: "vid1", title: "Cached", formats: [] }, "vid1");
    const service = createYoutubeMetadataService({
      cache: {
        get: () => cached,
        set: () => {},
      },
      extract: async () => {
        throw new Error("extract should not run on cache hit");
      },
    });

    await expect(service.getOrFetch("vid1", "https://youtube.com/watch?v=vid1")).resolves.toEqual(
      cached,
    );
  });

  test("fetches and stores normalized metadata on miss", async () => {
    const stored: Array<{ videoId: string; metadata: unknown }> = [];
    const service = createYoutubeMetadataService({
      cache: {
        get: () => null,
        set: (videoId, metadata) => {
          stored.push({ videoId, metadata });
        },
      },
      extract: async () => ({
        id: "vid2",
        title: "Fresh",
        duration: 90,
        formats: [{ format_id: "22", height: 720, vcodec: "avc1", acodec: "mp4a", tbr: 2000 }],
      }),
    });

    const metadata = await service.getOrFetch("vid2", "https://youtube.com/watch?v=vid2");
    expect(metadata?.schemaVersion).toBe(YOUTUBE_METADATA_SCHEMA_VERSION);
    expect(metadata?.title).toBe("Fresh");
    expect(stored).toHaveLength(1);
    expect(stored[0]?.videoId).toBe("vid2");
  });

  test("get reads through cache port", () => {
    const cached = normalizeYtDlpVideoInfo({ id: "vid3", title: "Direct", formats: [] }, "vid3");
    const service = createYoutubeMetadataService({
      cache: {
        get: (videoId) => (videoId === "vid3" ? cached : null),
        set: () => {},
      },
    });
    expect(service.get("vid3")?.title).toBe("Direct");
    expect(service.get("missing")).toBeNull();
  });

  test("caches normalized metadata in memory when no external cache port is provided", async () => {
    let calls = 0;
    const service = createYoutubeMetadataService({
      extract: async () => {
        calls += 1;
        return {
          id: "vid4",
          title: "Memoized",
          formats: [{ format_id: "313", height: 2160, vcodec: "vp9", acodec: "none" }],
        };
      },
    });

    const first = await service.getOrFetch("vid4", "https://youtube.com/watch?v=vid4");
    const second = await service.getOrFetch("vid4", "https://youtube.com/watch?v=vid4");
    expect(calls).toBe(1);
    expect(second).toEqual(first);
    expect(service.get("vid4")?.title).toBe("Memoized");
  });
});

test("in-memory metadata expires and live events stay fresh", async () => {
  let now = 0;
  const service = createYoutubeMetadataService({
    now: () => now,
    extract: async (id) => ({ id, is_live: id === "live", formats: [] }),
  });
  for (const id of ["vod", "live"]) await service.getOrFetch(id, id);
  expect(service.get("live")).toBeNull();
  expect(service.get("vod")?.videoId).toBe("vod");
  now = 15 * 60 * 1000;
  expect(service.get("vod")).toBeNull();
});

describe("asking again with yt-dlp's own clients", () => {
  const quick = "youtube:player_client=visionos,web";
  const setup = (refusal: string, retryWithYtDlpClients: boolean) => {
    const asked: (string | undefined)[] = [];
    const service = createYoutubeMetadataService({
      retryWithYtDlpClients,
      extractOptions: { extractorArgs: quick },
      extract: async (_url, options) => {
        asked.push(options?.extractorArgs);
        if (options?.extractorArgs) throw new Error(refusal);
        return { id: "dQw4w9WgXcQ", title: "Found", formats: [] };
      },
    });
    return { asked, ask: () => service.getOrFetch("dQw4w9WgXcQ", "https://youtu.be/dQw4w9WgXcQ") };
  };

  test("a refused client is not the end of the video", async () => {
    const { asked, ask } = setup("ERROR: Requested format is not available", true);
    expect((await ask())?.title).toBe("Found");
    expect(asked).toEqual([quick, undefined]);
  });

  test("a private video and a rate limit are not asked twice", async () => {
    for (const refusal of ["ERROR: Private video", "HTTP Error 429: Too Many Requests"]) {
      const { asked, ask } = setup(refusal, true);
      await expect(ask()).rejects.toThrow();
      expect(asked).toEqual([quick]);
    }
  });

  test("clients the user chose are kept", async () => {
    const { asked, ask } = setup("ERROR: Requested format is not available", false);
    await expect(ask()).rejects.toThrow();
    expect(asked).toEqual([quick]);
  });
});
