// What you kept: watchlist, favorites, and the series you follow

import type { Container } from "@/container";
import type { MediaItemIdentity } from "@/domain/media/media-item-identity";
import { normalizeMediaKind } from "@/domain/media/media-presentation";
import { createContainerMediaActionRouter } from "@/services/media-actions/create-container-media-action-router";
import { listTitleEntry } from "@/services/palette/collect-local-titles";
import type { ListItem, ReleaseProgressProjection } from "@/services/storage/storage-read-models";
import React, { useMemo, useState } from "react";

import type { StageTab } from "../stage/stage-parts";
import {
  airDate,
  historyDataFor,
  historyRow,
  historyTarget,
  playLabel,
  type HistoryData,
  type HistoryItem,
} from "./history-list";
import { playFromList } from "./launch-from-list";
import { useListHost, useRemembered } from "./list-host-context";
import { REMOVE_ACTION, type ListAction, type ListRow } from "./list-model";
import { kindLabel } from "./list-words";
import { playHistorySelection } from "./play-history-selection";
import { StageList } from "./stage-list";
import { removeFromList, titleActions, type TitleActionId } from "./title-actions";
import { useListReload } from "./use-list-reload";

export type SavedTabId = "watchlist" | "favorites" | "following";

const TAB_IDS: readonly SavedTabId[] = ["watchlist", "favorites", "following"];
const TABS: readonly StageTab[] = [
  { id: "watchlist", label: "Watchlist" },
  { id: "favorites", label: "Favorites" },
  { id: "following", label: "Following" },
];

const GROUPS = [
  "New episodes",
  "Started",
  "Not started",
  "Up to date",
  "Finished",
  "Notices off",
] as const;
type SavedGroup = (typeof GROUPS)[number];

export type SavedItem = {
  readonly item: MediaItemIdentity;
  readonly addedAt: string;
  readonly muted: boolean;
  readonly history: HistoryItem | undefined;
  readonly release: ReleaseProgressProjection | undefined;
  readonly group: SavedGroup;
};

function fromListItem(row: ListItem): Pick<SavedItem, "item" | "addedAt" | "muted"> {
  return {
    item: {
      mediaKind: normalizeMediaKind(row.mediaKind),
      contentType: row.contentType,
      titleId: row.titleId,
      title: row.title,
      externalIds: row.externalIds,
    },
    addedAt: row.addedAt,
    muted: false,
  };
}

function readTab(
  container: Container,
  tab: SavedTabId,
): readonly Pick<SavedItem, "item" | "addedAt" | "muted">[] {
  if (tab === "watchlist") return container.listService.getWatchlist().map(fromListItem);
  if (tab === "favorites") return container.listService.getFavorites().map(fromListItem);
  return (["following", "muted"] as const).flatMap((preference) =>
    container.followedTitleRepository.listByPreference(preference).map((row) => ({
      item: {
        mediaKind: normalizeMediaKind(row.mediaKind),
        contentType: "series" as const,
        titleId: row.titleId,
        title: row.title,
      },
      addedAt: row.updatedAt,
      muted: preference === "muted",
    })),
  );
}

function savedGroup(
  muted: boolean,
  titleId: string,
  data: HistoryData,
  history: HistoryItem | undefined,
  tab: SavedTabId,
): SavedGroup {
  if (muted) return "Notices off";
  if (!history) return "Not started";
  const at = data.tabOf.get(titleId);
  if (at === "new") return "New episodes";
  if (at === "continue") return "Started";
  return tab === "following" ? "Up to date" : "Finished";
}

export function readSaved(
  container: Container,
  tab: SavedTabId,
): { readonly items: readonly SavedItem[]; readonly data: HistoryData } {
  const rows = readTab(container, tab);
  const entries = rows.flatMap(
    (row) => container.historyRepository.getLatestForTitle(row.item.titleId) ?? [],
  );
  const data = historyDataFor(container, entries);
  const historyOf = new Map(data.items.map((item) => [item.titleId, item]));
  const releases = container.releaseProgressCache.getByTitleIds(
    rows.map((row) => row.item.titleId),
  );
  const items = rows.map((row): SavedItem => {
    const { titleId } = row.item;
    const history = historyOf.get(titleId);
    return {
      ...row,
      item: { ...row.item, externalIds: row.item.externalIds ?? history?.entry.externalIds },
      history,
      release: releases.get(titleId),
      group: savedGroup(row.muted, titleId, data, history, tab),
    };
  });
  return {
    // The groups in reading order; inside one, the newest saved first.
    items: GROUPS.flatMap((group) => items.filter((item) => item.group === group)),
    data,
  };
}

