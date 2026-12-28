// What can be done with a title, the same words and order on every list

import type { Container } from "@/container";
import { getEpisodeIdentityKey, type MediaItemIdentity } from "@/domain/media/media-item-identity";
import {
  createContainerMediaActionRouter,
  mirrorListMembershipChange,
} from "@/services/media-actions/create-container-media-action-router";

import { addMediaItemToPickedPlaylist } from "../workflows/playlist-add-workflow";
import { canOpenDetails, openDetailsFromList } from "./launch-from-list";
import type { ListAction } from "./list-model";

export type TitleActionId =
  | "details"
  | "next"
  | "queue"
  | "playlist"
  | "save"
  | "favorite"
  | "follow"
  | "download";

const ORDER: readonly TitleActionId[] = [
  "details",
  "next",
  "queue",
  "save",
  "favorite",
  "follow",
  "playlist",
  "download",
];

export type TitleActionOptions = {
  readonly container: Container;
  readonly source: string;
  readonly onNotice: (notice: string) => void;
  readonly onChanged?: () => void;
  readonly omit?: readonly TitleActionId[];
  readonly online: boolean;
};

export function titleActions(
  item: MediaItemIdentity,
  options: TitleActionOptions,
): readonly ListAction[] {
  const { container, source, onNotice, onChanged, omit = [], online } = options;
  const router = createContainerMediaActionRouter(container);
  const run = async (actionId: Parameters<typeof router.run>[0]["actionId"]) => {
    const result = await router.run({ actionId, item, source });
    if (result.status === "unsupported") throw new Error(result.reason);
    onChanged?.();
  };
  const waiting =
    !omit.includes("queue") &&
    container.queueService
      ?.getUnplayed?.()
      .find(
        (entry) =>
          entry.status === "pending" &&
          getEpisodeIdentityKey(entry) === getEpisodeIdentityKey(item),
      );
  const saved = container.listService.isInWatchlist(item.titleId);
  const favorite = container.listService.isInFavorites(item.titleId);
  const following = container.followedTitleRepository.get(item.titleId)?.preference === "following";
  const episodic = item.contentType !== "movie" && item.mediaKind !== "movie";
  const video = item.mediaKind === "video";

  const actions: Record<TitleActionId, ListAction | null> = {
    details:
      canOpenDetails(container) && !video
        ? { id: "details", label: "Details", run: () => openDetailsFromList(container, item) }
        : null,
    next: { id: "next", label: "Play next", run: () => run("queue-next") },
    queue: waiting
      ? {
          id: "queue",
          label: "Remove from Queue",
          run: () => {
            const remove = () => container.queueService.remove(waiting.id);
            if (container.sessionUndo)
              container.sessionUndo.withQueueChange("Removed from Queue", "remove", remove);
            else remove();
            onChanged?.();
            onNotice("Removed from Queue");
          },
        }
      : { id: "queue", label: "Add to Queue", run: () => run("queue-end") },
    save: saved
      ? {
          id: "save",
          label: "Remove from watchlist",
          run: async () => {
            await removeFromList(container, item, "watchlist");
            onChanged?.();
          },
        }
      : { id: "save", label: "Save to watchlist", run: () => run("add-to-watchlist") },
    favorite: {
      id: "favorite",
      label: favorite ? "Remove from favorites" : "Add to favorites",
      run: () => run("toggle-favorite"),
    },
    follow:
      episodic && !video
        ? {
            id: "follow",
            label: following ? "Stop following" : "Follow new episodes",
            run: () => run(following ? "unfollow" : "follow"),
          }
        : null,
    playlist: {
      id: "playlist",
      label: "Add to a playlist",
      run: async () => {
        const added = await addMediaItemToPickedPlaylist(container, item);
        if (added) onNotice(`Added to ${added.playlistName}.`);
      },
    },
    download:
      online && container.config.downloadsEnabled
        ? {
            id: "download",
            label: "Download",
            run: async () => {
              await run("download");
              onNotice("Download added.");
            },
          }
        : null,
  };
  return ORDER.flatMap((id) => (omit.includes(id) ? [] : (actions[id] ?? [])));
}

/** Take a title off a list, undoable, and tell the tracker what is left. */
export async function removeFromList(
  container: Container,
  item: MediaItemIdentity,
  list: "watchlist" | "favorites",
): Promise<void> {
  const remove = () => container.listService.removeFromList(list, item.titleId);
  if (container.sessionUndo) {
    container.sessionUndo.withListItem(
      list,
      item.titleId,
      `Removed from ${list}`,
      "remove",
      remove,
    );
  } else {
    remove();
  }
  await mirrorListMembershipChange(container, item, {
    list: list === "watchlist" ? "watchlist" : "favorite",
    present: false,
  });
}
