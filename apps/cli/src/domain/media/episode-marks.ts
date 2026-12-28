// Which episodes of a show are filler or recap, and what comes after them.
//
// The flags come from MyAnimeList, which lists one entry per season and counts
// each from 1. A source or TMDB can count the same show differently, so the two
// lists are matched first. When they cannot be matched for sure there are no
// marks at all: a wrong one costs somebody an episode of the story.

import type { EpisodeMark } from "@kunai/types";

export type { EpisodeMark } from "@kunai/types";

/** One episode the way the app lists it. */
export type ListedEpisode = {
  readonly season: number;
  readonly episode: number;
  /** The show's own number, when a source's position in its list is not it. */
  readonly number?: number;
  /** YYYY-MM-DD. */
  readonly airDate?: string;
};

/** One episode the way MyAnimeList lists it. */
export type MarkedEpisodeRow = {
  readonly number: number;
  readonly airDate?: string;
  readonly filler: boolean;
  readonly recap: boolean;
};

export type MarkedEpisode = {
  readonly season: number;
  readonly episode: number;
  readonly mark?: EpisodeMark;
  readonly airDate?: string;
};

export type EpisodeMarks = {
  /** Every listed episode in the order it is watched, marked or not. */
  readonly episodes: readonly MarkedEpisode[];
  /** True when every one of them was matched, so a count of them is a fact. */
  readonly whole: boolean;
};

export type EpisodeSkipRules = { readonly filler: boolean; readonly recap: boolean };

const DAY_MS = 24 * 60 * 60 * 1000;
/** A list whose last episode is this recent can still be growing. */
const AIRING_WINDOW_MS = 30 * DAY_MS;
/** How far two lists of a show that is still airing may be apart. */
const AIRING_SLACK = 3;
/** Time zones and streaming dates move an air date by this much. */
const SAME_DAY_SLACK_MS = 2 * DAY_MS;
/** How much of two lists must have aired on the same days to be the same list. */
const DATE_AGREEMENT = 0.95;
/** Fewer shared dates than this say nothing about the order of a long list. */
const MIN_DATES = 6;

function dayMs(date: string | undefined): number | null {
  const at = date ? Date.parse(date.slice(0, 10)) : Number.NaN;
  return Number.isNaN(at) ? null : at;
}

/** Same day, another day, or null when either date is missing. */
function sameDay(a: string | undefined, b: string | undefined): boolean | null {
  const left = dayMs(a);
  const right = dayMs(b);
  if (left === null || right === null) return null;
  return Math.abs(left - right) <= SAME_DAY_SLACK_MS;
}

function markOfRow(row: MarkedEpisodeRow | undefined): EpisodeMark | undefined {
  if (row?.filler) return "filler";
  return row?.recap ? "recap" : undefined;
}

function isAiring(rows: readonly MarkedEpisodeRow[], now: number): boolean {
  const last = dayMs(rows.at(-1)?.airDate);
  return last !== null && now - last < AIRING_WINDOW_MS;
}

/** MyAnimeList numbers from 1 without holes; anything else is a list with a page missing. */
function isWholeRun(rows: readonly MarkedEpisodeRow[]): boolean {
  return rows.length > 0 && rows.every((row, index) => row.number === index + 1);
}

function toMarked(entry: ListedEpisode, mark: EpisodeMark | undefined): MarkedEpisode {
  return {
    season: entry.season,
    episode: entry.episode,
    ...(mark ? { mark } : null),
    ...(entry.airDate ? { airDate: entry.airDate } : null),
  };
}

type DateAgreement = { readonly compared: number; readonly share: number };

function dateAgreement(
  pairs: readonly { readonly entry: ListedEpisode; readonly row: MarkedEpisodeRow | undefined }[],
): DateAgreement {
  const answers = pairs.flatMap(({ entry, row }) => sameDay(entry.airDate, row?.airDate) ?? []);
  const same = answers.filter(Boolean).length;
  return { compared: answers.length, share: answers.length > 0 ? same / answers.length : 1 };
}

/**
 * Marks for a source that lists one MyAnimeList entry. Both must end at the
 * same number (an airing show may be a few apart), or, for a source that has
 * only the first part, enough air dates must agree. Where both carry dates they
 * must agree in every case.
 */
