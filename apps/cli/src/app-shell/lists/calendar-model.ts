// The calendar as rows: yours first, then today, then the days after

import {
  calendarEntries,
  calendarPart,
  calendarWhen,
  hasClock,
  inCalendarTab,
  releaseMs,
  untilLabel,
  yoursToday,
  type CalendarEntry,
  type CalendarTabId,
  type CalendarTie,
  type CalendarTies,
} from "@/domain/calendar/calendar-entries";

import type { ListRow } from "./list-model";
import { kindLabel, sentence } from "./list-words";

export {
  calendarEntries,
  calendarPart,
  calendarWhen,
  inCalendarTab,
  yoursToday,
  type CalendarEntry,
  type CalendarTabId,
  type CalendarTie,
  type CalendarTies,
};

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

const TIE_WORDS = {
  following: "following",
  saved: "on your watchlist",
  watching: "watching",
} as const satisfies Record<CalendarTie, string>;

export function calendarRow(entry: CalendarEntry, now: number): ListRow {
  const { item, result, tie, watched, out, day } = entry;
  const at = releaseMs(item);
  const soon = !out && day === 0 && at !== undefined && hasClock(item);
  const state = watched
    ? "Watched"
    : item.contentKind === "movie"
      ? out
        ? "In cinemas"
        : ""
      : out
        ? "Out now"
        : soon
          ? sentence(untilLabel(at - now))
          : day === 0
            ? "Airs today"
            : "";
  return {
    title: item.title,
    part: calendarPart(item),
    end: at !== undefined && hasClock(item) ? CLOCK.format(at) : undefined,
    kind: kindLabel(item.contentKind),
    facts: sentence([state, tie && !watched ? TIE_WORDS[tie] : ""].filter(Boolean).join(", ")),
    tone: watched ? "done" : tie && out ? "new" : undefined,
    quiet: watched,
    about: [
      `${calendarWhen(entry, now)}${watched ? ". You have seen it" : ""}`,
      item.episodeTitle ?? "",
    ].filter(Boolean),
    art: {
      titleId: item.titleId,
      titleType: result.type,
      externalIds: result.externalIds,
      isAnime: item.contentKind === "anime",
    },
  };
}
