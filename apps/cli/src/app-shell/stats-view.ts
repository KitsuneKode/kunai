// What the Stats page says, worked out before anything is drawn

import { localDayKey } from "@/domain/calendar/local-day";
import type { DailyKindMix, TypeBreakdown, WatchStats } from "@/domain/lists/StatsService";
import { ALL_TIME_STATS_WINDOW_DAYS } from "@/domain/lists/StatsService";

import { heatBucket } from "./format/heatmap";
import { plainModeEnabled } from "./plain-mode";
import { contentTintColor, dayKindColor, palette, strengthColor } from "./shell-theme";

export const STATS_TABS = ["overview", "titles", "insights"] as const;
export type StatsTab = (typeof STATS_TABS)[number];

export const STATS_RANGES = ["all", "7d", "30d"] as const;
export type StatsRange = (typeof STATS_RANGES)[number];

export const STATS_KINDS = ["all", "anime", "series", "movie", "video"] as const;
export type StatsKind = (typeof STATS_KINDS)[number];

export const STATS_TAB_LABELS = ["Overview", "Titles", "Habits"] as const;
const STATS_RANGE_LABELS = ["All time", "7 days", "30 days"] as const;
const STATS_KIND_LABELS = ["Everything", "Anime", "Series", "Films", "YouTube"] as const;

export const STATS_RANGE_DAYS: Record<StatsRange, number> = {
  all: ALL_TIME_STATS_WINDOW_DAYS,
  "7d": 7,
  "30d": 30,
};

const DAY_LABELS = ["", "Mon", "", "Wed", "", "Fri", ""] as const;
const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
/** Shape carries the amount where a terminal has no colour to do it. */
const HEAT_CHARS = ["·", "░", "▒", "▓", "█"] as const;

const COMPARISONS = [
  { label: "the extended Lord of the Rings trilogy", minutes: 682 },
  { label: "a 12-episode season of anime", minutes: 288 },
  { label: "every Harry Potter film", minutes: 1_179 },
  { label: "all of Breaking Bad", minutes: 2_780 },
] as const;

export type StatsFact = { readonly label: string; readonly value: string };

export type StatsBarRow = {
  readonly id: string;
  readonly label: string;
  /** Against the longest bar in its list. */
  readonly share: number;
  readonly meta: string;
  readonly color: string;
};

type HeatCell = { readonly char: string; readonly color: string };

export type StatsView = {
  readonly tab: StatsTab;
  readonly rangeLabels: readonly string[];
  readonly rangeIndex: number;
  readonly kindLabels: readonly string[];
  readonly kindIndex: number;
  readonly empty: { readonly title: string; readonly text: string } | null;
  readonly hero: string;
  readonly heroLine: string;
  readonly facts: readonly StatsFact[];
  readonly habits: readonly StatsFact[];
  readonly mix: readonly {
    readonly label: string;
    readonly color: string;
    readonly share: number;
  }[];
  readonly showMix: boolean;
  readonly heatmap: {
    readonly months: string;
    readonly days: readonly { readonly key: string; readonly label: string }[];
    readonly weeks: readonly { readonly start: string; readonly cells: readonly HeatCell[] }[];
  } | null;
  readonly titles: readonly StatsBarRow[];
  readonly genres: readonly StatsBarRow[];
  readonly genreNote: string | null;
};

function pick<T>(values: readonly [T, ...T[]], index: number): T {
  return values[Math.max(0, Math.min(values.length - 1, index))] ?? values[0];
}

export const statsTabFromIndex = (index: number): StatsTab => pick(STATS_TABS, index);
export const statsRangeFromIndex = (index: number): StatsRange => pick(STATS_RANGES, index);
export const statsKindFromIndex = (index: number): StatsKind => pick(STATS_KINDS, index);

function count(value: number, one: string, many = `${one}s`): string {
  return `${value} ${value === 1 ? one : many}`;
}

function duration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours >= 100) return `${hours}h`;
  if (hours === 0) return `${minutes}m`;
  return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
}

