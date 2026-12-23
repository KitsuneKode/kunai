// The calendar: what is new today that you follow, then the rest of the week
//
// It opens on the schedule kept from last time, so there is something to read
// at once, and the fresh one takes its place when it arrives.

import { resolveCalendarContinueSelection } from "@/app/search/calendar-continue-launch";
import {
  loadCalendarResults,
  readSavedCalendar,
  type CalendarLane,
  type CalendarResultBundle,
} from "@/app/search/calendar-results";
import type { Container } from "@/container";
import type { CalendarItem } from "@/domain/calendar/calendar-item";
import { mediaItemFromSearchResult } from "@/domain/media/media-item-adapters";
import type { MediaItemIdentity } from "@/domain/media/media-item-identity";
import { isFinished } from "@/services/continuation/history-progress";
import {
  collectReleaseReconciliationRows,
  enqueueReleaseReconciliation,
} from "@/services/release-reconciliation/enqueue-release-reconciliation";
import React, { useCallback, useEffect, useMemo, useState } from "react";

import { useCalendarNow } from "../hooks/use-calendar-now";
import type { StageTab } from "../stage/stage-parts";
import {
  calendarEntries,
  calendarPart,
  calendarRow,
  inCalendarTab,
  yoursToday,
  type CalendarEntry,
  type CalendarTabId,
  type CalendarTies,
} from "./calendar-model";
import { playExactly } from "./launch-from-list";
import { useListHost, useRemembered } from "./list-host-context";
import type { ListAction } from "./list-model";
import { kindLabel, whenLabel, sentence } from "./list-words";
import { playHistorySelection } from "./play-history-selection";
import { StageList } from "./stage-list";
import type { ListEmptyState } from "./stage-list-empty";
import { titleActions, type TitleActionId } from "./title-actions";
import { useListReload } from "./use-list-reload";

const TAB_IDS: readonly CalendarTabId[] = ["all", "yours", "anime", "series", "films"];
const TABS: readonly StageTab[] = [
  { id: "all", label: "All" },
  { id: "yours", label: "Yours" },
  { id: "anime", label: "Anime", tint: "anime" },
  { id: "series", label: "Series", tint: "series" },
  { id: "films", label: "Films", tint: "movie" },
];

const LANE_WORDS = {
  anime: "anime",
  series: "series",
  movie: "films",
} as const satisfies Record<CalendarLane, string>;

type Schedule = {
  readonly bundle: CalendarResultBundle | null;
  readonly loading: boolean;
  readonly failed: boolean;
};

function useSchedule(container: Container, online: boolean): readonly [Schedule, () => void] {
  const [schedule, setSchedule] = useState<Schedule>(() => ({
    bundle: readSavedCalendar(container),
    loading: online,
    failed: false,
  }));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!online) {
      setSchedule((current) => ({ ...current, loading: false }));
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setSchedule((current) => ({ ...current, loading: true, failed: false }));
    void loadCalendarResults(container, signal).then(
      (bundle) => {
        if (signal.aborted) return undefined;
        setSchedule({ bundle, loading: false, failed: false });
        enqueueReleaseReconciliation(
          container,
          collectReleaseReconciliationRows(container),
          "calendar",
          signal,
        );
        return undefined;
      },
      () => {
        if (!signal.aborted) {
          setSchedule((current) => ({ ...current, loading: false, failed: true }));
        }
        return undefined;
      },
    );
    return () => controller.abort();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- `attempt` is how it is tried again
  }, [container, online, attempt]);
  return [schedule, useCallback(() => setAttempt((count) => count + 1), [])];
}

/** The ids one title can be kept under: the schedule's own, and the one it was watched with. */
function knownIds(item: CalendarItem): readonly string[] {
  const other = item.continuation?.targetTitleId;
  return other && other !== item.titleId ? [item.titleId, other] : [item.titleId];
}

function tiesFor(container: Container): CalendarTies {
  return {
    tieOf: (item) => {
      const ids = knownIds(item);
      if (ids.some((id) => container.followedTitleRepository.get(id)?.preference === "following")) {
        return "following";
      }
      if (ids.some((id) => container.listService.isInWatchlist(id))) return "saved";
      return item.inHistory ? "watching" : undefined;
    },
    watchedOf: (item) =>
      knownIds(item).some((id) =>
        container.historyRepository
          .listByTitle(id)
          .some(
            (row) =>
              isFinished(row) &&
              (item.contentKind === "movie" ||
                ((row.episode ?? row.absoluteEpisode) === item.episode &&
                  (item.season === undefined || (row.season ?? 1) === item.season))),
          ),
      ),
  };
}

/** The episode on this row, not only its title. */
function mediaItemFor({ result, item }: CalendarEntry): MediaItemIdentity {
  const title = mediaItemFromSearchResult(result);
  if (item.contentKind === "movie") return title;
  return item.contentKind === "anime"
    ? { ...title, absoluteEpisode: item.episode }
    : { ...title, season: item.season, episode: item.episode };
}

function play(container: Container, entry: CalendarEntry): ListAction {
  const part = calendarPart(entry.item);
  const item = mediaItemFor(entry);
  const label = part ? `Play ${part}` : "Play";
  return {
    id: "play",
    label: entry.watched ? `Watch${part ? ` ${part}` : ""} again` : label,
    run: () => playExactly(container, item),
  };
}

