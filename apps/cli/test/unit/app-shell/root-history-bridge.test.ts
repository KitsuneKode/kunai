import { describe, expect, test } from "bun:test";

import { buildRootHistorySelection } from "@/app-shell/root-history-bridge";
import type { ContinuationProjection } from "@/services/continuation/continuation-policy";
import type { HistoryProgress } from "@kunai/storage";

function seriesEntry(partial: Partial<HistoryProgress> = {}): HistoryProgress {
  return {
    key: "k",
    titleId: "x",
    title: "Test Anime",
    mediaKind: "series",
    season: 1,
    episode: 5,
    positionSeconds: 1200,
    durationSeconds: 1400,
    updatedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    completed: true,
    providerId: "allanime",
    ...partial,
  };
}

describe("root history bridge return loop", () => {
  test("buildRootHistorySelection targets the next episode when a new release is available", () => {
    const selection = buildRootHistorySelection(
      { titleId: "anilist:1", entry: seriesEntry() },
      new Map([
        [
          "anilist:1",
          {
            status: "released",
            releaseAt: new Date().toISOString(),
            season: 1,
            episode: 6,
          },
        ],
      ]),
    );
    expect(selection.targetEpisode).toEqual({
      season: 1,
      episode: 6,
      reason: "new-episode",
    });
  });

  test("buildRootHistorySelection targets an offline-ready projection before release cache", () => {
    const entry = seriesEntry();
    const projection: ContinuationProjection = {
      titleId: "anilist:1",
      kind: "offline-ready",
      title: "Test Anime",
      badge: "3 new",
      season: 1,
      episode: 6,
      sourceEntry: entry,
      primaryAction: { kind: "play-local", season: 1, episode: 6, jobId: "job-6" },
      secondaryActions: [],
      freshness: "local",
    };
    const selection = buildRootHistorySelection(
      { titleId: "anilist:1", entry },
      undefined,
      new Map([["anilist:1", projection]]),
    );
    expect(selection.targetEpisode).toEqual({
      season: 1,
      episode: 6,
      reason: "offline-ready",
    });
    expect(selection.localJobId).toBe("job-6");
  });

  test("buildRootHistorySelection uses shared continuation next-up actions", () => {
    const entry = seriesEntry();
    const projection: ContinuationProjection = {
      titleId: "anilist:1",
      kind: "next-released",
      title: "Test Anime",
      badge: "next",
      detail: "next episode ready",
      season: 1,
      episode: 9,
      sourceEntry: entry,
      primaryAction: { kind: "select-online", season: 1, episode: 9 },
      secondaryActions: [],
      freshness: "cached",
    };
    const selection = buildRootHistorySelection(
      { titleId: "anilist:1", entry },
      undefined,
      new Map([["anilist:1", projection]]),
    );
    expect(selection.targetEpisode).toEqual({
      season: 1,
      episode: 9,
      reason: "new-episode",
    });
  });

  test("buildRootHistorySelection preserves the explicit local/stream answer", () => {
    const selection = buildRootHistorySelection(
      { titleId: "anilist:1", entry: seriesEntry() },
      undefined,
      undefined,
      { sourceOverride: "stream" },
    );

    expect(selection.sourceOverride).toBe("stream");
  });
});
