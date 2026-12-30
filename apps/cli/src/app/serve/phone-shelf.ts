import { episodeIdentityForHistory } from "@/app/playback/playback-history-identity";
import type { Container } from "@/container";
import type { MediaItemIdentity } from "@/domain/media/media-item-identity";
import { isFinished } from "@/services/continuation/history-progress";
import { resolveCanonicalCatalogTitleId } from "@kunai/core";
import type { HistoryProgress } from "@kunai/storage";
import type { MediaKind } from "@kunai/types";

import { historyLookup, isListed, type KnownTitle, type PhoneLibrary } from "./phone-library";
import type { PhoneEpisodeRef, PhoneQueueItem, PhoneShelf as Shelf } from "./phone-types";

type UndoEntry = {
  readonly known: KnownTitle;
  readonly episodes: readonly { readonly ref: PhoneEpisodeRef; readonly wasFinished: boolean }[];
  readonly createdKeys: readonly string[];
  readonly modifiedRows: readonly HistoryProgress[];
};

const MAX_UNDO = 20;

type PhoneShelfContainer = {
  readonly listService: Pick<
    Container["listService"],
    | "getWatchlist"
    | "addToWatchlist"
    | "removeFromWatchlist"
    | "getFavorites"
    | "addToFavorites"
    | "removeFromFavorites"
  >;
  readonly historyRepository: Pick<
    Container["historyRepository"],
    | "listByTitleIdentity"
    | "markWatched"
    | "markUnwatched"
    | "getProgress"
    | "deleteTitle"
    | "clear"
  > &
    Partial<Pick<Container["historyRepository"], "deleteProgressByKey" | "restoreProgressRow">>;
  readonly queueService?: Pick<
    Container["queueService"],
    "enqueueMediaItem" | "remove" | "getUnplayed" | "arrange" | "clear"
  >;
};

/** What someone does with a title besides playing it: keep it, tick it off, forget it. */
export class PhoneShelf {
  private readonly undos = new Map<string, UndoEntry>();

  constructor(
    private readonly container: PhoneShelfContainer,
    private readonly library: Pick<PhoneLibrary, "savedCards" | "watchedCards" | "playable"> &
      Partial<Pick<PhoneLibrary, "favoriteCards" | "queueItems" | "episodes">>,
    /** Told after My list has changed, so AniList and Trakt can follow. */
    private readonly onListed?: (item: MediaItemIdentity, present: boolean) => void,
    /** Told after Favorites has changed, so iPhone reconciliation can follow. */
    private readonly onFavorited?: (item: MediaItemIdentity, present: boolean) => void,
    /** Told after watched state is toggled manually, so trackers follow too. */
    private readonly onWatched?: (titleId: string, saved: HistoryProgress) => void,
  ) {}

  async all(signal: AbortSignal): Promise<Shelf> {
    const [saved, favorites] = await Promise.all([
      this.library.savedCards(signal),
      this.library.favoriteCards ? this.library.favoriteCards(signal) : Promise.resolve([]),
    ]);
    const queue = this.library.queueItems ? this.library.queueItems() : [];
    return {
      saved,
      favorites,
      queue,
      watched: this.library.watchedCards(),
    };
  }

  private itemOf(known: KnownTitle): MediaItemIdentity {
    const { title } = known;
    return {
      titleId: title.id,
      // SAFETY: `historyLookup` always names the kind, and only from the kinds there are.
      mediaKind: historyLookup(known).kind as MediaKind,
      contentType: title.type,
      title: title.name,
      externalIds: title.externalIds,
    } satisfies MediaItemIdentity;
  }

  save(known: KnownTitle, present: boolean): void {
    const item = this.itemOf(known);
    const { listService } = this.container;
    const already = listService.getWatchlist().filter((one) => isListed(one, known));
    if (!present) for (const { titleId } of already) listService.removeFromWatchlist(titleId);
    else if (already.length === 0) listService.addToWatchlist(item);
    this.onListed?.(item, present);
  }

  favorite(known: KnownTitle, present: boolean): void {
    const item = this.itemOf(known);
    const { listService } = this.container;
    const already = listService.getFavorites().filter((one) => isListed(one, known));
    if (!present) for (const { titleId } of already) listService.removeFromFavorites(titleId);
    else if (already.length === 0) listService.addToFavorites(item);
    this.onFavorited?.(item, present);
  }

  enqueue(known: KnownTitle, ref?: PhoneEpisodeRef): readonly PhoneQueueItem[] {
    const { queueService } = this.container;
    if (!queueService) return [];
    const item = this.itemOf(known);
    queueService.enqueueMediaItem(
      ref ? { ...item, season: ref.season, episode: ref.episode } : item,
      { placement: "end", source: "phone" },
    );
    return this.library.queueItems?.() ?? [];
  }

  removeQueue(id: string): readonly PhoneQueueItem[] {
    this.container.queueService?.remove(id);
    return this.library.queueItems?.() ?? [];
  }

  reorderQueue(order: readonly string[]): readonly PhoneQueueItem[] | null {
    const { queueService } = this.container;
    if (!queueService) return null;
    const waiting = new Set(queueService.getUnplayed().map((entry) => entry.id));
    if (order.length !== waiting.size || !order.every((id) => waiting.has(id))) return null;
    queueService.arrange(order, 0);
    return this.library.queueItems?.() ?? [];
  }

