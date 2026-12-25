// History: one row per title, and Enter carries on where you left it

import type { Container } from "@/container";
import { mediaItemFromHistoryEntry } from "@/domain/media/media-item-adapters";
import type { MediaItemIdentity } from "@/domain/media/media-item-identity";
import {
  hasDualContinueSources,
  type ContinueSourcePreference,
} from "@/services/continuation/continuation-source";
import { historyEpisodeSkip } from "@/services/continuation/history-episode-skip";
import {
  correctedHistoryMediaKind,
  historyContentType,
  isFinished,
} from "@/services/continuation/history-progress";
import { readCatalogBoundsForHistoryEntries } from "@/services/history-metadata/history-catalog-seed";
import { markMediaItemWatched } from "@/services/media-actions/create-container-media-action-router";
import { enqueueReleaseReconciliation } from "@/services/release-reconciliation/enqueue-release-reconciliation";
import type { HistoryProgress } from "@/services/storage/storage-read-models";
import { applyYoutubeHistoryEnrichment } from "@/services/youtube/youtube-history-metadata";
import React, { useCallback, useEffect, useMemo, useState } from "react";

import { requestBrowseIdleContextRefresh } from "../browse-idle-context";
import { historyBucketFor, type HistoryPickerOptionsContext } from "../panel-data";
import { buildRootHistorySelection, type RootHistorySelection } from "../root-history-bridge";
import {
  readCachedHistoryNextReleases,
  readCachedHistoryProjections,
  readCachedHistoryReleaseSignals,
} from "../root-overlay-history-projections";
import { minutesLeft, watchedShare } from "../stage/home-titles";
import type { StageTab } from "../stage/stage-parts";
import { useListHost, useRemembered } from "./list-host-context";
import { REMOVE_ACTION, type ListAction, type ListRow } from "./list-model";
import { dayGroup, dayLabel, episodeLabel, kindLabel } from "./list-words";
import { playHistorySelection } from "./play-history-selection";
import { StageList } from "./stage-list";
import { titleActions } from "./title-actions";

export type HistoryTabId = "all" | "continue" | "new" | "finished";

const TABS: readonly StageTab[] = [
  { id: "all", label: "All" },
  { id: "continue", label: "Continue" },
  { id: "new", label: "New episodes" },
  { id: "finished", label: "Finished" },
];

const TAB_IDS: readonly HistoryTabId[] = ["all", "continue", "new", "finished"];

const BUCKET_TAB = {
  continue: "continue",
  "new-episodes": "new",
  completed: "finished",
} as const satisfies Record<ReturnType<typeof historyBucketFor>, HistoryTabId>;

/** More titles than anyone has watched. The list draws only what is on screen. */
const EVERY_TITLE = 50_000;
/** Asking the catalog about the whole past would be rude and useless. */
const RELEASE_CHECK_TITLES = 500;

export type HistoryItem = {
  readonly titleId: string;
  readonly entry: HistoryProgress;
};

export type HistoryData = {
  readonly items: readonly HistoryItem[];
  readonly context: HistoryPickerOptionsContext;
  readonly tabOf: ReadonlyMap<string, HistoryTabId>;
};

function readHistory(container: Container): HistoryData {
  return historyDataFor(container, container.historyRepository.listLatestByTitle(EVERY_TITLE));
}

/** Where someone is with each of these titles, and what is next. */
export function historyDataFor(
  container: Container,
  entries: readonly HistoryProgress[],
): HistoryData {
  const items = entries.map((entry): HistoryItem => ({ titleId: entry.titleId, entry }));
  const pairs = items.map(({ titleId, entry }): [string, HistoryProgress] => [titleId, entry]);
  const cached = container.releaseProgressCache.getByTitleIds(items.map((item) => item.titleId));
  const catalogBounds = readCatalogBoundsForHistoryEntries(
    pairs,
    cached,
    container.historyCatalogEpisodeCounts,
  );
  const context: HistoryPickerOptionsContext = {
    nextReleases: readCachedHistoryNextReleases(pairs, cached, historyEpisodeSkip(container)),
    projections: readCachedHistoryProjections(pairs, container, cached, catalogBounds),
    releaseSignals: readCachedHistoryReleaseSignals(pairs, cached),
    catalogBounds,
  };
  const tabOf = new Map(
    items.map(({ titleId, entry }) => [
      titleId,
      BUCKET_TAB[historyBucketFor(titleId, entry, context)],
    ]),
  );
  return { items, context, tabOf };
}

