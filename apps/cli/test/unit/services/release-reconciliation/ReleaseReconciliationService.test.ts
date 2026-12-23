import { describe, expect, test } from "bun:test";

import { ReleaseProgressWriter } from "@/services/release-reconciliation/ReleaseProgressWriter";
import {
  releaseInstant,
  ReleaseReconciliationService,
  type CatalogProgressReport,
  type CatalogProgressResult,
} from "@/services/release-reconciliation/ReleaseReconciliationService";
import type { ReleaseReconciliationHistoryRow } from "@/services/release-reconciliation/types";
import type { ReleaseProgressProjection } from "@kunai/storage";

function row(
  patch: Partial<ReleaseReconciliationHistoryRow> = {},
): ReleaseReconciliationHistoryRow {
  return {
    titleId: "anilist:1",
    mediaKind: "series",
    title: "Demo",
    season: 1,
    episode: 6,
    completed: true,
    externalIds: { anilistId: "1" },
    updatedAt: "2026-05-20T00:00:00.000Z",
    ...patch,
  };
}

function found(results: readonly CatalogProgressResult[]): CatalogProgressReport {
  return { found: results, empty: [], failed: [] };
}

describe("ReleaseReconciliationService", () => {
  test("writes catalog-only new episode projections from one batched loader pass", async () => {
    const repo = new MemoryReleaseProgressRepository();
    let loaderCalls = 0;
    let loadedCandidateCount = 0;
    const service = new ReleaseReconciliationService({
      repository: repo,
      writer: new ReleaseProgressWriter(repo),
      loadProgress: async (candidates) => {
        loaderCalls += 1;
        loadedCandidateCount += candidates.length;
        return found(
          candidates.map((candidate) => ({
            candidate,
            latestAiredSeason: 1,
            latestAiredEpisode: candidate.catalogId === "1" ? 8 : 3,
            nextAiringSeason: 1,
            nextAiringEpisode: candidate.catalogId === "1" ? 9 : 4,
            nextAiringAt: "2026-05-30T10:00:00.000Z",
            latestKnownReleaseAt: "2026-05-23T10:00:00.000Z",
            sourceFingerprint: `${candidate.source}:${candidate.catalogId}`,
          })),
        );
      },
    });

    const result = await service.reconcile({
      trigger: "history",
      now: "2026-05-23T12:00:00.000Z",
      historyRows: [
        row({ titleId: "anilist:1", externalIds: { anilistId: "1" }, episode: 6 }),
        row({ titleId: "anilist:1", externalIds: { anilistId: "1" }, episode: 2 }),
        row({ titleId: "anilist:2", externalIds: { anilistId: "2" }, episode: 3 }),
      ],
    });

    expect(loaderCalls).toBe(1);
    expect(loadedCandidateCount).toBe(2);
    expect(result).toMatchObject({ candidateCount: 2, fetchedCount: 2, writtenCount: 2 });
    expect(repo.rows.get("anilist:1")).toMatchObject({
      titleId: "anilist:1",
      anchorEpisode: 6,
      latestAiredEpisode: 8,
      newEpisodeCount: 2,
      status: "new-episodes",
    });
    expect(repo.rows.get("anilist:2")).toMatchObject({
      newEpisodeCount: 0,
      status: "upcoming",
    });
  });

  test("keeps stale projection when catalog load fails and schedules backoff", async () => {
    const repo = new MemoryReleaseProgressRepository();
    repo.upsert({
      titleId: "anilist:1",
      mediaKind: "series",
      source: "anilist",
      title: "Demo",
      anchorEpisode: 6,
      latestAiredEpisode: 7,
      newEpisodeCount: 1,
      status: "new-episodes",
      checkedAt: "2026-05-22T12:00:00.000Z",
      nextCheckAt: "2026-05-23T12:00:00.000Z",
      staleAfterAt: "2026-05-24T12:00:00.000Z",
      sourceFingerprint: "old",
      errorCount: 0,
    });
    const service = new ReleaseReconciliationService({
      repository: repo,
      writer: new ReleaseProgressWriter(repo),
      loadProgress: async () => {
        throw new Error("rate limited");
      },
    });

    const result = await service.reconcile({
      trigger: "history",
      now: "2026-05-23T12:00:00.000Z",
      historyRows: [row()],
    });

    expect(result).toMatchObject({ candidateCount: 1, fetchedCount: 0, writtenCount: 1 });
    expect(repo.rows.get("anilist:1")).toMatchObject({
      latestAiredEpisode: 7,
      newEpisodeCount: 1,
      status: "new-episodes",
      errorCount: 1,
      lastError: "rate limited",
      nextCheckAt: "2026-05-23T12:15:00.000Z",
    });
  });

  test("writes an unknown backoff projection for a newly observed title after catalog failure", async () => {
    const repo = new MemoryReleaseProgressRepository();
    const service = new ReleaseReconciliationService({
      repository: repo,
      writer: new ReleaseProgressWriter(repo),
      loadProgress: async () => {
        throw new Error("catalog unavailable");
      },
    });

    await service.reconcile({
      trigger: "history",
      now: "2026-05-23T12:00:00.000Z",
      historyRows: [row()],
    });

    expect(repo.rows.get("anilist:1")).toMatchObject({
      status: "unknown",
      newEpisodeCount: 0,
      errorCount: 1,
      lastError: "catalog unavailable",
      nextCheckAt: "2026-05-23T12:15:00.000Z",
    });
  });

  test("preserves anime media kind in the derived projection", async () => {
    const repo = new MemoryReleaseProgressRepository();
    const service = new ReleaseReconciliationService({
      repository: repo,
      writer: new ReleaseProgressWriter(repo),
      loadProgress: async (candidates) =>
        found(
          candidates.map((candidate) => ({
            candidate,
            latestAiredEpisode: 7,
            sourceFingerprint: "anime:7",
          })),
        ),
    });

    await service.reconcile({
      trigger: "history",
      now: "2026-05-23T12:00:00.000Z",
      historyRows: [
        row({
          titleId: "anilist:99",
          mediaKind: "anime",
          externalIds: { anilistId: "99" },
        }),
      ],
    });

    expect(repo.rows.get("anilist:99")?.mediaKind).toBe("anime");
  });

  test("one title that fails or has no dates leaves the others alone", async () => {
    const repo = new MemoryReleaseProgressRepository();
    const service = new ReleaseReconciliationService({
      repository: repo,
      writer: new ReleaseProgressWriter(repo),
      loadProgress: async ([ok, blank, broken]) => ({
        found: [
          { candidate: ok!, latestAiredEpisode: 7, nextAiringAt: soon, sourceFingerprint: "ok" },
        ],
        empty: [blank!],
        failed: [{ candidate: broken!, error: new Error("gone") }],
      }),
    });

    await service.reconcile({
      trigger: "history",
      now,
      historyRows: ["1", "2", "3"].map((id) =>
        row({ titleId: `anilist:${id}`, externalIds: { anilistId: id } }),
      ),
    });

    expect(repo.rows.get("anilist:1")).toMatchObject({ status: "new-episodes", errorCount: 0 });
    // Asked again tomorrow, not on every visit to the home page.
    expect(repo.rows.get("anilist:2")).toMatchObject({
      status: "unknown",
      errorCount: 0,
      nextCheckAt: "2026-05-24T12:00:00.000Z",
    });
    expect(repo.rows.get("anilist:3")).toMatchObject({ errorCount: 1, lastError: "gone" });
  });

  test("leaving mid-check does not count against the titles", async () => {
    const repo = new MemoryReleaseProgressRepository();
    const leaving = new AbortController();
    const service = new ReleaseReconciliationService({
      repository: repo,
      writer: new ReleaseProgressWriter(repo),
      loadProgress: async () => {
        leaving.abort();
        throw new Error("aborted");
      },
    });

    await service.reconcile({
      trigger: "history",
      now,
      historyRows: [row()],
      signal: leaving.signal,
    });

    expect(repo.rows.size).toBe(0);
  });

  test.each([
    ["a date within the day", { nextAiringAt: soon }, "2026-05-23T14:15:00.000Z"],
    ["a date next week", { nextAiringAt: "2026-05-30T14:00:00.000Z" }, "2026-05-24T12:00:00.000Z"],
    [
      "nothing since last year",
      { latestKnownReleaseAt: "2025-05-01T00:00:00.000Z" },
      "2026-05-30T12:00:00.000Z",
    ],
  ])("with %s it knows when to look again", async (_name, dates, nextCheckAt) => {
    const repo = new MemoryReleaseProgressRepository();
    const service = new ReleaseReconciliationService({
      repository: repo,
      writer: new ReleaseProgressWriter(repo),
      loadProgress: async ([candidate]) =>
        found([{ candidate: candidate!, latestAiredEpisode: 7, ...dates, sourceFingerprint: "x" }]),
    });

    await service.reconcile({ trigger: "history", now, historyRows: [row()] });

    const stored = repo.rows.get("anilist:1");
    expect(stored?.nextCheckAt).toBe(nextCheckAt);
    // A badge that went out before the next check would vanish for days.
    expect(Date.parse(stored?.staleAfterAt ?? "")).toBeGreaterThan(Date.parse(nextCheckAt));
  });

  test("a date with no time lasts until the end of that day where the user is", () => {
    const at = new Date(releaseInstant("2026-05-28") ?? "");
    expect([at.getMonth(), at.getDate(), at.getHours()]).toEqual([4, 28, 23]);
    expect(releaseInstant(soon)).toBe(soon);
  });
});

const now = "2026-05-23T12:00:00.000Z";
const soon = "2026-05-23T14:00:00.000Z";

class MemoryReleaseProgressRepository {
  readonly rows = new Map<string, ReleaseProgressProjection>();

  getByTitleIds(titleIds: readonly string[]): Map<string, ReleaseProgressProjection> {
    return new Map(
      titleIds.flatMap((id) => {
        const cached = this.rows.get(id);
        return cached ? [[id, cached] as const] : [];
      }),
    );
  }

  upsert(input: ReleaseProgressProjection): void {
    this.rows.set(input.titleId, input);
  }
}
