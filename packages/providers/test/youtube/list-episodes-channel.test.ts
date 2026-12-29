import { afterEach, describe, expect, test } from "bun:test";

import {
  configureYoutubeProvider,
  toYoutubeChannelCatalogId,
  toYoutubePlaylistCatalogId,
  youtubeProviderModule,
} from "@kunai/providers/youtube";
import type { ProviderRuntimeContext } from "@kunai/types";

const TEST_CONTEXT: ProviderRuntimeContext = {
  providerId: "youtube",
  now: () => new Date().toISOString(),
};

describe("listYoutubeEpisodes channel", () => {
  const originalFetch = globalThis.fetch;
  const preferred = "https://invidious.test";

  afterEach(() => {
    globalThis.fetch = originalFetch;
    configureYoutubeProvider({});
  });

  test("maps latestVideos from channel root response", async () => {
    configureYoutubeProvider({ invidiousInstanceUrl: preferred });
    // SAFETY: the stub covers the one call shape listEpisodes makes; `preconnect` is never used.
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.startsWith(`${preferred}/api/v1/channels/`)) {
        return new Response(
          JSON.stringify({
            author: "Test Channel",
            latestVideos: [],
            videos: [{ title: "First upload", videoId: "dQw4w9WgXcQ", lengthSeconds: 212 }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`unexpected fetch: ${url}`);
    }) as typeof fetch;

    const listEpisodes = youtubeProviderModule.listEpisodes;
    if (!listEpisodes) throw new Error("YouTube provider listEpisodes adapter is not configured");

    const episodes = await listEpisodes(
      {
        title: {
          id: toYoutubeChannelCatalogId("UCtestchannel1"),
          kind: "video",
          title: "Test Channel",
        },
      },
      TEST_CONTEXT,
    );

    expect(episodes).not.toBeNull();
    expect(episodes).toHaveLength(1);
    expect(episodes?.[0]?.name).toBe("First upload");
    expect(episodes?.[0]?.externalIds?.youtubeId).toBe("dQw4w9WgXcQ");
    expect(episodes?.[0]?.label).toContain("3:32");
  });

  test("normalizes Invidious 0-based playlist indices to 1-based episode numbers", async () => {
    configureYoutubeProvider({ invidiousInstanceUrl: preferred });
    // SAFETY: the stub covers the one call shape listEpisodes makes; `preconnect` is never used.
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.startsWith(`${preferred}/api/v1/playlists/`)) {
        return new Response(
          JSON.stringify({
            title: "Open Movies",
            videoCount: 3,
            videos: [
              { index: 0, title: "First", videoId: "vid1", lengthSeconds: 90 },
              { index: 1, title: "Second", videoId: "vid2", lengthSeconds: 120 },
              { title: "Third", videoId: "vid3", lengthSeconds: 150 },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`unexpected fetch: ${url}`);
    }) as typeof fetch;

    const listEpisodes = youtubeProviderModule.listEpisodes;
    if (!listEpisodes) throw new Error("YouTube provider listEpisodes adapter is not configured");

    const episodes = await listEpisodes(
      {
        title: {
          id: toYoutubePlaylistCatalogId("PLtest123"),
          kind: "video",
          title: "Open Movies",
        },
      },
      TEST_CONTEXT,
    );

    expect(episodes?.map((ep) => ep.index)).toEqual([1, 2, 3]);
    expect(episodes?.[0]?.label).toBe("#1 · 1:30");
    expect(episodes?.[1]?.label).toBe("#2 · 2:00");
    expect(episodes?.[2]?.label).toBe("#3 · 2:30");
  });
});
