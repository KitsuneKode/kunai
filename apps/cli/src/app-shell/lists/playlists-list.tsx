// Your playlists, and what is inside one

import type { Container } from "@/container";
import type { MediaItemIdentity } from "@/domain/media/media-item-identity";
import { normalizeMediaKind } from "@/domain/media/media-presentation";
import { isFinished } from "@/services/continuation/history-progress";
import type {
  UserPlaylistItemRecord,
  UserPlaylistRecord,
} from "@/services/playlists/DurablePlaylistService";
import React, { useMemo, useState } from "react";

import type { StageTab } from "../stage/stage-parts";
import {
  exportDurablePlaylist,
  importDurablePlaylist,
} from "../workflows/playlist-exchange-workflow";
import { promptPlaylistName } from "../workflows/playlist-name-prompt";
import { playQueueRow } from "./launch-from-list";
import { useListHost } from "./list-host-context";
import { REMOVE_ACTION, type ListAction, type ListRow } from "./list-model";
import { episodeLabel, kindLabel, plural } from "./list-words";
import { StageList } from "./stage-list";
import { titleActions } from "./title-actions";
import { shuffled } from "./up-next-model";
import { useListReload } from "./use-list-reload";

export type PlaylistEntry = {
  readonly playlist: UserPlaylistRecord;
  readonly items: readonly UserPlaylistItemRecord[];
  /** Ids of the items already watched to the end. */
  readonly watched: ReadonlySet<string>;
};

function episodeKey(item: {
  readonly titleId: string;
  readonly season?: number;
  readonly episode?: number;
  readonly absoluteEpisode?: number;
}): string {
  return `${item.titleId}:${item.season ?? "-"}:${item.episode ?? item.absoluteEpisode ?? "-"}`;
}

function isWholeSeries(item: UserPlaylistItemRecord): boolean {
  return (
    item.mediaKind !== "movie" &&
    item.mediaKind !== "video" &&
    item.contentType !== "movie" &&
    item.episode === undefined &&
    item.absoluteEpisode === undefined
  );
}

export function readPlaylists(
  container: Pick<Container, "durablePlaylistService" | "historyRepository">,
): readonly PlaylistEntry[] {
  return container.durablePlaylistService.listPlaylists().map((playlist) => {
    const items = container.durablePlaylistService.listItems(playlist.id);
    const progress = container.historyRepository.listByTitleIds(items.map((item) => item.titleId));
    const finished = new Set(progress.filter(isFinished).map(episodeKey));
    const finishedTitles = new Set(progress.filter(isFinished).map((row) => row.titleId));
    return {
      playlist,
      items,
      watched: new Set(
        items
          .filter((item) =>
            // A film's history row may carry no episode, or episode 1.
            item.mediaKind === "movie" || item.contentType === "movie" || item.mediaKind === "video"
              ? finishedTitles.has(item.titleId)
              : !isWholeSeries(item) && finished.has(episodeKey(item)),
          )
          .map((item) => item.id),
      ),
    };
  });
}

/** What Enter plays: from the first one not watched yet, or all of it again. */
export function playlistRest(entry: PlaylistEntry): readonly UserPlaylistItemRecord[] {
  const from = entry.items.findIndex((item) => !entry.watched.has(item.id));
  return from <= 0
    ? entry.items
    : entry.items.slice(from).filter((item) => !entry.watched.has(item.id));
}

function artOf(item: UserPlaylistItemRecord | undefined): ListRow["art"] {
  if (!item) return undefined;
  return {
    titleId: item.titleId,
    titleType: item.mediaKind === "video" ? undefined : item.contentType,
    externalIds: item.externalIds,
    isAnime: item.mediaKind === "anime",
  };
}

function partOf(item: UserPlaylistItemRecord): string | undefined {
  const film = item.contentType === "movie" || item.mediaKind === "movie";
  return episodeLabel({ ...item, contentType: film ? "movie" : "series" });
}

const PREVIEW_TITLES = 5;

