import { expect, test } from "bun:test";

import { browseRowMutations } from "@/app/search/browse-row-mutations";
import type { Container } from "@/container";
import { QueueService } from "@/domain/queue/QueueService";
import type { SearchResult } from "@/domain/types";
import { openKunaiDatabase, QueueRepository, runMigrations } from "@kunai/storage";

test("adding a title to Up Next twice keeps one, and says so", async () => {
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
  expect(await onQueueSelected?.(dune)).toBe("Dune is already in Up Next");

  expect(queueService.getUnplayed().map((entry) => entry.title)).toEqual(["Dune"]);
  expect(reads).toBe(1);
  db.close();
});
