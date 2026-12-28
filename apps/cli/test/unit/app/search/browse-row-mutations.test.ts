import { expect, test } from "bun:test";

import { browseRowMutations } from "@/app/search/browse-row-mutations";
import type { Container } from "@/container";
import { QueueService } from "@/domain/queue/QueueService";
import type { SearchResult } from "@/domain/types";
import { openKunaiDatabase, QueueRepository, runMigrations } from "@kunai/storage";

test("the same action toggles Queue without losing neighbouring entries", async () => {
  const db = openKunaiDatabase(":memory:");
  runMigrations(db, "data");
  const queueService = new QueueService(new QueueRepository(db), "session");
  let reads = 0;
  // SAFETY: a partial container; adding to Up Next reads only the queue and the title preference.
  const container = {
    queueService,
    config: { animeTitlePreference: "english" },
  } as unknown as Container;
  const { onQueueSelected } = browseRowMutations(container, () => (reads += 1));
  // SAFETY: the catalog row a search returns, less the fields nothing here reads.
  const dune = { id: "438631", type: "movie", title: "Dune", year: "2021" } as SearchResult;

  await onQueueSelected?.(dune);
  const second = { ...dune, id: "other", title: "Other" };
  await onQueueSelected?.(second);
  expect(await onQueueSelected?.(dune)).toBe("Removed Dune from Queue");
  expect(queueService.getUnplayed().map((entry) => entry.title)).toEqual(["Other"]);
  const id = queueService.getUnplayed()[0]!.id;
  await onQueueSelected?.(second, id);
  expect(queueService.getUnplayed()).toEqual([]);
  expect(await onQueueSelected?.(second, id)).toBe("No longer queued");
  expect(reads).toBe(4);
  db.close();
});
