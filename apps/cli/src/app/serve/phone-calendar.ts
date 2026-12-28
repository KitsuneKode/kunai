import {
  loadCalendarResults,
  readSavedCalendar,
  type CalendarResultBundle,
} from "@/app/search/calendar-results";
import type { Container } from "@/container";
import {
  calendarEntries,
  calendarPart,
  calendarWhen,
  inCalendarTab,
  yoursToday,
  type CalendarTabId,
  type CalendarTies,
} from "@/domain/calendar/calendar-entries";
import type { CalendarItem } from "@/domain/calendar/calendar-item";
import type { SearchResult } from "@/domain/types";
import { isFinished } from "@/services/continuation/history-progress";

import type {
  PhoneCard,
  PhoneCalendar,
  PhoneCalendarGroup,
  PhoneCalendarTab,
  PhoneLane,
} from "./phone-types";

const TABS: ReadonlySet<string> = new Set<PhoneCalendarTab>([
  "all",
  "yours",
  "anime",
  "series",
  "films",
]);

export function parseCalendarTab(value: string | null | undefined): PhoneCalendarTab {
  if (value && TABS.has(value)) return value as PhoneCalendarTab;
  return "all";
}

export type PhoneCalendarContainer = Parameters<typeof loadCalendarResults>[0] &
  Pick<Container, "followedTitleRepository" | "historyRepository">;

export type PhoneCalendarDeps = {
  readonly container: PhoneCalendarContainer;
  readonly register: (result: SearchResult, lane: PhoneLane) => PhoneCard;
  readonly now?: () => number;
  readonly load?: typeof loadCalendarResults;
  readonly readSaved?: typeof readSavedCalendar;
};

function knownIds(item: CalendarItem): readonly string[] {
  const other = item.continuation?.targetTitleId;
  return other && other !== item.titleId ? [item.titleId, other] : [item.titleId];
}

function tiesFor(container: PhoneCalendarContainer): CalendarTies {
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

export function createPhoneCalendar(deps: PhoneCalendarDeps) {
  const now = deps.now ?? Date.now;
  const load = deps.load ?? loadCalendarResults;
  const readSaved = deps.readSaved ?? readSavedCalendar;

  return async function calendar(
    rawTab: PhoneCalendarTab,
    signal: AbortSignal,
  ): Promise<PhoneCalendar> {
    const tab: CalendarTabId = rawTab;
    const nowMs = now();
    let bundle: CalendarResultBundle;
    let stale = false;
    try {
      bundle = await load(deps.container, signal);
    } catch (error) {
      signal.throwIfAborted();
      const saved = readSaved(deps.container);
      if (!saved) throw error;
      bundle = saved;
      stale = true;
    }
    const all = calendarEntries(bundle.results, tiesFor(deps.container), nowMs);
    const summary = yoursToday(all);
    const filtered = all.filter((entry) => inCalendarTab(entry, tab));
    const grouped = new Map<string, PhoneCalendarGroup["items"][number][]>();
    for (const entry of filtered) {
      const lane: PhoneLane = entry.item.contentKind === "anime" ? "anime" : "screen";
      const card = deps.register(entry.result, lane);
      const part = calendarPart(entry.item);
      const list = grouped.get(entry.group) ?? [];
      list.push({
        id: entry.id,
        card,
        ...(part ? { part } : {}),
        when: calendarWhen(entry, nowMs),
        ...(entry.tie ? { tie: entry.tie } : {}),
        out: entry.out,
        watched: entry.watched,
      });
      grouped.set(entry.group, list);
    }
    return {
      tab: rawTab,
      ...(summary ? { summary } : {}),
      groups: [...grouped.entries()].map(([label, items]) => ({ label, items })),
      ...(bundle.missing.length > 0 ? { missing: bundle.missing } : {}),
      ...(bundle.savedAtMs ? { savedAt: new Date(bundle.savedAtMs).toISOString() } : {}),
      ...(stale ? { stale: true as const } : {}),
    };
  };
}
