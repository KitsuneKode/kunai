import { describe, expect, test } from "bun:test";

import { loadCatalogProgress } from "@/services/release-reconciliation/catalog-progress";
import type { ReleaseReconciliationCandidate } from "@/services/release-reconciliation/types";

function candidate(
  catalogId: string,
  source: "anilist" | "tmdb" = "anilist",
): ReleaseReconciliationCandidate {
  return {
    titleId: `${source}:${catalogId}`,
    mediaKind: source === "anilist" ? "anime" : "series",
    source,
    catalogId,
    title: `Show ${catalogId}`,
    season: 1,
    episode: 2,
    anchorSeason: 1,
    anchorEpisode: 2,
    attention: "dormant-history",
  };
}

describe("loadCatalogProgress", () => {
  test("batches AniList progress in at most two chunks of fifty", async () => {
    const calls: string[][] = [];
    const progress = await loadCatalogProgress(
      {
        prefetchAnimeReleaseProgressForTitles: async (ids) => {
          calls.push([...ids]);
        },
        peekAnimeReleaseProgress: (_id) => ({
          latestAiredEpisode: 7,
          nextAiringEpisode: 8,
          nextAiringAt: "2026-05-30T00:00:00.000Z",
          sourceFingerprint: "anilist:ongoing:8",
        }),
        getSeriesReleaseProgress: async () => null,
      },
      Array.from({ length: 130 }, (_, index) => candidate(String(index + 1))),
      new AbortController().signal,
    );

    expect(calls.map((batch) => batch.length)).toEqual([50, 50]);
    expect(progress.found).toHaveLength(100);
  });

  test("keeps finished AniList shows visible when no future airing episode exists", async () => {
    const progress = await loadCatalogProgress(
      {
        prefetchAnimeReleaseProgressForTitles: async () => {},
        peekAnimeReleaseProgress: () => ({
          latestAiredEpisode: 12,
          latestKnownReleaseAt: "2026-05-08T00:00:00.000Z",
          sourceFingerprint: "anilist:finished:12",
        }),
        getSeriesReleaseProgress: async () => null,
      },
      [candidate("42")],
      new AbortController().signal,
    );

    expect(progress.found[0]).toMatchObject({ latestAiredEpisode: 12 });
  });

  test("reads at most ten shows from TMDB, and one that fails does not stop the rest", async () => {
    const progress = await loadCatalogProgress(
      {
        prefetchAnimeReleaseProgressForTitles: async () => {
          throw new Error("AniList is down");
        },
        peekAnimeReleaseProgress: () => null,
        getSeriesReleaseProgress: async (input) => {
          if (input.titleId === "2") throw new Error("not found");
          if (input.titleId === "3") return null;
          return { latestAiredEpisode: 4, sourceFingerprint: `tmdb:${input.titleId}` };
        },
      },
      [
        candidate("99"),
        ...Array.from({ length: 14 }, (_, index) => candidate(String(index + 1), "tmdb")),
      ],
    );

    expect(progress.found.map((entry) => entry.candidate.catalogId)).toEqual([
      "1",
      "4",
      "5",
      "6",
      "7",
      "8",
      "9",
      "10",
    ]);
    expect(progress.empty.map((entry) => entry.catalogId)).toEqual(["3"]);
    expect(progress.failed.map((entry) => entry.candidate.catalogId)).toEqual(["99", "2"]);
  });
});