/** What Enter plays, and how the row says so. */
export function historyTarget(
  item: HistoryItem,
  context: HistoryPickerOptionsContext,
  preference: ContinueSourcePreference,
): {
  readonly selection: RootHistorySelection;
  readonly state: "resume" | "next" | "again";
  readonly part: string | undefined;
} {
  const { entry } = item;
  const selection = buildRootHistorySelection(item, context.nextReleases, context.projections, {
    sourcePreference: preference,
  });
  const contentType = historyContentType(entry);
  const target = selection.targetEpisode;
  const own = {
    contentType,
    season: entry.season,
    episode: entry.episode ?? entry.absoluteEpisode,
  };
  const advances =
    contentType === "series" &&
    target !== undefined &&
    (target.season !== (own.season ?? 1) || target.episode !== own.episode);
  if (!isFinished(entry) && !advances) {
    return { selection, state: "resume", part: episodeLabel(own) };
  }
  if (advances) {
    return { selection, state: "next", part: episodeLabel({ contentType, ...target }) };
  }
  return { selection, state: "again", part: episodeLabel(own) };
}

export function historyRow(
  item: HistoryItem,
  data: Pick<HistoryData, "context" | "tabOf">,
  preference: ContinueSourcePreference,
  now: number,
): ListRow {
  const entry = applyYoutubeHistoryEnrichment(item.entry);
  const target = historyTarget(item, data.context, preference);
  const contentType = historyContentType(entry);
  const fresh = data.tabOf.get(item.titleId) === "new";
  const upcoming = data.context.nextReleases?.get(item.titleId);
  const airs =
    upcoming?.status === "upcoming" && upcoming.releaseAt
      ? airDate(upcoming.releaseAt, now)
      : undefined;
  const downloaded = target.selection.localJobId ? "downloaded" : "";
  const left = minutesLeft(entry);
  const watched = episodeLabel({
    contentType,
    season: entry.season,
    episode: entry.episode ?? entry.absoluteEpisode,
  });
  const facts =
    target.state === "resume"
      ? [left ?? "Just started", downloaded]
      : target.state === "next"
        ? [fresh ? "New episode" : `Next after ${watched ?? "the last one"}`, downloaded]
        : [airs ? `Next episode ${airs}` : contentType === "movie" ? "Watched" : "Up to date"];
  return {
    title: entry.title,
    part: target.part,
    end: dayLabel(entry.updatedAt, now),
    kind: kindLabel(correctedHistoryMediaKind(entry)),
    facts: facts.filter(Boolean).join(", "),
    tone: target.state === "again" ? "done" : fresh && target.state === "next" ? "new" : undefined,
    progress: target.state === "resume" ? watchedShare(entry) : undefined,
    quiet: target.state === "again",
    art: {
      titleId: item.titleId,
      titleType: correctedHistoryMediaKind(entry) === "video" ? undefined : contentType,
      posterUrl: entry.posterUrl,
      externalIds: entry.externalIds,
      isAnime: correctedHistoryMediaKind(entry) === "anime",
    },
    about: [facts.filter(Boolean).join(", ")],
  };
}

const AIR_DAY = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const AIR_DATE = new Intl.DateTimeFormat(undefined, { month: "long", day: "numeric" });

export function airDate(iso: string, now: number): string | undefined {
  const at = Date.parse(iso);
  if (!Number.isFinite(at) || at < now) return undefined;
  return at - now < 6 * 86_400_000 ? AIR_DAY.format(at) : AIR_DATE.format(at);
}

export function playLabel(target: ReturnType<typeof historyTarget>): string {
  const part = target.part ? ` ${target.part}` : "";
  if (target.state === "resume") return `Resume${part}`;
  return target.state === "next" ? `Play${part}` : `Watch${part} again`;
}