  clearQueue(): readonly PhoneQueueItem[] {
    this.container.queueService?.clear();
    return this.library.queueItems?.() ?? [];
  }

  /** An episode's number can differ between catalogs, so it is found the way playing it does. */
  async tick(
    known: KnownTitle,
    ref: PhoneEpisodeRef,
    watched: boolean,
    signal: AbortSignal,
  ): Promise<void> {
    const { title, episode } = await this.library.playable(known, ref, signal);
    const lookup = historyLookup({ ...known, title });
    const { kind, externalIds } = lookup;
    const { historyRepository } = this.container;
    const identity = {
      id: resolveCanonicalCatalogTitleId(lookup),
      kind: kind as MediaKind,
      title: title.name,
      externalIds,
    };
    const number = episodeIdentityForHistory(title, episode);
    // It may already be in the history under another catalog's number for the same title.
    const rows = historyRepository
      .listByTitleIdentity(lookup)
      .filter(
        (row) =>
          title.type === "movie" ||
          ((row.season ?? 1) === (number?.season ?? 1) &&
            (row.episode ?? row.absoluteEpisode) === (number?.episode ?? number?.absoluteEpisode)),
      )
      .map((row) => ({ title: { ...identity, id: row.titleId, kind: row.mediaKind }, row }));
    const places = rows.length > 0 ? rows : [{ title: identity, row: number }];
    for (const place of places) {
      if (watched) historyRepository.markWatched(place.title, place.row);
      else historyRepository.markUnwatched(place.title, place.row);
      if (this.onWatched) {
        const saved = historyRepository.getProgress(place.title, place.row);
        if (saved) this.onWatched(place.title.id, saved);
      }
    }
  }

  /** Marks a season or all episodes up to a given episode as watched, keeping an undo snapshot. */
  async markBulk(
    known: KnownTitle,
    key: string,
    input:
      | { readonly scope: "season"; readonly season: number }
      | { readonly scope: "up-to"; readonly season: number; readonly episode: number },
    signal: AbortSignal,
  ): Promise<{ readonly undoId: string; readonly count: number } | null> {
    if (!this.library.episodes || known.title.type !== "series") return null;
    const list = await this.library.episodes(key, input.season, signal);
    if (!list || list.length === 0) return null;
    const targets =
      input.scope === "season"
        ? list
        : list.filter((ep) => ep.season === input.season && ep.episode <= input.episode);
    if (targets.length === 0) return null;

    const beforeRows = this.container.historyRepository.listByTitleIdentity(historyLookup(known));
    const beforeByKey = new Map(beforeRows.map((row) => [row.key, row]));
    const existing = new Set(
      beforeRows
        .filter((row) => isFinished(row))
        .map((row) => `${row.season ?? 1}:${row.episode ?? row.absoluteEpisode}`),
    );
    const targetNums = new Set(targets.map((ep) => `${ep.season}:${ep.episode}`));
    const modifiedRows = beforeRows.filter(
      (row) =>
        !isFinished(row) &&
        targetNums.has(`${row.season ?? 1}:${row.episode ?? row.absoluteEpisode}`),
    );
    const snapshot: { ref: PhoneEpisodeRef; wasFinished: boolean }[] = [];
    for (const ep of targets) {
      const ref = { season: ep.season, episode: ep.episode };
      const wasFinished = ep.finished === true || existing.has(`${ref.season}:${ref.episode}`);
      snapshot.push({ ref, wasFinished });
      await this.tick(known, ref, true, signal);
    }
    const afterRows = this.container.historyRepository.listByTitleIdentity(historyLookup(known));
    const createdKeys = afterRows.filter((row) => !beforeByKey.has(row.key)).map((row) => row.key);
    const undoId = crypto.randomUUID();
    this.undos.set(undoId, { known, episodes: snapshot, createdKeys, modifiedRows });
    while (this.undos.size > MAX_UNDO) {
      const oldest = this.undos.keys().next().value;
      if (oldest) this.undos.delete(oldest);
      else break;
    }
    return { undoId, count: snapshot.length };
  }

  async undoBulk(undoId: string, signal: AbortSignal): Promise<boolean> {
    const entry = this.undos.get(undoId);
    if (!entry) return false;
    this.undos.delete(undoId);
    const { deleteProgressByKey, restoreProgressRow } = this.container.historyRepository;
    if (deleteProgressByKey && restoreProgressRow) {
      for (const key of entry.createdKeys)
        deleteProgressByKey.call(this.container.historyRepository, key);
      for (const row of entry.modifiedRows)
        restoreProgressRow.call(this.container.historyRepository, row);
      return true;
    }
    for (const item of entry.episodes) {
      if (!item.wasFinished) await this.tick(entry.known, item.ref, false, signal);
    }
    return true;
  }

  /** Takes a title out of the history, under every number it was saved with. */
  forget(known: KnownTitle): void {
    const { historyRepository } = this.container;
    const rows = historyRepository.listByTitleIdentity(historyLookup(known));
    for (const id of new Set(rows.map(({ titleId }) => titleId))) historyRepository.deleteTitle(id);
  }

  /** Clears the watch history. */
  clearHistory(): void {
    this.container.historyRepository.clear();
  }
}