export function matchSourceEpisodes(
  listed: readonly ListedEpisode[],
  rows: readonly MarkedEpisodeRow[],
  now: number,
): EpisodeMarks | null {
  if (listed.length === 0 || !isWholeRun(rows)) return null;
  const numbers = listed.map((entry) => entry.number ?? entry.episode);
  if (new Set(numbers).size !== numbers.length) return null;
  const whole = numbers.filter((number) => Number.isInteger(number) && number >= 1);
  if (whole.length === 0 || Math.min(...whole) !== 1) return null;

  const byNumber = new Map(rows.map((row) => [row.number, row]));
  const pairs = listed.map((entry) => ({
    entry,
    row: byNumber.get(entry.number ?? entry.episode),
  }));
  const dates = dateAgreement(pairs);
  if (dates.compared > 0 && dates.share < DATE_AGREEMENT) return null;

  const apart = Math.max(...whole) - rows.length;
  const sameEnd = apart === 0 || (isAiring(rows, now) && Math.abs(apart) <= AIRING_SLACK);
  const provenPart = apart < 0 && dates.compared >= Math.max(MIN_DATES, whole.length * 0.9);
  if (!sameEnd && !provenPart) return null;

  const episodes = pairs
    .toSorted((a, b) => a.entry.season - b.entry.season || a.entry.episode - b.entry.episode)
    .map(({ entry, row }) => toMarked(entry, markOfRow(row)));
  return { episodes, whole: sameEnd };
}

/** One MyAnimeList entry of a TMDB show; `season` is null when it covers all of them. */
export type SeasonEntry = {
  readonly season: number | null;
  readonly rows: readonly MarkedEpisodeRow[];
};

/**
 * Marks for a show counted in TMDB seasons. Its episodes and MyAnimeList's must
 * be as many, in the same order, and must have aired on the same days: TMDB
 * splits seasons where it likes, and only the days prove the two run in step.
 */
export function matchSeasonEpisodes(
  listed: readonly ListedEpisode[],
  entries: readonly SeasonEntry[],
  now: number,
): EpisodeMarks | null {
  const ordered = listed
    .filter((entry) => entry.season > 0)
    .toSorted((a, b) => a.season - b.season || a.episode - b.episode);
  const wholeShow = entries.filter((entry) => entry.season === null);
  // Several entries that each claim the whole show do not say which part is whose.
  if (wholeShow.length > 1 || (wholeShow.length === 1 && entries.length > 1)) return null;

  const groups =
    wholeShow.length === 1
      ? [{ part: ordered, rows: wholeShow[0]?.rows ?? [] }]
      : [...new Set(ordered.map((entry) => entry.season))].map((season) => ({
          part: ordered.filter((entry) => entry.season === season),
          rows: entries
            .filter((entry) => entry.season === season)
            .toSorted((a, b) => (dayMs(a.rows[0]?.airDate) ?? 0) - (dayMs(b.rows[0]?.airDate) ?? 0))
            .flatMap((entry) => entry.rows),
        }));

  const matched = groups.map(({ part, rows }) => matchGroup(part, rows, now));
  if (matched.every((group) => group === null)) return null;
  return {
    episodes: groups.flatMap(
      ({ part }, index) => matched[index] ?? part.map((entry) => toMarked(entry, undefined)),
    ),
    whole: matched.every((group) => group !== null),
  };
}

function matchGroup(
  part: readonly ListedEpisode[],
  rows: readonly MarkedEpisodeRow[],
  now: number,
): readonly MarkedEpisode[] | null {
  if (rows.length === 0) return null;
  const aired = part.filter((entry) => {
    const day = dayMs(entry.airDate);
    return day !== null && day <= now;
  });
  const apart = Math.abs(aired.length - rows.length);
  if (apart > (isAiring(rows, now) ? AIRING_SLACK : 0)) return null;

  const pairs = part.map((entry, index) => ({ entry, row: rows[index] }));
  const dates = dateAgreement(pairs);
  if (dates.share < DATE_AGREEMENT || dates.compared < Math.min(MIN_DATES, rows.length)) {
    return null;
  }
  const agrees = pairs.map(({ entry, row }) => sameDay(entry.airDate, row?.airDate) === true);
  return pairs.map(({ entry, row }, index) => {
    // One date can be wrong on either side. The episode is still the right one
    // when the two around it agree.
    const sure = agrees[index] || (agrees[index - 1] === true && agrees[index + 1] === true);
    return toMarked(entry, sure ? markOfRow(row) : undefined);
  });
}

