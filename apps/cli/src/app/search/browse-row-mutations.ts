import type { BrowseShellProps } from "@/app-shell/browse-shell-props";
import type { HiddenTitlesControl } from "@/app-shell/types";
import type { Container } from "@/container";
import { titleKeys } from "@/domain/catalog/title-keys";
import { mediaItemFromSearchResult } from "@/domain/media/media-item-adapters";
import { getEpisodeIdentityKey } from "@/domain/media/media-item-identity";
import { youtubeCollection } from "@/domain/media/youtube-collection";
import type { SearchResult } from "@/domain/types";
import { createContainerMediaActionRouter } from "@/services/media-actions/create-container-media-action-router";
import { hiddenTitles } from "@/services/persistence/hidden-titles";
import { describeMirrorTargets, resolveMirrorTargets } from "@/services/sync/mirror-targets";

import { chooseSearchResultTitle } from "./browse-option-mappers";

type RowMutations = Pick<
  BrowseShellProps<SearchResult>,
  | "youtubeTarget"
  | "onQueueSelected"
  | "isQueued"
  | "onWatchlistSelected"
  | "isSaved"
  | "isFavorite"
  | "onFavoriteSelected"
  | "onFollowSelected"
  | "hiddenTitles"
>;

/** What a key or a click can change about the title in focus without leaving the list. */
export function browseRowMutations(
  container: Container,
  /** Home shows both lists, so it reads them again. */
  onListsChanged: () => void,
): RowMutations {
  const youtubeTarget = (value: SearchResult) => {
    const target = youtubeCollection(value);
    if (!target) return;
    return {
      kind: target.kind,
      open: () =>
        container.stateManager.dispatch({
          type: "OPEN_OVERLAY",
          overlay: { type: "youtube-list", id: target.id, title: target.title },
        }),
    };
  };
  return {
    youtubeTarget,
    isQueued: (result) =>
      container.queueService
        .getQueuedEpisodeKeys()
        .has(getEpisodeIdentityKey(mediaItemFromSearchResult(result))),
    onQueueSelected: async (result, entryId) => {
      const target = youtubeTarget(result);
      if (!entryId && target && target.kind !== "author") {
        target.open();
        return "";
      }
      const item = mediaItemFromSearchResult(result);
      const key = getEpisodeIdentityKey(item);
      const waiting = container.queueService
        .getUnplayed()
        .find((entry) => (entryId ? entry.id === entryId : getEpisodeIdentityKey(entry) === key));
      if (waiting) {
        if (waiting.status === "in-flight") return "Already starting";
        const remove = () => container.queueService.remove(waiting.id);
        const note = "Removed " + waiting.title + " from Queue";
        if (container.sessionUndo) container.sessionUndo.withQueueChange(note, "remove", remove);
        else remove();
        onListsChanged();
        return container.sessionUndo ? "" : note;
      }
      if (entryId) return "No longer queued";
      const router = createContainerMediaActionRouter(container);
      await router.run({ actionId: "add-to-up-next", item, source: "search" });
      onListsChanged();
      return container.sessionUndo ? "" : "Queued " + item.title;
    },
    isSaved: (result) =>
      container.listService.isInWatchlist(mediaItemFromSearchResult(result).titleId),
    onWatchlistSelected: async (result) => {
      const router = createContainerMediaActionRouter(container);
      const item = mediaItemFromSearchResult(result);
      await router.run({ actionId: "toggle-watchlist", item, source: "search" });
      onListsChanged();
      // The undo line already says it, with the way back.
      return "";
    },
    isFavorite: (result) =>
      container.listService.isInFavorites(mediaItemFromSearchResult(result).titleId),
    onFavoriteSelected: async (result) => {
      const router = createContainerMediaActionRouter(container);
      const item = mediaItemFromSearchResult(result);
      await router.run({ actionId: "toggle-favorite", item, source: "search" });
      // Read the state back rather than assuming which way it went: the
      // list is the authority, and the message has to match what is now
      // true or the next keypress reads as a no-op.
      const added = container.listService.isInFavorites(item.titleId);
      const title = chooseSearchResultTitle(result, container.config.animeTitlePreference);
      // The mirror ran during `router.run`, so this resolve hits the warm
      // crosswalk and reports the same targets the enqueue used. Saying
      // "saved here only" is the whole point: a title no tracker can
      // address used to look exactly like one that synced.
      const targets = await resolveMirrorTargets(container, item);
      const reach =
        describeMirrorTargets(targets) ??
        (container.syncService.getConnectedAdapters().length > 0
          ? "saved here only, trackers don't list it"
          : null);
      const note = `${added ? "♥ Added" : "Removed"} ${title} ${added ? "to" : "from"} favorites`;
      container.stateManager.dispatch({
        type: "SET_PLAYBACK_FEEDBACK",
        note: reach ? `${note}. ${reach}` : `${note}.`,
      });
      return reach ? `${note}. ${reach}` : `${note}.`;
    },
    onFollowSelected: async (result) => {
      const router = createContainerMediaActionRouter(container);
      await router.run({
        actionId: "follow",
        item: mediaItemFromSearchResult(result),
        source: "search",
      });
      container.stateManager.dispatch({
        type: "SET_PLAYBACK_FEEDBACK",
        note: `Following ${chooseSearchResultTitle(result, container.config.animeTitlePreference)}.`,
      });
    },
    hiddenTitles: hiddenTitlesControl(container),
  };
}

/** "Not interested", with the same key to take it back. */
function hiddenTitlesControl(
  container: Pick<Container, "stateManager" | "config" | "sessionUndo">,
): HiddenTitlesControl<SearchResult> {
  const keysOf = (result: SearchResult) =>
    titleKeys(result, container.stateManager.getState().mode === "anime" ? "anime" : "series");
  return {
    subscribe: hiddenTitles.subscribe,
    version: hiddenTitles.version,
    has: (result) => hiddenTitles.has(keysOf(result)),
    toggle: (result) => {
      const keys = keysOf(result);
      const title = chooseSearchResultTitle(result, container.config.animeTitlePreference);
      const hide = !hiddenTitles.has(keys);
      hiddenTitles.set(title, keys, hide);
      if (!hide) return `${title} can be suggested again`;
      if (!container.sessionUndo) return `Won't suggest ${title}`;
      container.sessionUndo.recordReversible(`Won't suggest ${title}`, "not interested", () =>
        hiddenTitles.set(title, keys, false),
      );
      return "";
    },
  };
}
