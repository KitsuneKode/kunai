// Every episode of a show as one grid
//
// A row is a season, or a part of one that is too long for the width. The
// numbers come from the catalog once a season has loaded and are counted from 1
// until then, so the grid has its final shape from the first frame.

export type EpisodeAt = { readonly season: number; readonly episode: number };

export type SeenEpisode = EpisodeAt & { readonly done: boolean };

export type SeasonSpan = {
  readonly season: number;
  readonly episodes: readonly number[];
};

export type EpisodeMapRow = {
  readonly season: number;
  /** Only the first row of a season says which season it is. */
  readonly first: boolean;
  readonly episodes: readonly number[];
};

export type EpisodeMapMove = "left" | "right" | "up" | "down";

export const countedSeason = (season: number, count: number): SeasonSpan => ({
  season,
  episodes: Array.from({ length: count }, (_, index) => index + 1),
});

/** Columns of one cell: a number with a space before it. */
export function episodeCellWidth(seasons: readonly SeasonSpan[]): number {
  const highest = Math.max(0, ...seasons.map(({ episodes }) => episodes.at(-1) ?? 0));
  return Math.max(3, String(highest).length + 1);
}

/** Rows that break at a round number, so 21 is always under 1. */
export function episodeMapRows(
  seasons: readonly SeasonSpan[],
  most: number,
): readonly EpisodeMapRow[] {
  const longest = Math.max(0, ...seasons.map(({ episodes }) => episodes.length));
  const wide = Math.max(1, most);
  const across = longest <= wide || wide < 10 ? wide : wide - (wide % 10);
  return seasons.flatMap(({ season, episodes }) =>
    Array.from({ length: Math.ceil(episodes.length / across) }, (_, row) => ({
      season,
      first: row === 0,
      episodes: episodes.slice(row * across, (row + 1) * across),
    })),
  );
}

type Place = { readonly row: number; readonly column: number };

/** Where an episode is in the grid, or the nearest one before it that exists. */
export function placeOnMap(rows: readonly EpisodeMapRow[], at: EpisodeAt): Place {
  let place: Place = { row: 0, column: 0 };
  rows.forEach(({ season, episodes }, row) => {
    if (season !== at.season) return;
    const column = episodes.findLastIndex((episode) => episode <= at.episode);
    if (column >= 0) place = { row, column };
  });
  return place;
}

const episodeAt = (rows: readonly EpisodeMapRow[], row: number, column: number) => {
  const line = rows[row];
  const episode = line?.episodes[Math.min(column, line.episodes.length - 1)];
  return line && episode !== undefined ? { season: line.season, episode } : null;
};

/** The episode one step away; null when up leaves the grid. */
export function moveOnMap(
  rows: readonly EpisodeMapRow[],
  at: EpisodeAt,
  move: EpisodeMapMove,
): EpisodeAt | null {
  const { row, column } = placeOnMap(rows, at);
  if (move === "up") return episodeAt(rows, row - 1, column);
  if (move === "down") return episodeAt(rows, row + 1, column) ?? at;
  if (move === "left") {
    return (
      (column > 0
        ? episodeAt(rows, row, column - 1)
        : episodeAt(rows, row - 1, Number.MAX_SAFE_INTEGER)) ?? at
    );
  }
  const last = column + 1 >= (rows[row]?.episodes.length ?? 0);
  return (last ? episodeAt(rows, row + 1, 0) : episodeAt(rows, row, column + 1)) ?? at;
}

/** What to watch now: the one left halfway, or the one after the last finished. */
export function nextOnMap(
  rows: readonly EpisodeMapRow[],
  /** Oldest first. */
  seen: readonly SeenEpisode[],
): EpisodeAt | null {
  const first = episodeAt(rows, 0, 0);
  const last = seen.findLast(({ season }) => rows.some((row) => row.season === season));
  if (!last || !first) return first;
  const { row, column } = placeOnMap(rows, last);
  const here = episodeAt(rows, row, column) ?? first;
  return last.done && here.episode === last.episode ? moveOnMap(rows, here, "right") : here;
}

/** 0 without votes, then 1 to 4. The brightest is for the few that stand out. */
export function ratingHeat(rating: number | undefined): number {
  if (rating === undefined) return 0;
  return 1 + [7, 8, 8.8].filter((step) => rating >= step).length;
}