export function HistoryList({
  container,
  initialTab,
}: {
  readonly container: Container;
  readonly initialTab: HistoryTabId;
}) {
  const { online } = useListHost();
  const [tab, setTab] = useRemembered("tab", TAB_IDS, initialTab);
  const [notice, setNotice] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [data, setData] = useState<HistoryData | null>(() => {
    try {
      return readHistory(container);
    } catch {
      return null;
    }
  });
  const reload = useCallback(() => {
    try {
      setData(readHistory(container));
      setFailure(null);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    }
  }, [container]);

  useEffect(() => {
    if (!data) reload();
    // Undo can bring back rows this list removed, and so can another surface.
    return container.sessionUndo?.subscribe(() => {
      reload();
      requestBrowseIdleContextRefresh();
    });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies, react-hooks/exhaustive-deps -- a failed first read is retried once
  }, [container, reload]);

  useEffect(() => {
    let live = true;
    enqueueReleaseReconciliation(
      container,
      container.historyRepository.listLatestByTitle(RELEASE_CHECK_TITLES),
      "history",
      undefined,
      { onComplete: () => (live ? reload() : undefined) },
    );
    return () => {
      live = false;
    };
  }, [container, reload]);

  const preference = container.config.getRaw().continueSourcePreference ?? "auto";
  const now = Date.now();
  const items = useMemo(
    () =>
      data
        ? data.items.filter((item) => tab === "all" || data.tabOf.get(item.titleId) === tab)
        : [],
    [data, tab],
  );

  const actionsOf = (item: HistoryItem): readonly ListAction[] => {
    if (!data) return [];
    const target = historyTarget(item, data.context, preference);
    const dual = hasDualContinueSources(data.context.projections?.get(item.titleId));
    const play = (sourceOverride?: "local" | "stream") => {
      const selection = sourceOverride
        ? buildRootHistorySelection(item, data.context.nextReleases, data.context.projections, {
            sourcePreference: preference,
            sourceOverride,
          })
        : target.selection;
      return playHistorySelection(container, selection, preference);
    };
    const media = mediaItemFromHistoryEntry(item.titleId, item.entry);
    // Queueing means what comes next, not the episode already behind you.
    const upcoming: MediaItemIdentity =
      target.state === "next" && target.selection.targetEpisode
        ? {
            ...media,
            season: target.selection.targetEpisode.season,
            episode: target.selection.targetEpisode.episode,
            absoluteEpisode: undefined,
          }
        : media;
    const finished = isFinished(item.entry);
    const watched = episodeLabel(media);
    const local = Boolean(target.selection.localJobId);
    const choices: readonly ListAction[] = !dual
      ? []
      : preference === "ask"
        ? [
            { id: "local", label: "Play the download", run: () => play("local") },
            { id: "stream", label: "Stream it", run: () => play("stream") },
          ]
        : [
            local
              ? { id: "stream", label: "Stream it instead", run: () => play("stream") }
              : { id: "local", label: "Play the download", run: () => play("local") },
          ];
    return [
      {
        id: "play",
        label: playLabel(target),
        run: () => play(),
        opensMenu: dual && preference === "ask",
      },
      ...choices,
      ...titleActions(upcoming, { container, source: "history", onNotice: setNotice, online }),
      {
        id: "watched",
        label: `Mark${watched ? ` ${watched}` : ""} as ${finished ? "not watched" : "watched"}`,
        run: () => markMediaItemWatched(container, media, !finished),
      },
      {
        id: REMOVE_ACTION,
        label: "Remove from history",
        run: () => {
          const remove = () => container.historyRepository.deleteTitle(item.titleId);
          if (container.sessionUndo) {
            container.sessionUndo.withHistory("Removed from history", "remove", remove);
          } else {
            remove();
            reload();
          }
        },
      },
    ];
  };

  return (
    <StageList
      name="History"
      tabs={TABS}
      tab={tab}
      onTab={setTab}
      items={items}
      idOf={historyId}
      textOf={historyText}
      rowOf={(item) =>
        data ? historyRow(item, data, preference, now) : { title: item.entry.title }
      }
      groupOf={(item) => dayGroup(item.entry.updatedAt, now)}
      actionsOf={actionsOf}
      notice={notice}
      empty={failure ? { title: "History did not open", line: failure, failed: true } : EMPTY[tab]}
    />
  );
}

const EMPTY = {
  all: { title: "Nothing watched yet", line: "Play something and it waits here for you." },
  continue: { title: "Nothing half finished", line: "What you stop part way through shows here." },
  new: { title: "No new episodes", line: "Series you watch show here when a new one airs." },
  finished: { title: "Nothing finished yet" },
} as const satisfies Record<HistoryTabId, { title: string; line?: string }>;

function historyId(item: HistoryItem): string {
  return item.titleId;
}

function historyText({ entry }: HistoryItem): string {
  const kind = kindLabel(correctedHistoryMediaKind(entry)).label;
  const part = entry.episode === undefined ? "" : `s${entry.season ?? 1} e${entry.episode}`;
  return `${entry.title} ${kind} ${part}`.toLowerCase();
}
