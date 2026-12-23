import { expect, test } from "bun:test";

import { NotificationService } from "@/services/notifications/NotificationService";
import {
  NotificationRepository,
  openKunaiDatabase,
  runMigrations,
  type NotificationRecord,
} from "@kunai/storage";

test("NotificationService stores derived notices and lists active inbox rows", () => {
  const db = openKunaiDatabase(":memory:");
  runMigrations(db, "data");
  const service = new NotificationService({
    repo: new NotificationRepository(db),
    getMutedTitleIds: () => new Set(),
  });

  service.recordSignals(
    [
      {
        type: "download-failed",
        titleId: "queue-session-1",
        mediaKind: "movie",
        title: "Dune",
        error: "network",
      },
    ],
    "2026-05-17T00:01:00.000Z",
  );

  expect(service.listActive()[0]).toMatchObject({
    dedupKey: "download-failed:queue-session-1:-:-",
    kind: "download-failed",
    title: "Dune",
  });
  expect(JSON.parse(service.listActive()[0]?.itemJson ?? "{}")).toMatchObject({
    titleId: "queue-session-1",
  });

  db.close();
});

const EPISODE = {
  type: "new-playable-episode",
  titleId: "tmdb:1",
  mediaKind: "series",
  title: "Example",
  season: 1,
  episode: 6,
  providerId: "vidking",
  availableAt: "2026-05-17T00:00:00.000Z",
} as const;

function inbox() {
  const db = openKunaiDatabase(":memory:");
  runMigrations(db, "data");
  const repo = new NotificationRepository(db);
  const announced: string[][] = [];
  const service = new NotificationService({
    repo,
    getMutedTitleIds: () => new Set(),
    onNew: (records) => announced.push(records.map((record) => record.title)),
  });
  return { db, repo, service, announced };
}

test("the same episode is announced once, whatever source it plays from", () => {
  const { db, service, announced } = inbox();
  service.recordSignals([EPISODE], "2026-05-17T00:01:00.000Z");
  service.markAllRead("2026-05-17T00:02:00.000Z");
  const revision = service.getRevision();
  service.recordSignals([EPISODE], "2026-05-17T00:03:00.000Z");
  expect(service.getRevision()).toBe(revision);
  service.recordSignals([{ ...EPISODE, providerId: "other" }], "2026-05-17T00:04:00.000Z");
  expect(announced).toEqual([["Example"]]);
  expect(service.listAllActive()).toHaveLength(1);
  // Still read, still in its place.
  expect(service.countUnread()).toBe(0);
  expect(service.listAllActive()[0]?.updatedAt).toBe("2026-05-17T00:01:00.000Z");
  db.close();
});

test("an episode an older version announced under its source is not announced again", () => {
  const { db, repo, service, announced } = inbox();
  repo.upsert({
    dedupKey: "new-playable-episode:tmdb:1:1:6:vidking",
    kind: "new-episode",
    title: "Example",
    body: "",
    createdAt: "2026-05-17T00:00:00.000Z",
    updatedAt: "2026-05-17T00:00:00.000Z",
  });
  service.recordSignals([EPISODE], "2026-05-17T00:01:00.000Z");
  expect(announced).toEqual([]);
  expect(service.listAllActive()).toHaveLength(1);
  // Episode 60 is not under episode 6.
  service.recordSignals([{ ...EPISODE, episode: 60 }], "2026-05-17T00:02:00.000Z");
  expect(announced).toEqual([["Example"]]);
  db.close();
});

test("an update to the source list is kept but never asks for attention", () => {
  const { db, service, announced } = inbox();
  service.recordSignals([{ type: "provider-manifest-updated", revision: 4 }]);
  expect(announced).toEqual([]);
  expect(service.countUnread()).toBe(0);
  expect(service.listAllActive()).toHaveLength(1);
  db.close();
});

test("a notice put away comes back where it was", () => {
  const { db, service } = inbox();
  service.recordSignals([EPISODE], "2026-05-17T00:01:00.000Z");
  const [before] = service.listAllActive();
  service.archive(before!.dedupKey, "2026-05-17T00:05:00.000Z");
  expect(service.listAllActive()).toEqual([]);
  service.unarchive(before!.dedupKey);
  expect(service.listAllActive()[0]).toMatchObject({
    dedupKey: before!.dedupKey,
    updatedAt: before!.updatedAt,
  });
  db.close();
});

