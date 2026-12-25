import { episodeIdentityForHistory } from "@/app/playback/playback-history-identity";
import type { Container } from "@/container";
import type { MediaItemIdentity } from "@/domain/media/media-item-identity";
import type { MediaKind } from "@kunai/types";

import { historyLookup, type KnownTitle, type PhoneLibrary } from "./phone-library";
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
    if (present) this.container.listService.addToWatchlist(item);
    else this.container.listService.removeFromWatchlist(title.id);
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
    const { id, kind, externalIds } = historyLookup({ ...known, title });
    const { historyRepository } = this.container;
    const identity = {
      id,
      kind: kind as MediaKind,
      title: title.name,
      externalIds,
    };
    const number = episodeIdentityForHistory(title, episode);
    if (watched) historyRepository.markWatched(identity, number);
    else historyRepository.markUnwatched(identity, number);
  }

  /** Takes a title out of the history, under every number it was saved with. */
  forget(known: KnownTitle): void {
    const { historyRepository } = this.container;
    const rows = historyRepository.listByTitleIdentity(historyLookup(known));
    for (const id of new Set(rows.map(({ titleId }) => titleId))) historyRepository.deleteTitle(id);
  }
}