export function playlistRow(entry: PlaylistEntry): ListRow {
  const { items, watched } = entry;
  const names = [...new Set(playlistRest(entry).map((item) => item.title))];
  const count = items.length === 0 ? "Empty" : plural(items.length, "title");
  return {
    title: entry.playlist.name,
    facts: watched.size > 0 ? `${count}, ${watched.size} watched` : count,
    progress: watched.size > 0 && items.length > 0 ? watched.size / items.length : undefined,
    quiet: items.length === 0,
    art: artOf(playlistRest(entry)[0]),
    about:
      items.length === 0
        ? ["Add titles to it from any other list."]
        : [
            ...names.slice(0, PREVIEW_TITLES),
            ...(names.length > PREVIEW_TITLES ? [`and ${names.length - PREVIEW_TITLES} more`] : []),
          ],
  };
}

function mediaItem(item: UserPlaylistItemRecord): MediaItemIdentity {
  return {
    mediaKind: normalizeMediaKind(item.mediaKind),
    contentType: item.contentType,
    titleId: item.titleId,
    title: item.title,
    season: item.season,
    episode: item.episode,
    absoluteEpisode: item.absoluteEpisode,
    externalIds: item.externalIds,
  };
}

function playItems(container: Container, items: readonly UserPlaylistItemRecord[]): void {
  const [first] = container.durablePlaylistService.playItems(container.queueService, items);
  if (first) playQueueRow(container, first);
}

export function PlaylistsList({
  container,
  tabs,
  tab,
  onTab,
}: {
  readonly container: Container;
  readonly tabs: readonly StageTab[];
  readonly tab: string;
  readonly onTab: (id: string) => void;
}) {
  const { recall, remember } = useListHost();
  const service = container.durablePlaylistService;
  const [notice, setNotice] = useState<string | null>(null);
  const [version, reload] = useListReload(container);
  const [openId, setOpenId] = useState(() => recall("playlist") || null);
  const open = (id: string | null) => {
    remember("playlist", id ?? "");
    setNotice(null);
    setOpenId(id);
  };
  const entries = useMemo(
    () => readPlaylists(container),
    // oxlint-disable-next-line react/memo-dependencies, react-hooks/exhaustive-deps -- `version` says a playlist changed
    [container, version],
  );
  const opened = entries.find((entry) => entry.playlist.id === openId);
  if (opened) {
    return (
      <PlaylistItems
        key={opened.playlist.id}
        container={container}
        entry={opened}
        reload={reload}
        onBack={() => open(null)}
      />
    );
  }

  const queueAll = (entry: PlaylistEntry) => {
    const add = () => service.loadIntoQueue(container.queueService, entry.playlist.id);
    if (container.sessionUndo) {
      container.sessionUndo.withQueueChange("Added to Up Next", "add", add);
    } else add();
    setNotice(`${plural(entry.items.length, "title")} added to Up Next.`);
  };

  const remove = (entry: PlaylistEntry) => {
    const { playlist, items } = entry;
    service.deletePlaylist(playlist.id);
    container.sessionUndo?.recordInverse({
      label: `Deleted ${playlist.name}`,
      undoNoun: "delete",
      revert: () => {
        if (service.listPlaylists().some((other) => other.id === playlist.id)) {
          return { kind: "stale", reason: "that playlist is already back" };
        }
        service.restorePlaylist(playlist, items);
        return { kind: "reverted" };
      },
    });
    reload();
  };

  const sharing = container.featureFlags.playlistSharing;
  const actionsOf = (entry: PlaylistEntry): readonly ListAction[] => {
    const { items, watched, playlist } = entry;
    const begun = watched.size > 0 && watched.size < items.length;
    const rest = playlistRest(entry);
    const next = begun && rest[0] ? [rest[0].title, partOf(rest[0])].filter(Boolean).join(" ") : "";
    return [
      ...(items.length > 0
        ? [
            {
              id: "play",
              label: begun ? `Continue with ${next}` : watched.size > 0 ? "Play again" : "Play",
              run: () => playItems(container, rest),
            },
            ...(begun
              ? [
                  {
                    id: "restart",
                    label: "Play from the start",
                    run: () => playItems(container, items),
                  },
                ]
              : []),
            ...(items.length > 1
              ? [
                  {
                    id: "shuffle",
                    label: "Shuffle",
                    run: () => playItems(container, shuffled(items)),
                  },
                ]
              : []),
            { id: "queue", label: "Add to Up Next", run: () => queueAll(entry) },
            { id: "open", label: "See what is in it", run: () => open(playlist.id) },
          ]
        : []),
      {
        id: "rename",
        label: "Rename",
        run: async () => {
          const name = await promptPlaylistName(container, {
            title: "Rename playlist",
            subtitle: playlist.name,
            initialValue: playlist.name,
          });
          if (name && name !== playlist.name) service.renamePlaylist(playlist.id, name);
          reload();
        },
      },
      ...(sharing && items.length > 0
        ? [
            {
              id: "export",
              label: "Save to a file",
              run: () => exportDurablePlaylist(container, playlist).then(setNotice),
            },
          ]
        : []),
      { id: REMOVE_ACTION, label: "Delete playlist", run: () => remove(entry) },
    ];
  };

  const tools: readonly ListAction[] = [
    {
      id: "new",
      label: "New playlist",
      run: async () => {
        const name = await promptPlaylistName(container, {
          title: "New playlist",
          subtitle: "Name it, then add titles to it from any list",
        });
        if (name) service.createPlaylist(name);
        reload();
      },
    },
    ...(sharing
      ? [
          {
            id: "import",
            label: "Open a playlist file",
            run: async () => {
              setNotice(await importDurablePlaylist(container));
              reload();
            },
          },
        ]
      : []),
  ];

  return (
    <StageList
      name="Playlists"
      tabs={tabs}
      tab={tab}
      onTab={onTab}
      items={entries}
      idOf={(entry) => entry.playlist.id}
      textOf={playlistText}
      rowOf={playlistRow}
      actionsOf={actionsOf}
      tools={tools}
      notice={notice}
      empty={{
        title: "No playlists yet",
        line: "Make one here, or save Up Next as one.",
      }}
    />
  );
}