test("NotificationService persists playable identity through a storage read round-trip", async () => {
  const { parseNotificationMediaItem } = await import("@/services/notifications/notification-item");
  const { episodeInfoFromMediaItemIdentity, titleInfoFromMediaItemIdentity } =
    await import("@/domain/media/media-item-adapters");
  const db = openKunaiDatabase(":memory:");
  runMigrations(db, "data");
  const service = new NotificationService({
    repo: new NotificationRepository(db),
    getMutedTitleIds: () => new Set(),
  });

  service.recordSignals(
    [
      {
        type: "new-playable-episode",
        titleId: "tmdb:42",
        mediaKind: "series",
        contentType: "series",
        title: "Series Example",
        season: 2,
        episode: 7,
        sourceId: "tmdb",
        externalIds: { tmdbId: "42" },
        providerId: "vidking",
        catalogSource: "tmdb",
        availableAt: "2026-05-17T00:00:00.000Z",
      },
      {
        type: "new-playable-episode",
        titleId: "anilist:9",
        mediaKind: "anime",
        title: "Anime Example",
        absoluteEpisode: 13,
        sourceId: "anilist",
        externalIds: { anilistId: "9", tmdbId: "77" },
        providerId: "allmanga",
        catalogSource: "anilist",
        availableAt: "2026-05-17T00:00:00.000Z",
      },
    ],
    "2026-05-17T00:01:00.000Z",
  );

  const rows = service.listActive();
  expect(rows).toHaveLength(2);

  const series = parseNotificationMediaItem(rows.find((row) => row.itemJson?.includes("tmdb:42"))!);
  expect(series).toMatchObject({
    mediaKind: "series",
    contentType: "series",
    titleId: "tmdb:42",
    season: 2,
    episode: 7,
    sourceId: "tmdb",
  });
  expect(series?.externalIds).toEqual({ tmdbId: "42" });
  expect(episodeInfoFromMediaItemIdentity(series!)).toEqual({
    season: 2,
    episode: 7,
    absoluteEpisode: undefined,
  });
  expect(titleInfoFromMediaItemIdentity(series!)).toMatchObject({
    id: "tmdb:42",
    type: "series",
    externalIds: { tmdbId: "42" },
  });

  const anime = parseNotificationMediaItem(
    rows.find((row) => row.itemJson?.includes("anilist:9"))!,
  );
  expect(anime).toMatchObject({
    mediaKind: "anime",
    titleId: "anilist:9",
    absoluteEpisode: 13,
  });
  expect(anime?.externalIds).toEqual({ anilistId: "9", tmdbId: "77" });
  // The anime lane resolves on the absolute number; the launch intent must
  // carry it or the wrong episode plays.
  expect(episodeInfoFromMediaItemIdentity(anime!)).toEqual({
    season: 1,
    episode: 13,
    absoluteEpisode: 13,
  });
  expect(titleInfoFromMediaItemIdentity(anime!)).toMatchObject({
    id: "anilist:9",
    type: "series",
    isAnime: true,
    externalIds: { anilistId: "9", tmdbId: "77" },
  });

  db.close();
});

test("delete is sticky: a re-emitted signal does not resurrect a deleted notification", () => {
  const db = openKunaiDatabase(":memory:");
  runMigrations(db, "data");
  const service = new NotificationService({
    repo: new NotificationRepository(db),
    getMutedTitleIds: () => new Set(),
  });

  const signal = {
    type: "download-failed" as const,
    titleId: "q1",
    mediaKind: "movie",
    title: "Dune",
    error: "network",
  };
  service.recordSignals([signal], "2026-06-16T00:00:00.000Z");
  const row = service.listActive()[0];
  expect(row?.dedupKey).toBe("download-failed:q1:-:-");

  service.delete(row!.dedupKey, "2026-06-16T00:01:00.000Z");
  expect(service.listActive()).toHaveLength(0);

  // The same signal fires again next cycle — it must stay gone.
  service.recordSignals([signal], "2026-06-16T00:02:00.000Z");
  expect(service.listActive()).toHaveLength(0);

  // A genuinely new session (different dedupKey) still appears.
  service.recordSignals([{ ...signal, titleId: "q2" }], "2026-06-16T00:03:00.000Z");
  expect(service.listActive().map((n) => n.dedupKey)).toEqual(["download-failed:q2:-:-"]);

  db.close();
});

