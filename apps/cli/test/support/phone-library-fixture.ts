import { PhoneLibrary, type PhoneCatalog } from "@/app/serve/phone-library";
import { PhoneShelf } from "@/app/serve/phone-shelf";
import type { Container } from "@/container";
import { ListService } from "@/domain/lists/ListService";
import { QueueService } from "@/domain/queue/QueueService";
import type { EpisodeMarksService } from "@/services/catalog/EpisodeMarksService";
import { ContinueWatchingService } from "@/services/continuation/ContinueWatchingService";
import { HistoryRepository, ListRepository, QueueRepository } from "@kunai/storage";

import { createTempStoreRegistry } from "../helpers/temp-store";
import { createContainerFixture } from "./container-fixture";

export const stores = createTempStoreRegistry();
export const TODAY = Date.parse("2026-12-26T00:00:00Z");
export const quiet = new AbortController().signal;

/** The phone's library over real, temporary storage. Call `stores.cleanup` after each test. */
export function library(
  catalog: Partial<PhoneCatalog> = {},
  similar: readonly object[] = [],
  filler: { episodeMarks?: EpisodeMarksService; skipFillerEpisodes?: boolean } = {},
) {
  const db = stores.db(stores.dir("phone-library"));
  const history = new HistoryRepository(db);
  const lists = new ListService(new ListRepository(db));
  const queue = new QueueService(new QueueRepository(db), "test");
  const { container } = createContainerFixture({
    historyRepository: history,
    continueWatchingService: new ContinueWatchingService(history),
    queueService: queue,
    episodeMarks: filler.episodeMarks ?? ({ peek: () => null } as never),
    listService: lists,
    recommendationService: {
      getForTitle: async () => ({ label: "", reason: "similar", items: similar }),
    } as never,
    config: {
      defaultMode: "series",
      provider: "demo",
      animeProvider: "demo-anime",
      skipFillerEpisodes: filler.skipFillerEpisodes ?? false,
      skipRecapEpisodes: false,
    } as Container["config"],
  });
  const watch = (id: string, title: string, at: number, completed = false) =>
    history.upsertProgress({
      title: { id, kind: "series", title },
      episode: { season: 2, episode: 3 },
      positionSeconds: at,
      durationSeconds: 3_000,
      completed,
      providerId: "demo",
      updatedAt: "2026-12-01T10:00:00.000Z",
      lastWatchedAt: "2026-12-01T10:00:00.000Z",
    });
  const answers: PhoneCatalog = {
    search: async () => ({ results: [], providerSearchFailures: [] }) as never,
    trending: async () => null as never,
    page: async () => null as never,
    seasons: async () => [1, 2],
    episodes: async () => null as never,
    ...catalog,
  };
  const phone = new PhoneLibrary(container, answers, () => TODAY);
  const listed: unknown[] = [];
  const shelf = new PhoneShelf(container, phone, ({ titleId }, present) => {
    listed.push([titleId, present]);
  });
  return { phone, lists, queue, watch, history, shelf, listed };
}
