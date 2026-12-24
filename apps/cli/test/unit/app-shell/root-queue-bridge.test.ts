import { afterEach, expect, test } from "bun:test";

import {
  claimQueuePlaybackLaunch,
  hasPendingRootQueueSelection,
  resolveRootQueueSelection,
  titleInfoFromQueuePlaybackLaunch,
  waitForRootQueueSelection,
} from "@/app-shell/root-queue-bridge";
import { QueueService } from "@/domain/queue/QueueService";
import { openKunaiDatabase, QueueRepository, runMigrations } from "@kunai/storage";

afterEach(() => {
  if (hasPendingRootQueueSelection()) {
    resolveRootQueueSelection(null);
  }
});

function setupQueue() {
  const db = openKunaiDatabase(":memory:");
  runMigrations(db, "data");
  const repo = new QueueRepository(db);
  repo.createQueueSession({
    id: "s",
    status: "active",
    createdAt: "2026-07-20T00:00:00.000Z",
    updatedAt: "2026-07-20T00:00:00.000Z",
  });
  const enqueue = (titleId: string, absoluteEpisode: number) =>
    repo.enqueue({
      title: titleId,
      mediaKind: "anime",
      titleId,
      absoluteEpisode,
      source: "manual",
      sessionId: "s",
    });
  const head = enqueue("head", 1);
  const selected = enqueue("selected", 13);
  const service = new QueueService(repo, "s");
  return { db, repo, service, head, selected };
}

test("claimQueuePlaybackLaunch claims row B via beginPlayback, not head", () => {
  const { db, repo, service, head, selected } = setupQueue();

  const launch = claimQueuePlaybackLaunch(service, selected.id);

  expect(launch).toEqual({
    title: "selected",
    intent: {
      queueEntryId: selected.id,
      titleId: "selected",
      mediaKind: "anime",
      absoluteEpisode: 13,
    },
  });
  expect(repo.getById(head.id)?.status).toBe("pending");
  expect(repo.getById(selected.id)?.status).toBe("in-flight");

  db.close();
});

test("Escape resolves null without mutating queue state", async () => {
  const { db, repo, head, selected } = setupQueue();
  const pending = waitForRootQueueSelection();

  resolveRootQueueSelection(null);
  await expect(pending).resolves.toBeNull();

  expect(repo.getById(head.id)?.status).toBe("pending");
  expect(repo.getById(selected.id)?.status).toBe("pending");
  expect(repo.getById(head.id)?.playedAt).toBeUndefined();
  expect(repo.getById(selected.id)?.playedAt).toBeUndefined();

  db.close();
});

test("a row that names an episode is a pick; a whole series asks where to start", () => {
  const { db, repo, service, selected } = setupQueue();
  const series = repo.enqueue({
    title: "Whole",
    mediaKind: "series",
    titleId: "whole",
    source: "manual",
    sessionId: "s",
  });
  const sourceOf = (id: string) => {
    const launch = claimQueuePlaybackLaunch(service, id);
    return launch && titleInfoFromQueuePlaybackLaunch(launch).launchSource;
  };

  expect(sourceOf(selected.id)).toBe("picked");
  expect(sourceOf(series.id)).toBeUndefined();
  db.close();
});
