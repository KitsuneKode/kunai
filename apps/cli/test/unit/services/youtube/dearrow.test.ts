import { afterEach, describe, expect, test } from "bun:test";

import type { SearchResult } from "@/domain/types";
import {
  applyDeArrowTitles,
  cleanDeArrowTitle,
  clearDeArrowCache,
  dearrowHashPrefix,
  lookupDeArrowTitle,
} from "@/services/youtube/dearrow";

afterEach(() => {
  clearDeArrowCache();
});

describe("DeArrow lookup", () => {
  test("strips > capitalization markers cleanly", () => {
    expect(cleanDeArrowTitle("How >AI >Works in 2026")).toBe("How AI Works in 2026");
  });

  test("uses 4-char SHA-256 hash prefix, caches result, and respects original: true", async () => {
    const videoId = "dQw4w9WgXcQ";
    const prefix = dearrowHashPrefix(videoId);
    const seenUrls: string[] = [];

    const title = await lookupDeArrowTitle(videoId, {
      now: () => 1_000,
      fetchImpl: async (url) => {
        seenUrls.push(url);
        return Response.json({
          [videoId]: {
            titles: [
              { title: "Bad title", votes: -3, original: false },
              {
                title: "Never Gonna Give You >Up (Official Music Video)",
                votes: 5,
                original: false,
              },
            ],
          },
        });
      },
    });

    expect(seenUrls).toHaveLength(1);
    expect(seenUrls[0]).toEndWith(`/api/branding/${prefix}`);
    expect(seenUrls[0]).not.toContain(videoId);
    expect(title).toBe("Never Gonna Give You Up (Official Music Video)");

    // Cached within TTL
    const cached = await lookupDeArrowTitle(videoId, {
      now: () => 2_000,
      fetchImpl: async () => {
        throw new Error("should not fetch");
      },
    });
    expect(cached).toBe("Never Gonna Give You Up (Official Music Video)");

    // Community kept original title -> returns null so creator title stays
    const originalKept = await lookupDeArrowTitle("jNQXAC9IVRw", {
      now: () => 1_000,
      fetchImpl: async () =>
        Response.json({
          jNQXAC9IVRw: {
            titles: [{ title: "Me at the zoo", votes: 10, original: true }],
          },
        }),
    });
    expect(originalKept).toBeNull();
  });

  test("applyDeArrowTitles preserves canonical ids and falls back on missing/error", async () => {
    const input: SearchResult[] = [
      {
        id: "youtube:dQw4w9WgXcQ",
        type: "movie",
        title: "YOU WON'T BELIEVE THIS SONG",
        year: "2009",
        overview: "",
        posterPath: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
        metadataSource: "Invidious",
        resultKind: "video",
        externalIds: { youtubeId: "dQw4w9WgXcQ" },
      },
      {
        id: "youtube-channel:UCSMOQeBJ2RAnuFungnQOxLg",
        type: "series",
        title: "Blender",
        year: "",
        overview: "",
        posterPath: null,
        metadataSource: "Invidious",
        resultKind: "channel",
        externalIds: { youtubeChannelId: "UCSMOQeBJ2RAnuFungnQOxLg" },
      },
    ];

    const updated = await applyDeArrowTitles(input, {
      now: () => 1_000,
      fetchImpl: async () =>
        Response.json({
          dQw4w9WgXcQ: {
            titles: [{ title: "Never Gonna Give You Up", votes: 4, original: false }],
          },
        }),
    });

    expect(updated[0]?.id).toBe("youtube:dQw4w9WgXcQ");
    expect(updated[0]?.externalIds).toEqual({ youtubeId: "dQw4w9WgXcQ" });
    expect(updated[0]?.title).toBe("Never Gonna Give You Up");
    expect(updated[0]?.metadataSource).toBe("DeArrow");
    expect(updated[1]?.title).toBe("Blender");
  });
});