/** Marks a source put on its own episodes, for when MyAnimeList has no answer. */
export function marksFromSource(
  listed: readonly (ListedEpisode & { readonly mark?: EpisodeMark })[],
): EpisodeMarks | null {
  if (!listed.some((entry) => entry.mark)) return null;
  return { episodes: listed.map((entry) => toMarked(entry, entry.mark)), whole: false };
}

export function markOfEpisode(
  marks: EpisodeMarks | null | undefined,
  at: { readonly season: number; readonly episode: number },
): EpisodeMark | undefined {
  return marks?.episodes.find((row) => row.season === at.season && row.episode === at.episode)
    ?.mark;
}

export function episodeMarkWord(mark: EpisodeMark | undefined): string | undefined {
  if (!mark) return undefined;
  return mark === "filler" ? "Filler" : "Recap";
}

/** "24 of 220 are filler", or null when there is none or not every episode is known. */
export function describeFillerCount(marks: EpisodeMarks | null | undefined): string | null {
  if (!marks?.whole) return null;
  const filler = marks.episodes.filter((row) => row.mark === "filler").length;
  if (filler === 0) return null;
  return `${filler} of ${marks.episodes.length} ${filler === 1 ? "is" : "are"} filler`;
}

export type EpisodePosition = { readonly season: number; readonly episode: number };

export type EpisodeSkip = {
  /** The first episode after the skipped ones, or null when nothing else is out. */
  readonly next: EpisodePosition | null;
  /** The episodes passed over, in order. Empty when `from` itself is the one to play. */
  readonly skipped: readonly MarkedEpisode[];
};

/**
 * What to play when `from` is up next: the first episode from there on that the
 * rules do not leave out. It only looks at listed episodes that have aired.
 */
export function skipMarkedEpisodes(
  from: EpisodePosition,
  marks: EpisodeMarks | null | undefined,
  rules: EpisodeSkipRules,
  now: number,
): EpisodeSkip {
  const stay: EpisodeSkip = { next: from, skipped: [] };
  if (!marks || (!rules.filler && !rules.recap)) return stay;
  const start = marks.episodes.findIndex(
    (row) => row.season === from.season && row.episode === from.episode,
  );
  if (start < 0) return stay;
  const skipped: MarkedEpisode[] = [];
  for (const row of marks.episodes.slice(start)) {
    const day = dayMs(row.airDate);
    if (row.airDate !== undefined && (day === null || day > now)) break;
    if (!row.mark || !rules[row.mark]) {
      return { next: { season: row.season, episode: row.episode }, skipped };
    }
    skipped.push(row);
  }
  return { next: null, skipped };
}

/**
 * The episodes between the last one watched and the one that is starting, when
 * the rules leave out every one of them. Empty when any was passed by choice.
 */
export function skippedBetween(
  watched: EpisodePosition,
  starting: EpisodePosition,
  marks: EpisodeMarks | null | undefined,
  rules: EpisodeSkipRules,
): readonly MarkedEpisode[] {
  if (!marks) return [];
  const place = (at: EpisodePosition) =>
    marks.episodes.findIndex((row) => row.season === at.season && row.episode === at.episode);
  const from = place(watched);
  const to = place(starting);
  if (from < 0 || to < 0) return [];
  const between = marks.episodes.slice(from + 1, Math.max(from + 1, to));
  return between.every((row) => row.mark && rules[row.mark]) ? between : [];
}

/** "Skipped 3 filler episodes", or null when nothing was. */
export function describeSkippedEpisodes(
  skipped: readonly Pick<MarkedEpisode, "mark">[],
  verb: "Skipped" | "Skips" = "Skipped",
): string | null {
  const count = (mark: EpisodeMark) => skipped.filter((row) => row.mark === mark).length;
  const filler = count("filler");
  const recap = count("recap");
  const episodes = (n: number) => (n === 1 ? "episode" : "episodes");
  if (filler > 0 && recap > 0) {
    return `${verb} ${filler} filler and ${recap} recap ${episodes(filler + recap)}`;
  }
  if (filler > 0) return `${verb} ${filler} filler ${episodes(filler)}`;
  return recap > 0 ? `${verb} ${recap} recap ${episodes(recap)}` : null;
}
