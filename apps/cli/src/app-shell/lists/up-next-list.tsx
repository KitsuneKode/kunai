// Up Next: what plays, in the order it plays

import type { Container } from "@/container";
import { episodeMarkWord } from "@/domain/media/episode-marks";
import type { MediaItemIdentity } from "@/domain/media/media-item-identity";
import { normalizeMediaKind } from "@/domain/media/media-presentation";
import { isQueuedEpisode } from "@/domain/playback/resolve-next-up";
import { restoreQueueSessionWithResume } from "@/domain/queue/restore-queue-session";
import type { SessionState } from "@/domain/session/SessionState";
import type { QueueEntry } from "@/services/storage/storage-read-models";
import React, { useMemo, useState } from "react";

import { startFailureNote } from "../queue-failure-note";
import { buildQueueRestoreDeps } from "../queue-restore";
import type { StageTab } from "../stage/stage-parts";
import { promptPlaylistName } from "../workflows/playlist-name-prompt";
import { closeLists, isAfterPlaying, isPlaying, playQueueRow } from "./launch-from-list";
import { useListHost } from "./list-host-context";
import { REMOVE_ACTION, type ListAction, type ListRow } from "./list-model";
import { episodeLabel, kindLabel, plural } from "./list-words";
import { StageList } from "./stage-list";
import { titleActions } from "./title-actions";
import {
  shuffled,
  upNextArrangement,
  upNextGroups,
  upNextItems,
  type RunningSeries,
  type UpNextItem,
} from "./up-next-model";
import { useListReload } from "./use-list-reload";

export function queueRow(entry: QueueEntry, posterUrl?: string): ListRow {
  const kind = kindLabel(normalizeMediaKind(entry.mediaKind));
  const failed = startFailureNote(entry);
  const whole =
    entry.contentType !== "movie" &&
    kind.label !== "Film" &&
    kind.label !== "Video" &&
    episodeLabel(entry) === undefined;
  const facts =
    entry.status === "in-flight"
      ? "Starting"
      : (failed ?? (whole ? "Keeps going until it ends" : undefined));
  return {
    title: entry.title,
    part: episodeLabel({ ...entry, contentType: kind.label === "Film" ? "movie" : "series" }),
    kind,
    facts,
    tone: failed ? "warn" : undefined,
    about: facts ? [facts] : undefined,
    art: {
      titleId: entry.titleId,
      titleType: kind.label === "Video" ? undefined : entry.contentType,
      externalIds: entry.externalIds,
      isAnime: kind.label === "Anime",
      posterUrl,
    },
  };
}

function mediaItem(entry: QueueEntry): MediaItemIdentity {
  return {
    mediaKind: normalizeMediaKind(entry.mediaKind),
    contentType: entry.contentType,
    titleId: entry.titleId,
    title: entry.title,
    season: entry.season,
    episode: entry.episode,
    absoluteEpisode: entry.absoluteEpisode,
    externalIds: entry.externalIds,
  };
}

/** The series whose next episode comes before the rest of the queue, if there is one. */
export function runningSeries(
  state: Pick<SessionState, "currentTitle" | "currentEpisode" | "episodeNavigation" | "mode">,
  onScreen: boolean,
  hasWaiting: boolean,
): RunningSeries | null {
  const { currentTitle: title, episodeNavigation } = state;
  if (!onScreen || !title || title.type !== "series" || !episodeNavigation.hasNext) return null;
  // An episode picked from the queue hands over to the queue, not to its own series.
  if (hasWaiting && isQueuedEpisode(title.queuePlaybackIntent, state.currentEpisode)) return null;
  return {
    titleId: title.id,
    title: title.name,
    part: episodeNavigation.nextLabel,
    note: episodeNavigation.skipNote ?? episodeMarkWord(episodeNavigation.nextMark),
    mediaKind: title.isAnime || state.mode === "anime" ? "anime" : "series",
  };
}

