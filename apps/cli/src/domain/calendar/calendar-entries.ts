// Pure calendar entry grouping, sorting, and human labels shared by terminal and phone.

import type { CalendarItem } from "@/domain/calendar/calendar-item";
import type { SearchResult } from "@/domain/types";

export type CalendarTabId = "all" | "yours" | "anime" | "series" | "films";

/** Why a title is yours. */
export type CalendarTie = "following" | "saved" | "watching";

export type CalendarEntry = {
  readonly id: string;
  readonly result: SearchResult;
  readonly item: CalendarItem;
  readonly tie: CalendarTie | undefined;
  readonly watched: boolean;
  readonly out: boolean;
  /** Days from today: 0 is today, -1 yesterday, undefined has no date. */
  readonly day: number | undefined;
  readonly group: string;
};

export type CalendarTies = {
  readonly tieOf: (item: CalendarItem) => CalendarTie | undefined;
  readonly watchedOf: (item: CalendarItem) => boolean;
};

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const WEEKDAY = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const DAY = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric" });

const DAY_MS = 86_400_000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const YOURS_TODAY = "Yours today";
const YOURS_WAITING = "Yours, already out";

function startOfDay(ms: number): number {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function daysBetween(from: number, to: number): number {
  return Math.round((startOfDay(to) - startOfDay(from)) / DAY_MS);
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** A bare date is that day here, not midnight in London the evening before. */
export function releaseMs(item: CalendarItem): number | undefined {
  const { releaseAt } = item;
  if (!releaseAt) return undefined;
  const at = Date.parse(DATE_ONLY.test(releaseAt) ? `${releaseAt}T00:00:00` : releaseAt);
  return Number.isFinite(at) ? at : undefined;
}

/** A date without a time is midnight somewhere, not a time anyone should be told. */
export function hasClock(item: CalendarItem): boolean {
  return item.releasePrecision === "timestamp" && releaseMs(item) !== undefined;
}

function headingFor(day: number | undefined, at: number | undefined): string {
  if (day === undefined || at === undefined) return "No date yet";
  if (day === 0) return "Today";
  if (day === 1) return "Tomorrow";
  if (day === -1) return "Yesterday";
  return DAY.format(at);
}

export function calendarEntries(
  results: readonly SearchResult[],
  ties: CalendarTies,
  now: number,
): readonly CalendarEntry[] {
  const entries = results.flatMap((result): readonly CalendarEntry[] => {
    const item = result.calendar;
    if (!item) return [];
    const at = releaseMs(item);
    const day = at === undefined ? undefined : daysBetween(now, at);
    // With a day and no hour, an episode dated today has not been seen to air yet.
    const outFrom = item.contentKind === "movie" ? 0 : -1;
    const out = at !== undefined && (hasClock(item) ? at <= now : (day ?? 1) <= outFrom);
    const tie = ties.tieOf(item);
    const watched = out && tie !== undefined && ties.watchedOf(item);
    const group =
      tie && !watched && day === 0
        ? YOURS_TODAY
        : tie && !watched && out
          ? YOURS_WAITING
          : headingFor(day, at);
    return [
      {
        id: `${item.titleId}|${item.season ?? ""}|${item.episode ?? ""}|${item.releaseAt ?? ""}`,
        result,
        item,
        tie,
        watched,
        out,
        day,
        group,
      },
    ];
  });
  return entries.toSorted(
    (a, b) =>
      section(a) - section(b) ||
      (a.group === b.group ? 0 : dayOrder(a) - dayOrder(b)) ||
      yoursFirst(a) - yoursFirst(b) ||
      // What you missed longest ago is furthest down.
      (a.group === YOURS_WAITING ? timeOf(b) - timeOf(a) : timeOf(a) - timeOf(b)),
  );
}

/** What has an hour comes in that order, and what only has a day follows it. */
function timeOf({ item }: CalendarEntry): number {
  return (releaseMs(item) ?? 0) + (hasClock(item) ? 0 : DAY_MS);
}

function section({ group, day }: CalendarEntry): number {
  if (group === YOURS_TODAY) return 0;
  if (group === YOURS_WAITING) return 1;
  if (day === undefined) return 3;
  return day >= 0 ? 2 : 4;
}

/** Forward from today, and backward from yesterday. */
function dayOrder({ day = 0 }: CalendarEntry): number {
  return Math.abs(day);
}

function yoursFirst({ tie, watched }: CalendarEntry): number {
  return tie && !watched ? 0 : 1;
}

/** The one answer people open this for, and nothing at all for someone with no titles in it. */
export function yoursToday(entries: readonly CalendarEntry[]): string | undefined {
  const yours = entries.filter((entry) => entry.tie !== undefined);
  if (yours.length === 0) return undefined;
  const today = yours.filter((entry) => entry.day === 0).length;
  return today > 0 ? `${today} of yours today` : "None of yours today";
}

export function inCalendarTab({ item, tie }: CalendarEntry, tab: CalendarTabId): boolean {
  switch (tab) {
    case "all":
      return true;
    case "yours":
      return tie !== undefined;
    case "anime":
      return item.contentKind === "anime";
    case "series":
      return item.contentKind === "series";
    case "films":
      return item.contentKind === "movie";
  }
}

/** "in 20 minutes", "in 3 hours". */
export function untilLabel(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  return minutes < 60
    ? `in ${plural(minutes, "minute")}`
    : `in ${plural(Math.round(minutes / 60), "hour")}`;
}

/** The whole answer to "when", as someone would say it. */
export function calendarWhen({ item, out, day }: CalendarEntry, now: number): string {
  const at = releaseMs(item);
  if (at === undefined || day === undefined) return "No date yet";
  const clock = hasClock(item) ? ` at ${CLOCK.format(at)}` : "";
  if (item.contentKind === "movie") return cinemaWhen(out, day, at);
  if (out) {
    if (day === 0) return clock ? `Out since ${CLOCK.format(at)}` : "Out today";
    return day === -1 ? "Out since yesterday" : `Out since ${WEEKDAY.format(at)}`;
  }
  if (day === 0)
    return clock ? `Comes out today${clock}, ${untilLabel(at - now)}` : "Comes out today";
  if (day === 1) return `Comes out tomorrow${clock}`;
  return `Comes out ${day < 7 ? WEEKDAY.format(at) : DAY.format(at)}${clock}`;
}

/** Concise time label when a section heading already names the day. */
export function calendarShortWhen({ item, out, day, group }: CalendarEntry): string {
  const at = releaseMs(item);
  if (at === undefined || day === undefined || group === "No date yet") return "";
  if (group === YOURS_WAITING) {
    if (item.contentKind === "movie") {
      return day === 0 ? "In cinemas" : `In cinemas since ${WEEKDAY.format(at)}`;
    }
    if (day === 0) return hasClock(item) ? `Out, ${CLOCK.format(at)}` : "Out";
    return day === -1 ? "Yesterday" : WEEKDAY.format(at);
  }
  if (item.contentKind === "movie") return "In cinemas";
  if (hasClock(item)) return out ? `Out, ${CLOCK.format(at)}` : CLOCK.format(at);
  return out ? "Out" : "";
}

/** The schedule lists films by the day cinemas get them. */
function cinemaWhen(out: boolean, day: number, at: number): string {
  if (out) return day === 0 ? "In cinemas from today" : `In cinemas since ${WEEKDAY.format(at)}`;
  if (day === 1) return "In cinemas from tomorrow";
  return `In cinemas from ${day < 7 ? WEEKDAY.format(at) : DAY.format(at)}`;
}

export function calendarPart(item: CalendarItem): string | undefined {
  if (item.contentKind === "movie") return undefined;
  if (item.episode === undefined) return item.season === undefined ? undefined : `S${item.season}`;
  return item.season === undefined ? `E${item.episode}` : `S${item.season} E${item.episode}`;
}
