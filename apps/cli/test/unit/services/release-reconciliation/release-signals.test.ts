import { describe, expect, test } from "bun:test";

import { deriveNotifications } from "@/services/notifications/NotificationEngine";
import {
  collectReleaseReconciliationRows,
  releaseSignals,
  toReleaseReconciliationHistoryRows,
} from "@/services/release-reconciliation/enqueue-release-reconciliation";
import { planReleaseReconciliationCandidates } from "@/services/release-reconciliation/ReleaseReconciliationPlanner";
import { computeReleaseProgress } from "@/services/release-reconciliation/ReleaseReconciliationService";
import type { HistoryProgress, ReleaseProgressProjection } from "@kunai/storage";

const WATCHED = "2026-05-20T12:00:00.000Z";
const AFTER = "2026-05-22T12:00:00.000Z";
const BEFORE = "2026-05-01T12:00:00.000Z";
const FAR = "2999-01-01T00:00:00.000Z";

const watched: HistoryProgress = {
  key: "k",
  titleId: "1396",
  title: "Demo",
  mediaKind: "series",
  season: 2,
  episode: 2,
  positionSeconds: 1200,
  durationSeconds: 1200,
  completed: true,
  externalIds: { tmdbId: "1396" },
  updatedAt: WATCHED,
  createdAt: WATCHED,
};

function projection(patch: Partial<ReleaseProgressProjection>): ReleaseProgressProjection {
  return {
    titleId: "1396",
    mediaKind: "series",
    source: "tmdb",
    title: "Demo",
    anchorSeason: 2,
    anchorEpisode: 2,
    latestAiredSeason: 2,
    latestAiredEpisode: 2,
    newEpisodeCount: 0,
    status: "caught-up",
    checkedAt: AFTER,
    nextCheckAt: FAR,
    staleAfterAt: FAR,
    sourceFingerprint: "x",
    errorCount: 0,
    ...patch,
  };
}

function notices(
  patch: Partial<ReleaseProgressProjection>,
  row: HistoryProgress = watched,
  muted: readonly string[] = [],
  started: readonly string[] = [],
) {
  return deriveNotifications({
    signals: releaseSignals(projection(patch), row, ({ id }) => started.includes(id)),
    mutedTitleIds: new Set(muted),
    now: AFTER,
  });
}

function released(latest: number) {
  return {
    latestAiredEpisode: latest,
    newEpisodeCount: latest - 2,
    status: "new-episodes",
    latestKnownReleaseAt: AFTER,
  } as const;
}

describe("new episodes", () => {
  test.each([
    [3, "S2 E3 is out"],
    [4, "S2 E3 and E4 are out"],
    [8, "S2 E3 to E8 are out"],
  ])("up to E%i is one notice, which stands until the newest is watched", (latest, body) => {
    const [notice, ...rest] = notices(released(latest));
    expect(rest).toEqual([]);
    expect(notice).toMatchObject({ title: "Demo", body, item: { season: 2, episode: latest } });
  });

  test("a followed show that was never started tells of its first episode", () => {
    const rows = collectReleaseReconciliationRows({
      historyRepository: { listLatestByTitle: () => [] },
      followedTitleRepository: {
        listByPreference: () => [
          {
            titleId: "1396",
            mediaKind: "series",
            title: "Demo",
            preference: "following",
            updatedAt: WATCHED,
            externalIds: { tmdbId: "1396" },
          },
        ],
      },
    });
    const { candidates } = planReleaseReconciliationCandidates({
      trigger: "startup",
      now: AFTER,
      historyRows: toReleaseReconciliationHistoryRows(rows),
      existingProjections: new Map(),
    });
    // No season: the loader finds the one the show is in now.
    expect(candidates).toMatchObject([
      { source: "tmdb", catalogId: "1396", anchorSeason: undefined, anchorEpisode: 0 },
    ]);
    const latest = { latestAiredEpisode: 9, anchorEpisode: 0, hasUpcoming: true };
    expect(
      computeReleaseProgress({
        ...latest,
        latestKnownReleaseAt: AFTER,
        anchorWatchedAt: WATCHED,
      }),
    ).toEqual({ newEpisodeCount: 1, status: "new-episodes" });

    const first = { ...released(1), newEpisodeCount: 1, anchorEpisode: 0, latestAiredSeason: 1 };
    expect(notices(first, rows[0])).toMatchObject([{ body: "S1 E1 is out" }]);
    expect(notices({ ...first, latestKnownReleaseAt: BEFORE }, rows[0])).toEqual([]);
  });
});

describe("a new season", () => {
  const newSeason = { season: 3, startedAt: AFTER, latestAiredEpisode: 4 };

  test("is told once, and opens its first episode", () => {
    const told = notices({ newSeason });
    expect(told).toMatchObject([
      { body: "Season 3 is out", item: { titleId: "1396", season: 3, episode: 1 } },
    ]);
    const later = notices({ newSeason: { ...newSeason, latestAiredEpisode: 5 } });
    expect(later[0]?.dedupKey).toBe(told[0]!.dedupKey);
  });

  test("an anime sequel opens under its own name, and muting either one silences it", () => {
    const sequel = {
      source: "anilist",
      mediaKind: "anime",
      newSeason: { mediaId: 77, title: "Demo 2nd Season", startedAt: AFTER, latestAiredEpisode: 1 },
    } as const;
    expect(notices(sequel)).toMatchObject([
      {
        title: "Demo 2nd Season",
        body: "The next season is out",
        item: { titleId: "anilist:77", absoluteEpisode: 1, externalIds: { anilistId: "77" } },
      },
    ]);
    expect(notices(sequel, watched, ["1396"])).toEqual([]);
    expect(notices(sequel, watched, ["anilist:77"])).toEqual([]);
    // They found it themselves.
    expect(notices(sequel, watched, [], ["anilist:77"])).toEqual([]);
  });

  test.each([
    ["was out before they finished", { newSeason: { ...newSeason, startedAt: BEFORE } }, watched],
    ["has a date and no episodes", { newSeason: { season: 3, nextAiringAt: FAR } }, watched],
    ["follows episodes still to watch", { newSeason, latestAiredEpisode: 9 }, watched],
    [
      "follows one they are in the middle of",
      { newSeason },
      { ...watched, completed: false, positionSeconds: 60 },
    ],
  ])("that %s is not news", (_name, patch, row) => {
    expect(notices(patch, row)).toEqual([]);
  });
});