function shortDate(date: string): string {
  const parsed = new Date(`${date}T12:00:00`);
  if (!Number.isFinite(parsed.getTime())) return date;
  return parsed.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function kindMix(rows: readonly DailyKindMix[], date: string) {
  const row = rows.find((entry) => entry.date === date);
  if (!row) return null;
  return {
    anime: row.animeSeconds,
    series: row.seriesSeconds,
    movie: row.movieSeconds,
    video: row.videoSeconds,
  };
}

function buildHeatmap(
  stats: WatchStats,
  kind: StatsKind,
  weekCount: number,
  now: Date,
): NonNullable<StatsView["heatmap"]> {
  const watched = new Map(
    // Marked watched by hand counts, though it took no time.
    stats.heatmap.map((day) => [day.date, day.totalSeconds || Math.min(day.watchedCount, 1)]),
  );
  const most = Math.max(...stats.heatmap.map((day) => day.totalSeconds), 1);
  const plain = plainModeEnabled() || palette.accent === "";
  const day = new Date(now);
  // Noon, so a clock change never repeats or skips a date.
  day.setHours(12, 0, 0, 0);
  const last = day.getTime();
  day.setDate(day.getDate() - day.getDay() - (weekCount - 1) * 7);

  const weeks: { start: string; cells: HeatCell[] }[] = [];
  let months = "";
  let month = -1;
  for (let week = 0; week < weekCount; week += 1) {
    const start = localDayKey(day);
    if (day.getMonth() !== month && months.length <= week * 2) {
      month = day.getMonth();
      months = `${months.padEnd(week * 2)}${day.toLocaleDateString("en-US", { month: "short" })} `;
    }
    const cells: HeatCell[] = [];
    for (let at = 0; at < 7; at += 1) {
      const date = localDayKey(day);
      const bucket = heatBucket(watched.get(date) ?? 0, most);
      const tint =
        kind === "all" ? dayKindColor(kindMix(stats.dailyKindMix, date)) : contentTintColor(kind);
      cells.push({
        char: day.getTime() > last ? " " : plain ? (HEAT_CHARS[bucket] ?? "·") : "■",
        color: bucket === 0 ? palette.line : strengthColor(bucket, tint),
      });
      day.setDate(day.getDate() + 1);
    }
    weeks.push({ start, cells });
  }
  return {
    months: months.slice(0, weekCount * 2).trimEnd(),
    days: DAY_KEYS.map((key, at) => ({ key, label: DAY_LABELS[at] ?? "" })),
    weeks,
  };
}

function buildMix(breakdown: TypeBreakdown): StatsView["mix"] {
  const parts = [
    { label: "Anime", color: contentTintColor("anime"), seconds: breakdown.animeSeconds },
    { label: "Series", color: contentTintColor("series"), seconds: breakdown.seriesSeconds },
    { label: "Films", color: contentTintColor("movie"), seconds: breakdown.movieSeconds },
    { label: "YouTube", color: contentTintColor("video"), seconds: breakdown.videoSeconds },
  ];
  const total = parts.reduce((sum, part) => sum + part.seconds, 0);
  return parts
    .filter((part) => part.seconds > 0)
    .map(({ label, color, seconds }) => ({ label, color, share: seconds / total }));
}

/** The one comparison that lands closest to a whole number. */
function comparison(seconds: number): string | null {
  const minutes = seconds / 60;
  const best = COMPARISONS.map(({ label, minutes: length }) => {
    const times = Math.max(1, Math.round(minutes / length));
    return {
      label,
      times,
      off: Math.abs(minutes / length - times),
      long: minutes / length >= 0.75,
    };
  })
    .filter((entry) => entry.long)
    .toSorted((left, right) => left.off - right.off)[0];
  if (!best) return null;
  return best.times === 1
    ? `About as long as ${best.label}.`
    : `Enough for ${best.label} ${best.times} times.`;
}

function bars(
  rows: readonly {
    readonly id: string;
    readonly label: string;
    readonly seconds: number;
    readonly meta: string;
    readonly color: string;
  }[],
): StatsBarRow[] {
  const most = Math.max(...rows.map((row) => row.seconds), 1);
  return rows.map(({ seconds, ...row }) => ({ ...row, share: seconds / most }));
}

export function buildStatsView(input: {
  readonly stats: WatchStats;
  readonly tab: StatsTab;
  readonly range: StatsRange;
  readonly kind: StatsKind;
  readonly space: { readonly width: number; readonly rows: number };
  readonly sourceName?: (id: string) => string;
  readonly now?: Date;
}): StatsView {
  const { stats, tab, range, kind, space } = input;
  const width = Math.min(space.width, 112);
  const paired = width >= 84;
  const nothing = stats.totalEpisodes === 0 && stats.totalSeconds === 0;
  const hours = Math.floor(stats.totalSeconds / 3600);

  // The choices take one row or two, with one of air under them.
  let spare = space.rows - (paired ? 2 : 3);
  // The big number, its line, and the facts are always there.
  spare -= 3 + 1 + 5;
  const mix = buildMix(stats.typeBreakdown);
  const showMix = mix.length > 1 && spare >= 3;
  if (showMix) spare -= 3;
  const showYear = tab === "overview" && stats.heatmap.length > 0 && width >= 60 && spare >= 9;
  if (showYear) spare -= 9;
  const beside = paired ? 4 : Math.max(0, spare - 2);
  const titleCount = tab === "titles" ? space.rows - 4 : tab === "overview" ? beside : 0;

  const peak = stats.hourOfDay.toSorted((left, right) => right.totalSeconds - left.totalSeconds)[0];
  const sources = stats.providerBreakdown
    .slice(0, 3)
    .map((row) => input.sourceName?.(row.providerId) ?? row.providerId)
    .join(", ");
  const compared = comparison(stats.totalSeconds);

  return {
    tab,
    rangeLabels: STATS_RANGE_LABELS,
    rangeIndex: STATS_RANGES.indexOf(range),
    kindLabels: STATS_KIND_LABELS,
    kindIndex: STATS_KINDS.indexOf(kind),
    empty: nothing
      ? range === "all" && kind === "all"
        ? { title: "Nothing watched yet", text: "Finish an episode or a film and it counts here." }
        : { title: "Nothing here", text: "You watched nothing like this in that time." }
      : null,
    hero:
      hours > 0
        ? `${count(hours, "hour")} watched`
        : `${count(Math.floor(stats.totalSeconds / 60), "minute")} watched`,
    heroLine: [
      stats.totalEpisodes > 0
        ? `${count(stats.totalEpisodes, "video")} on ${count(stats.activeDays, "day")}.`
        : "Nothing finished yet.",
      compared,
    ]
      .filter(Boolean)
      .join(" "),
    facts: [
      {
        label: "In a row",
        value:
          stats.streakDays > 0
            ? `${count(stats.streakDays, "day")}, longest ${stats.longestStreak}`
            : `Longest ${count(stats.longestStreak, "day")}`,
      },
      {
        label: "On a day you watch",
        value: duration(stats.totalSeconds / Math.max(1, stats.activeDays)),
      },
      ...(stats.mostActiveDay
        ? [{ label: "Busiest day", value: shortDate(stats.mostActiveDay) }]
        : []),
      ...(stats.seriesCompleted > 0
        ? [{ label: "Finished", value: count(stats.seriesCompleted, "series", "series") }]
        : []),
    ],
    habits: [
      ...(peak ? [{ label: "Usual hour", value: `${String(peak.hour).padStart(2, "0")}:00` }] : []),
      { label: "Watched to the end", value: `${Math.round(stats.completionRate * 100)}%` },
      { label: "Finished", value: count(stats.seriesCompleted, "series", "series") },
      ...(sources ? [{ label: "Mostly from", value: sources }] : []),
    ],
    mix,
    showMix,
    heatmap: showYear
      ? buildHeatmap(
          stats,
          kind,
          Math.min(53, Math.floor((width - 4) / 2)),
          input.now ?? new Date(),
        )
      : null,
    titles: bars(
      stats.topShows.slice(0, Math.max(0, titleCount)).map((show) => ({
        id: show.titleId,
        label: show.title,
        seconds: show.totalSeconds,
        color: contentTintColor(show.kind),
        meta: `${show.episodeCount > 1 ? `${show.episodeCount} episodes, ` : ""}${duration(show.totalSeconds)}`,
      })),
    ),
    genres: bars(
      stats.genreBreakdown.slice(0, Math.max(0, Math.min(10, space.rows - 9))).map((genre) => ({
        id: String(genre.genreId),
        label: genre.label,
        seconds: genre.totalSeconds,
        color: kind === "all" ? palette.accent : contentTintColor(kind),
        meta: duration(genre.totalSeconds),
      })),
    ),
    genreNote: stats.genreAffinityNote,
  };
}