export function UpNextList({
  container,
  state,
  tabs,
  tab,
  onTab,
}: {
  readonly container: Container;
  readonly state: SessionState;
  readonly tabs: readonly StageTab[];
  readonly tab: string;
  readonly onTab: (id: string) => void;
}) {
  const { online } = useListHost();
  const { queueService } = container;
  const [notice, setNotice] = useState<string | null>(null);
  const [version, reload] = useListReload(container);
  const playing = isPlaying(container);
  const onScreen = playing || state.autoNext !== null || isAfterPlaying();

  const items = useMemo(() => {
    const waiting = queueService.getUnplayed();
    return upNextItems(waiting, runningSeries(state, onScreen, waiting.length > 0));
    // oxlint-disable-next-line react/memo-dependencies, react-hooks/exhaustive-deps -- `version` says the queue changed
  }, [queueService, state, onScreen, version]);
  const groups = useMemo(() => upNextGroups(items), [items]);
  const posters = useMemo(() => new Map<string, string | undefined>(), []);
  const posterOf = (titleId: string) => {
    if (!posters.has(titleId)) {
      posters.set(titleId, container.historyRepository.getLatestForTitle(titleId)?.posterUrl);
    }
    return posters.get(titleId);
  };

  const change = (label: string, noun: string, run: () => void) => {
    if (container.sessionUndo) container.sessionUndo.withQueueChange(label, noun, run);
    else run();
    reload();
  };
  const arrange = (ids: readonly string[], moved: string, label = "Moved") =>
    change(label, "move", () => {
      const next = upNextArrangement(items, ids, moved);
      queueService.arrange(next.ids, next.ahead);
    });

  const waitingEntries = items.flatMap((item) => (item.kind === "row" ? [item.entry] : []));
  const ids = waitingEntries.map((entry) => entry.id);
  const aheadOf = () => items.findIndex((item) => item.kind === "series");

  const save = async () => {
    const name = await promptPlaylistName(container, {
      title: "Save Up Next as a playlist",
      subtitle: plural(waitingEntries.length, "title"),
    });
    if (!name) return;
    const playlist = container.durablePlaylistService.createPlaylist(name);
    for (const entry of waitingEntries) {
      container.durablePlaylistService.addItem(playlist.id, mediaItem(entry));
    }
    setNotice(`Saved as ${playlist.name}.`);
  };

  const older = waitingEntries.length === 0 ? queueService.listRecoverableSessions()[0] : undefined;
  const tools: readonly ListAction[] =
    waitingEntries.length > 0
      ? [
          ...(waitingEntries.length > 1
            ? [
                {
                  id: "shuffle",
                  label: "Shuffle Up Next",
                  run: () =>
                    change("Shuffled Up Next", "shuffle", () => {
                      queueService.arrange(shuffled(ids), Math.max(0, aheadOf()));
                    }),
                },
              ]
            : []),
          { id: "save-queue", label: "Save all as a playlist", run: save },
          {
            id: "clear",
            label: "Clear Up Next",
            confirm: `Take all ${waitingEntries.length} out of Up Next?`,
            run: () => change("Cleared Up Next", "clear", () => queueService.clear()),
          },
        ]
      : [
          ...(older
            ? [
                {
                  id: "restore",
                  label: `Bring back the last ${plural(older.itemCount, "title")}`,
                  run: () => {
                    restoreQueueSessionWithResume(buildQueueRestoreDeps(container), older.id);
                    reload();
                  },
                },
              ]
            : []),
          ...(container.listService.getWatchlist().length > 0
            ? [
                {
                  id: "fill",
                  label: "Fill from your watchlist",
                  run: () =>
                    change("Filled from your watchlist", "fill", () => {
                      queueService.refillFromWatchlist(container.listService);
                    }),
                },
              ]
            : []),
        ];

  const actionsOf = (item: UpNextItem): readonly ListAction[] => {
    if (item.kind === "series") {
      return [
        ...(playing
          ? [
              {
                id: "play",
                label: `Skip to ${item.series.part ?? "the next episode"}`,
                run: async () => {
                  const moved = await container.playerControl.nextCurrentPlayback("up-next");
                  if (!moved) throw new Error("The player is not ready to skip yet.");
                  closeLists(container);
                },
              },
            ]
          : []),
        ...(waitingEntries.length > 0
          ? [
              {
                id: "last",
                label: "Play Up Next first",
                run: () =>
                  change("Moved Up Next in front", "move", () => {
                    queueService.arrange(ids, ids.length);
                  }),
              },
            ]
          : []),
      ];
    }
    const { entry } = item;
    const at = items.indexOf(item);
    const others = items.filter((other) => other !== item).map((other) => other.id);
    const rest = titleActions(mediaItem(entry), {
      container,
      source: "queue",
      onNotice: setNotice,
      onChanged: reload,
      online,
      omit: ["next", "queue", "favorite"],
    });
    const remove: ListAction = {
      id: REMOVE_ACTION,
      label: "Remove from Up Next",
      run: () => change("Removed from Up Next", "remove", () => queueService.remove(entry.id)),
    };
    if (entry.status === "in-flight") return [remove];
    return [
      {
        id: "play",
        label: playing ? "Play instead" : "Play",
        run: () => playQueueRow(container, entry.id),
      },
      ...(at > 0
        ? [
            {
              id: "next",
              label: "Play next",
              run: () => arrange([entry.id, ...others], entry.id, "Plays next"),
            },
          ]
        : []),
      ...(at < items.length - 1
        ? [
            {
              id: "end",
              label: "Move to the end",
              run: () => arrange([...others, entry.id], entry.id),
            },
          ]
        : []),
      ...rest,
      remove,
    ];
  };

  return (
    <StageList
      name="Up Next"
      aside={
        waitingEntries.length === 0
          ? undefined
          : state.autoplaySessionPaused
            ? "Autoplay is paused"
            : `${waitingEntries.length} waiting`
      }
      tabs={tabs}
      tab={tab}
      onTab={onTab}
      items={items}
      idOf={itemId}
      textOf={itemText}
      rowOf={(item) =>
        item.kind === "row"
          ? queueRow(item.entry, posterOf(item.entry.titleId))
          : {
              title: item.series.title,
              part: item.series.part,
              kind: kindLabel(item.series.mediaKind),
              facts: [
                playing ? "You are watching this" : "You were watching this",
                item.series.note,
              ]
                .filter(Boolean)
                .join(", "),
              art: {
                titleId: item.series.titleId,
                titleType: "series",
                isAnime: item.series.mediaKind === "anime",
                posterUrl: posterOf(item.series.titleId),
              },
              about: ["It goes on to its end. What is below waits for it."],
            }
      }
      groupOf={(item) => groups.get(item.id)}
      actionsOf={actionsOf}
      tools={tools}
      onReorder={(order, moved) => arrange(order, moved)}
      notice={notice}
      empty={{
        title: "Nothing up next",
        line: "Add a title from any list and it plays when this one ends.",
      }}
    />
  );
}

function itemId(item: UpNextItem): string {
  return item.id;
}

function itemText(item: UpNextItem): string {
  if (item.kind === "series") return `${item.series.title} ${item.series.part ?? ""}`.toLowerCase();
  const { entry } = item;
  return `${entry.title} ${kindLabel(normalizeMediaKind(entry.mediaKind)).label} ${episodeLabel(entry) ?? ""}`.toLowerCase();
}