function playlistText(entry: PlaylistEntry): string {
  return [entry.playlist.name, ...entry.items.map((item) => item.title)].join(" ").toLowerCase();
}

function PlaylistItems({
  container,
  entry,
  reload,
  onBack,
}: {
  readonly container: Container;
  readonly entry: PlaylistEntry;
  readonly reload: () => void;
  readonly onBack: () => void;
}) {
  const { online } = useListHost();
  const [notice, setNotice] = useState<string | null>(null);
  const service = container.durablePlaylistService;
  const { items, watched, playlist } = entry;
  const currentIds = () => service.listItems(playlist.id).map((item) => item.id);

  const reorder = (ids: readonly string[]) => {
    const before = currentIds();
    service.reorderItems(playlist.id, ids);
    const after = currentIds().join();
    container.sessionUndo?.recordInverse({
      label: "Moved",
      undoNoun: "move",
      revert: () => {
        if (currentIds().join() !== after) {
          return { kind: "stale", reason: "the playlist changed since then" };
        }
        service.reorderItems(playlist.id, before);
        return { kind: "reverted" };
      },
    });
    reload();
  };
  const remove = (item: UserPlaylistItemRecord) => {
    service.removeItem(item.id);
    container.sessionUndo?.recordInverse({
      label: `Removed from ${playlist.name}`,
      undoNoun: "remove",
      revert: () => {
        const gone = !service.listPlaylists().some((other) => other.id === playlist.id);
        if (gone || currentIds().includes(item.id)) {
          return { kind: "stale", reason: "the playlist changed since then" };
        }
        service.restoreItem(item);
        return { kind: "reverted" };
      },
    });
    reload();
  };

  return (
    <StageList
      name={playlist.name}
      aside={plural(items.length, "title")}
      onBack={onBack}
      items={items}
      idOf={(item) => item.id}
      textOf={(item) => `${item.title} ${partOf(item) ?? ""}`.toLowerCase()}
      rowOf={(item): ListRow => ({
        title: item.title,
        part: partOf(item),
        kind: kindLabel(normalizeMediaKind(item.mediaKind)),
        facts: watched.has(item.id)
          ? "Watched"
          : isWholeSeries(item)
            ? "Keeps going until it ends"
            : undefined,
        quiet: watched.has(item.id),
        art: artOf(item),
      })}
      actionsOf={(item) => [
        {
          id: "play",
          label: "Play from here",
          run: () => playItems(container, items.slice(items.indexOf(item))),
        },
        ...titleActions(mediaItem(item), {
          container,
          source: "playlist",
          onNotice: setNotice,
          onChanged: reload,
          online,
          omit: ["favorite", "playlist"],
        }),
        { id: REMOVE_ACTION, label: "Remove from this playlist", run: () => remove(item) },
      ]}
      onReorder={reorder}
      notice={notice}
      empty={{ title: "This playlist is empty", line: "Add titles to it from any other list." }}
    />
  );
}