/** Somewhere earlier in the series: offered beside the new episode, never in its place. */
function carryOn(container: Container, { result, item, out }: CalendarEntry): ListAction | null {
  const at = item.continuation;
  if (!at?.playable || at.episode === undefined) return null;
  if (out && at.episode === item.episode) return null;
  const part = at.season === undefined ? `E${at.episode}` : `S${at.season} E${at.episode}`;
  return {
    id: "continue",
    label: at.state === "resume" ? `Resume ${part}` : `Continue from ${part}`,
    run: async () => {
      const selection = resolveCalendarContinueSelection(container, result);
      if (!selection) throw new Error("That one could not be opened. Try it from History.");
      const preference = container.config.getRaw().continueSourcePreference ?? "auto";
      await playHistorySelection(container, selection, preference);
    },
  };
}

export function CalendarList({
  container,
  initialTab,
}: {
  readonly container: Container;
  readonly initialTab: CalendarTabId;
}) {
  const { online } = useListHost();
  const now = useCalendarNow();
  const [tab, setTab] = useRemembered("tab", TAB_IDS, initialTab);
  const [notice, setNotice] = useState<string | null>(null);
  const [{ bundle, loading, failed }, retry] = useSchedule(container, online);
  const [version, reload] = useListReload(container);
  const seen = bundle !== null;
  useEffect(() => {
    if (!seen) return;
    // Home marks what came out after this as new.
    return () => void stampVisit(container);
  }, [container, seen]);

  const entries = useMemo(
    () => calendarEntries(bundle?.results ?? [], tiesFor(container), now),
    // oxlint-disable-next-line react/memo-dependencies, react-hooks/exhaustive-deps -- `version` says a follow or a save changed
    [bundle, container, now, version],
  );
  const items = useMemo(() => entries.filter((entry) => inCalendarTab(entry, tab)), [entries, tab]);

  const actionsOf = (entry: CalendarEntry): readonly ListAction[] => {
    const { out, tie, item } = entry;
    const media = mediaItemFor(entry);
    const omit: TitleActionId[] = out ? [] : ["next", "queue", "download"];
    const title = titleActions(media, {
      container,
      source: "calendar",
      onNotice: setNotice,
      onChanged: reload,
      online,
      omit,
    });
    const more = carryOn(container, entry);
    const watch = tie ? undefined : title.find(({ id }) => id === keepId(item));
    const rest = title.filter((action) => action !== watch);
    // Cinemas get a film long before there is anything to stream, so keeping it comes first.
    if (out && watch && item.contentKind === "movie")
      return [watch, play(container, entry), ...rest];
    if (out) return [play(container, entry), ...(more ? [more] : []), ...title];
    // Nothing to play yet, so Enter keeps an eye on it instead.
    const perhaps = entry.day === 0 && item.releasePrecision === "date";
    return [
      ...(watch ? [watch] : []),
      ...(perhaps ? [play(container, entry)] : []),
      ...(more ? [more] : []),
      ...rest,
    ];
  };

  const missing = bundle?.missing ?? [];
  const partial = missing.map((lane) => LANE_WORDS[lane]).join(" and ");
  const saved = bundle?.savedAtMs;
  const status = loading
    ? null
    : !online
      ? "You are offline. This is the calendar from your last visit."
      : failed
        ? "The calendar did not load. This is the one from your last visit."
        : partial
          ? `${sentence(partial)} did not load.`
          : null;
  const tools: readonly ListAction[] =
    online && !loading && (failed || missing.length > 0)
      ? [{ id: "retry", label: "Try again", run: retry }]
      : [];

  return (
    <StageList
      name="Calendar"
      aside={
        loading && entries.length > 0
          ? "Checking for changes"
          : saved
            ? `From ${whenLabel(new Date(saved).toISOString(), now)}`
            : loading
              ? undefined
              : yoursToday(entries)
      }
      tabs={TABS}
      tab={tab}
      onTab={setTab}
      items={items}
      idOf={calendarId}
      textOf={calendarText}
      rowOf={(entry) => calendarRow(entry, now)}
      groupOf={(entry) => entry.group}
      actionsOf={actionsOf}
      tools={tools}
      loading={loading ? "Loading the calendar" : undefined}
      notice={notice ?? (items.length > 0 ? status : null)}
      empty={emptyFor(tab, { online, failed, hasAny: entries.length > 0 })}
    />
  );
}

async function stampVisit(container: Container): Promise<void> {
  try {
    await container.config.update({ lastCalendarVisitAt: Date.now() });
    await container.config.save();
  } catch {
    // Without it home calls a few things new once more.
  }
}

/** A series is followed; a film only has the one day, so it is saved. */
function keepId(item: CalendarItem): TitleActionId {
  return item.contentKind === "movie" ? "save" : "follow";
}

function emptyFor(
  tab: CalendarTabId,
  at: { readonly online: boolean; readonly failed: boolean; readonly hasAny: boolean },
): ListEmptyState {
  if (!at.hasAny && !at.online) {
    return { title: "You are offline", line: "The calendar shows here once you are back." };
  }
  if (!at.hasAny && at.failed) {
    return {
      title: "The calendar did not load",
      line: "Check your connection, then load it again.",
      failed: true,
    };
  }
  if (tab === "yours") {
    return {
      title: "Nothing of yours this week",
      line: "Follow a series from All and its episodes show here.",
    };
  }
  return { title: "Nothing this week" };
}

function calendarId(entry: CalendarEntry): string {
  return entry.id;
}

function calendarText({ item }: CalendarEntry): string {
  return `${item.title} ${item.episodeTitle ?? ""} ${kindLabel(item.contentKind).label}`.toLowerCase();
}
