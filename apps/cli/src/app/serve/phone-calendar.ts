import {
  loadCalendarResults,
  readSavedCalendar,
  type CalendarResultBundle,
} from "@/app/search/calendar-results";
import type { Container } from "@/container";
import {
  calendarEntries,
  calendarPart,
  calendarShortWhen,
  inCalendarTab,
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
  PhoneCalendarItem,
  PhoneCalendarTab,
  PhoneLane,
} from "./phone-types";

type CalendarItemDraft = { -readonly [K in keyof PhoneCalendarItem]: PhoneCalendarItem[K] };
type CalendarDraft = { -readonly [K in keyof PhoneCalendar]: PhoneCalendar[K] };

const TABS = [
  "all",
  "yours",
  "anime",
  "series",
  "films",
] as const satisfies readonly PhoneCalendarTab[];

export function parseCalendarTab(value: string | null | undefined): PhoneCalendarTab {
  return TABS.find((tab) => tab === value) ?? "all";
}

export type PhoneCalendarTiesContainer = {
  readonly listService: Pick<Container["listService"], "isInWatchlist">;
  readonly followedTitleRepository: Pick<Container["followedTitleRepository"], "get">;
  readonly historyRepository: Pick<Container["historyRepository"], "listByTitle">;
};

export type PhoneCalendarContainer = Parameters<typeof loadCalendarResults>[0] &
  Pick<Container, "followedTitleRepository" | "historyRepository">;

export type PhoneCalendarDeps = (
  | {
      readonly container: PhoneCalendarContainer;
      readonly load?: undefined;
      readonly readSaved?: undefined;
    }
  | {
      readonly container: PhoneCalendarTiesContainer;
      readonly load: (
        container: PhoneCalendarTiesContainer,
        signal: AbortSignal,
      ) => Promise<CalendarResultBundle>;
      readonly readSaved: (container: PhoneCalendarTiesContainer) => CalendarResultBundle | null;
    }
) & {
  readonly register: (result: SearchResult, lane: PhoneLane) => PhoneCard;
  readonly now?: () => number;
};

function knownIds(item: CalendarItem): readonly string[] {
  const other = item.continuation?.targetTitleId;
  return other && other !== item.titleId ? [item.titleId, other] : [item.titleId];
}

function tiesFor(container: PhoneCalendarTiesContainer): CalendarTies {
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

  return async function calendar(
    rawTab: PhoneCalendarTab,
    signal: AbortSignal,
  ): Promise<PhoneCalendar> {
    const tab: CalendarTabId = rawTab;
    const nowMs = now();
    let bundle: CalendarResultBundle;
    let stale = false;
    try {
      bundle = deps.load
        ? await deps.load(deps.container, signal)
        : await loadCalendarResults(deps.container, signal);
    } catch (error) {
      signal.throwIfAborted();
      const saved = deps.load ? deps.readSaved(deps.container) : readSavedCalendar(deps.container);
      if (!saved) throw error;
      bundle = saved;
      stale = true;
    }
    const all = calendarEntries(bundle.results, tiesFor(deps.container), nowMs);
    const filtered = all.filter((entry) => inCalendarTab(entry, tab));
    const grouped = new Map<string, PhoneCalendarGroup["items"][number][]>();
    for (const entry of filtered) {
      const lane: PhoneLane = entry.item.contentKind === "anime" ? "anime" : "screen";
      const card = deps.register(entry.result, lane);
      const part = calendarPart(entry.item);
      const list = grouped.get(entry.group) ?? [];
      const item: CalendarItemDraft = {
        id: entry.id,
        card,
        when: calendarShortWhen(entry),
        out: entry.out,
        watched: entry.watched,
      };
      if (part) item.part = part;
      if (entry.tie) item.tie = entry.tie;
      list.push(item);
      grouped.set(entry.group, list);
    }
    const response: CalendarDraft = {
      tab: rawTab,
      groups: [...grouped.entries()].map(([label, items]) => ({ label, items })),
    };
    if (bundle.missing.length > 0) response.missing = bundle.missing;
    if (bundle.savedAtMs) response.savedAt = new Date(bundle.savedAtMs).toISOString();
    if (stale) response.stale = true;
    return response;
  };
}