test("NotificationService exposes a revision for render-safe snapshots", () => {
  const db = openKunaiDatabase(":memory:");
  runMigrations(db, "data");
  const service = new NotificationService({
    repo: new NotificationRepository(db),
    getMutedTitleIds: () => new Set(),
  });
  const revisions: number[] = [];
  const unsubscribe = service.subscribe(() => revisions.push(service.getRevision()));

  expect(service.getRevision()).toBe(0);
  service.recordSignals(
    [
      {
        type: "download-failed",
        titleId: "q1",
        mediaKind: "movie",
        title: "Dune",
        error: "network",
      },
    ],
    "2026-07-16T00:00:00.000Z",
  );
  service.markAllRead("2026-07-16T00:01:00.000Z");

  expect(revisions).toEqual([1, 2]);
  expect(service.getRevision()).toBe(2);

  unsubscribe();
  service.clearArchived();
  expect(revisions).toEqual([1, 2]);
  expect(service.getRevision()).toBe(3);
  db.close();
});

test("NotificationService passes complete inbox lists through and keeps limited paging", () => {
  const record = (dedupKey: string): NotificationRecord => ({
    id: dedupKey,
    dedupKey,
    kind: "new-episode",
    title: `T ${dedupKey}`,
    body: "b",
    createdAt: "2026-07-16T00:00:00.000Z",
    updatedAt: "2026-07-16T00:00:00.000Z",
  });

  const listActiveCalls: Array<readonly [number, number]> = [];
  const repoDouble = {
    listActive: (limit: number, offset: number) => {
      listActiveCalls.push([limit, offset] as const);
      return [record("active-3"), record("active-2")].slice(0, limit);
    },
    listAllActive: () => [record("active-3"), record("active-2"), record("active-1")],
    listAllArchived: () => [record("archived-2"), record("archived-1")],
  } as unknown as NotificationRepository;

  const service = new NotificationService({
    repo: repoDouble,
    getMutedTitleIds: () => new Set(),
  });

  expect(service.listAllActive().map((row) => row.dedupKey)).toEqual([
    "active-3",
    "active-2",
    "active-1",
  ]);
  expect(service.listAllArchived().map((row) => row.dedupKey)).toEqual([
    "archived-2",
    "archived-1",
  ]);

  expect(service.listActive(2)).toHaveLength(2);
  expect(listActiveCalls).toEqual([[2, 0]]);
});

test("NotificationService lifecycle: records, counts unread, archives", () => {
  const db = openKunaiDatabase(":memory:");
  runMigrations(db, "data");
  const service = new NotificationService({
    repo: new NotificationRepository(db),
    getMutedTitleIds: () => new Set(),
  });

  service.recordSignals(
    [
      {
        type: "download-failed",
        titleId: "q1",
        mediaKind: "movie",
        title: "Dune",
        error: "network",
      },
    ],
    "2026-06-14T01:00:00.000Z",
  );
  expect(service.countUnread()).toBe(1);
  service.markAllRead("2026-06-14T02:00:00.000Z");
  expect(service.countUnread()).toBe(0);

  const first = service.listActive(50, 0)[0];
  service.archive(first!.dedupKey, "2026-06-14T03:00:00.000Z");
  expect(service.listActive(50, 0)).toHaveLength(0);
  expect(service.listArchived(50, 0)).toHaveLength(1);

  db.close();
});

test("a download-failed notice stores its job id for an exact Retry", () => {
  const db = openKunaiDatabase(":memory:");
  runMigrations(db, "data");
  const service = new NotificationService({
    repo: new NotificationRepository(db),
    getMutedTitleIds: () => new Set(),
  });

  service.recordSignals(
    [
      {
        type: "download-failed",
        downloadJobId: "job-12",
        titleId: "anilist:1",
        mediaKind: "anime",
        title: "Frieren",
        absoluteEpisode: 12,
        error: "network",
      },
    ],
    "2026-05-17T00:01:00.000Z",
  );

  expect(JSON.parse(service.listActive()[0]?.itemJson ?? "{}")).toMatchObject({
    titleId: "anilist:1",
    absoluteEpisode: 12,
    downloadJobId: "job-12",
  });

  db.close();
});