export function savedRow(
  saved: SavedItem,
  data: HistoryData,
  preference: Parameters<typeof historyRow>[2],
  now: number,
): ListRow {
  if (saved.history) {
    const row = historyRow(saved.history, data, preference, now);
    return { ...row, title: saved.item.title, end: undefined, quiet: saved.muted || row.quiet };
  }
  const { item, release } = saved;
  const airs = release?.nextAiringAt ? airDate(release.nextAiringAt, now) : undefined;
  return {
    title: item.title,
    kind: kindLabel(item.mediaKind),
    facts: airs ? `Next episode ${airs}` : "",
    quiet: saved.muted,
    about: airs ? [`Next episode ${airs}`] : [],
    art: {
      titleId: item.titleId,
      titleType: item.mediaKind === "video" ? undefined : item.contentType,
      externalIds: item.externalIds,
      isAnime: item.mediaKind === "anime",
    },
  };
}

const OMIT = {
  watchlist: ["save"],
  favorites: ["favorite"],
  following: ["follow"],
} as const satisfies Record<SavedTabId, readonly TitleActionId[]>;

export function SavedList({
  container,
  initialTab,
}: {
  readonly container: Container;
  readonly initialTab: SavedTabId;
}) {
  const { online } = useListHost();
  const [tab, setTab] = useRemembered("tab", TAB_IDS, initialTab);
  const [notice, setNotice] = useState<string | null>(null);
  const [version, reload] = useListReload(container);
  const { items, data } = useMemo(
    () => readSaved(container, tab),
    // oxlint-disable-next-line react/memo-dependencies, react-hooks/exhaustive-deps -- `version` says a list changed
    [container, tab, version],
  );
  const preference = container.config.getRaw().continueSourcePreference ?? "auto";
  const now = Date.now();

  const follow = async (item: MediaItemIdentity, actionId: "unfollow" | "mute" | "unmute") => {
    const result = await createContainerMediaActionRouter(container).run({
      actionId,
      item,
      source: "following",
    });
    if (result.status === "unsupported") throw new Error(result.reason);
    reload();
  };

  const actionsOf = (saved: SavedItem): readonly ListAction[] => {
    const { item, history } = saved;
    const target = history ? historyTarget(history, data.context, preference) : null;
    return [
      target
        ? {
            id: "play",
            label: playLabel(target),
            run: () => playHistorySelection(container, target.selection, preference),
          }
        : {
            id: "play",
            label: "Play",
            run: () =>
              playFromList(
                container,
                listTitleEntry(
                  { ...item, id: item.titleId, listId: tab, addedAt: saved.addedAt, sortOrder: 0 },
                  tab,
                ),
              ),
          },
      ...titleActions(item, {
        container,
        source: tab,
        onNotice: setNotice,
        onChanged: reload,
        online,
        omit: OMIT[tab],
      }),
      ...(tab === "following"
        ? [
            {
              id: "mute",
              label: saved.muted ? "Unmute its notices" : "Mute its notices",
              run: () => follow(item, saved.muted ? "unmute" : "mute"),
            },
            { id: REMOVE_ACTION, label: "Stop following", run: () => follow(item, "unfollow") },
          ]
        : [
            {
              id: REMOVE_ACTION,
              label: `Remove from ${tab}`,
              run: async () => {
                await removeFromList(container, item, tab);
                reload();
              },
            },
          ]),
    ];
  };

  return (
    <StageList
      name="Saved"
      aside={items.length > 0 ? `${items.length} title${items.length === 1 ? "" : "s"}` : undefined}
      tabs={TABS}
      tab={tab}
      onTab={setTab}
      items={items}
      idOf={(saved) => saved.item.titleId}
      textOf={savedText}
      rowOf={(saved) => savedRow(saved, data, preference, now)}
      groupOf={(saved) => saved.group}
      actionsOf={actionsOf}
      notice={notice}
      empty={EMPTY[tab]}
    />
  );
}

const EMPTY = {
  watchlist: {
    title: "Nothing saved yet",
    line: "Choose Save in a title's details and it waits here.",
  },
  favorites: { title: "No favorites yet", line: "Type /favorite on any title to keep it here." },
  following: {
    title: "Not following anything yet",
    line: "Follow a series and its new episodes show on home, here and in the calendar.",
  },
} as const satisfies Record<SavedTabId, { title: string; line: string }>;

function savedText({ item }: SavedItem): string {
  return `${item.title} ${kindLabel(item.mediaKind).label}`.toLowerCase();
}
