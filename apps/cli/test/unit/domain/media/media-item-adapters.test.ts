import { expect, test } from "bun:test";

import {
  mediaItemFromHistoryEntry,
  mediaItemFromSearchResult,
  titleInfoFromMediaItemIdentity,
} from "@/domain/media/media-item-adapters";

test("history entries convert to media identity without provider URLs", () => {
  const item = mediaItemFromHistoryEntry("tmdb:1", {
    key: "k",
    titleId: "x",
    title: "Example",
    mediaKind: "series",
    season: 1,
    episode: 2,
    positionSeconds: 60,
    durationSeconds: 1200,
    completed: false,
    providerId: "vidking",
    updatedAt: "2026-05-17T00:00:00.000Z",
    createdAt: "2026-05-17T00:00:00.000Z",
  });

  expect(item).toMatchObject({
    mediaKind: "series",
    titleId: "tmdb:1",
    title: "Example",
    season: 1,
    episode: 2,
  });
  expect(JSON.stringify(item)).not.toContain("http");
});

test("an anime-film history row keeps anime identity and movie structure", () => {
  const item = mediaItemFromHistoryEntry("anilist:181053", {
    key: "k",
    titleId: "anilist:181053",
    title: "Infinity Castle",
    mediaKind: "anime",
    positionSeconds: 600,
    durationSeconds: 7200,
    completed: false,
    providerId: "allanime",
    updatedAt: "2026-08-16T00:00:00.000Z",
    createdAt: "2026-08-16T00:00:00.000Z",
  });

  expect(item).toMatchObject({ mediaKind: "anime", contentType: "movie" });
  expect(item.episode).toBeUndefined();
  expect(titleInfoFromMediaItemIdentity(item)).toMatchObject({ type: "movie", isAnime: true });
});

test("search results convert to media identity for shared action policy", () => {
  expect(
    mediaItemFromSearchResult({
      id: "tmdb:2",
      title: "Film",
      type: "movie",
      year: "2026",
      overview: "",
      posterPath: null,
    }),
  ).toMatchObject({
    mediaKind: "movie",
    titleId: "tmdb:2",
    title: "Film",
  });
});

/**
 * `TitleInfo.type` is a two-way shape used by provider/playback code; it is not
 * the content-kind authority. Video must not be silently reshaped into a series
 * and gain an episode it never had.
 */
test.each([
  ["movie", "movie"],
  ["video", "movie"],
  ["series", "series"],
  ["anime", "series"],
] as const)("titleInfo for a %s identity uses TitleInfo.type %s", (mediaKind, expected) => {
  expect(
    titleInfoFromMediaItemIdentity({
      mediaKind,
      titleId: "t1",
      title: "Example",
    }).type,
  ).toBe(expected);
});

test("a YouTube search row stays in the video lane through queue and replay", () => {
  const item = mediaItemFromSearchResult({
    id: "youtube:abcdefghijk",
    title: "Field notes",
    type: "movie",
    year: "",
    overview: "",
    posterPath: null,
    externalIds: { youtubeId: "abcdefghijk" },
    resolvedLane: "youtube",
    resultKind: "video",
  });
  expect(item.mediaKind).toBe("video");
  expect(item.externalIds?.youtubeId).toBe("abcdefghijk");
});
