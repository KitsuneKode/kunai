import { expect, test } from "bun:test";

import { loadSurpriseList } from "@/app/discover/discovery-lists";
import { SEARCH_BROWSE_COMMAND_IDS } from "@/app/search/SearchPhase";

test("search browse command palette exposes stable watch and library surfaces first", () => {
  expect([...SEARCH_BROWSE_COMMAND_IDS].slice(0, 18)).toEqual([
    "continue",
    "filters",
    "recommendation",
    "calendar",
    "bookmark",
    "favorite",
    "not-interested",
    "follow",
    "watchlist",
    "playlists",
    "up-next",
    "stats",
    "provider",
    "providers",
    "library",
    "downloads",
    "notifications",
    "history",
  ]);
});

test("surprise discovery returns a shuffled catalog slice without relying on discover state", async () => {
  const results = await loadSurpriseList("anime", undefined, {
    random: () => 0,
    anime: async () => [
      {
        id: "1",
        type: "series",
        title: "Surprise Anime",
        year: "2026",
        overview: "",
        posterPath: null,
        metadataSource: "AniList surprise",
      },
    ],
    tmdb: async () => [],
  });

  expect(results).toEqual([
    expect.objectContaining({
      title: "Surprise Anime",
      metadataSource: "AniList surprise",
    }),
  ]);
});
