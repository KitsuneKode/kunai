import { afterEach, expect, test } from "bun:test";

import { fetchVideoDetail } from "@/services/youtube/youtube-video-detail";

const nativeFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = nativeFetch;
});

test("a video's page keeps its link when nothing answers", async () => {
  globalThis.fetch = Object.assign(() => Promise.reject(new Error("offline")), {
    preconnect: nativeFetch.preconnect,
  });
  const detail = await fetchVideoDetail("youtube:abcdefghijk", "movie");
  expect(detail.synopsis).toBeUndefined();
  expect(detail.externalLinks).toEqual([
    { label: "YouTube", url: "https://www.youtube.com/watch?v=abcdefghijk" },
  ]);
});

test("playlists and channels link to their own pages without asking anyone", async () => {
  globalThis.fetch = Object.assign(() => Promise.reject(new Error("no request expected")), {
    preconnect: nativeFetch.preconnect,
  });
  const urls = await Promise.all(
    ["youtube-playlist:PL1", "youtube-channel:UC1"].map(async (id) => {
      const detail = await fetchVideoDetail(id, "series");
      return detail.externalLinks?.[0]?.url;
    }),
  );
  expect(urls).toEqual([
    "https://www.youtube.com/playlist?list=PL1",
    "https://www.youtube.com/channel/UC1",
  ]);
});
