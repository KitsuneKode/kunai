import { episodeIdentityForHistory } from "@/app/playback/playback-history-identity";
import type { Container } from "@/container";
import type { MediaItemIdentity } from "@/domain/media/media-item-identity";
import { resolveCanonicalCatalogTitleId } from "@kunai/core";
import type { MediaKind } from "@kunai/types";

import { historyLookup, isListed, type KnownTitle, type PhoneLibrary } from "./phone-library";
import type { PhoneEpisodeRef, PhoneShelf as Shelf } from "./phone-types";

/** What someone does with a title besides playing it: keep it, tick it off, forget it. */
export class PhoneShelf {
  constructor(
    private readonly container: Pick<Container, "listService" | "historyRepository">,
    private readonly library: Pick<PhoneLibrary, "savedCards" | "watchedCards" | "playable">,
    /** Told after My list has changed, so AniList and Trakt can follow. */
    private readonly onListed?: (item: MediaItemIdentity, present: boolean) => void,
  ) {}

  async all(signal: AbortSignal): Promise<Shelf> {
    return { saved: await this.library.savedCards(signal), watched: this.library.watchedCards() };
  }

  save(known: KnownTitle, present: boolean): void {
    const { title } = known;
    const item = {
      titleId: title.id,
      // SAFETY: `historyLookup` always names the kind, and only from the kinds there are.
      mediaKind: historyLookup(known).kind as MediaKind,
      contentType: title.type,
      title: title.name,
      externalIds: title.externalIds,
    } satisfies MediaItemIdentity;
    const { listService } = this.container;
    const already = listService.getWatchlist().filter((one) => isListed(one, known));
    if (!present) for (const { titleId } of already) listService.removeFromWatchlist(titleId);
    else if (already.length === 0) listService.addToWatchlist(item);
    this.onListed?.(item, present);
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
    for (const place of places)
      if (watched) historyRepository.markWatched(place.title, place.row);
      else historyRepository.markUnwatched(place.title, place.row);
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
