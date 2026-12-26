import {
  countedSeason,
  episodeCellWidth,
  episodeMapRows,
  moveOnMap,
  nextOnMap,
  type EpisodeAt,
  type EpisodeMapMove,
  type EpisodeMapRow,
  type SeenEpisode,
} from "@/domain/media/episode-map";
import { markOfEpisode, type EpisodeMarks } from "@/domain/media/episode-marks";
import { fetchEpisodes, type EpisodeInfo } from "@/tmdb";
import type { EpisodeMark } from "@kunai/types";
import { useEffect, useMemo, useState } from "react";

import type { DetailsSheetLocalContext } from "../browse-shell-props";
import type { DetailsSheetModel } from "../details-sheet.model";
import { labelColumns, visibleRows } from "./stage-episode-map";

export type LoadSeason = (tmdbId: string, season: number) => Promise<readonly EpisodeInfo[] | null>;

export type EpisodeMap = {
  readonly cell: number;
  readonly manySeasons: boolean;
  readonly visible: readonly EpisodeMapRow[];
  readonly moreAbove: boolean;
  readonly moreBelow: boolean;
  /** The one the keys are on; null while the keys are on the buttons. */
  readonly selected: EpisodeAt | null;
  readonly pointed: EpisodeAt | null;
  readonly watched: (at: EpisodeAt) => boolean;
  readonly mark: (at: EpisodeAt) => EpisodeMark | undefined;
  readonly about: (at: EpisodeAt) => EpisodeInfo | undefined;
  readonly select: (at: EpisodeAt) => void;
  readonly point: (at: EpisodeAt | null) => void;
  /** Steps into the grid when the keys are on the buttons. */
  readonly move: (move: EpisodeMapMove) => void;
};

type Shown = {
  readonly of: string;
  readonly selected: EpisodeAt | null;
  readonly pointed: EpisodeAt | null;
  readonly loaded: ReadonlyMap<number, readonly EpisodeInfo[]>;
};

const NOTHING: ReadonlyMap<number, readonly EpisodeInfo[]> = new Map();
const NONE_SEEN: readonly SeenEpisode[] = [];

/** The seasons of a page, and the catalog number that knows more about them. */
function spansOf(page: EpisodeMapPage) {
  const { items, aired } = page.sheet.seasons;
  if (page.oneRun) return aired ? [countedSeason(1, aired)] : [];
  return items.flatMap(({ season, episodes }) =>
    episodes ? [countedSeason(season, episodes)] : [],
  );
}

export type EpisodeMapPage = {
  readonly titleId: string;
  /** The catalog id with names and ratings per episode, when there is one. */
  readonly tmdbId: string | undefined;
  /** Numbered from 1 to the end without seasons, the way anime sources do it. */
  readonly oneRun: boolean;
  readonly sheet: DetailsSheetModel;
  readonly seen?: readonly SeenEpisode[];
  readonly marksFor?: DetailsSheetLocalContext["marksFor"];
  readonly marks?: EpisodeMarks | null;
};

export function useEpisodeMap(
  page: EpisodeMapPage | null,
  space: { readonly width: number; readonly rows: number },
  load: LoadSeason = fetchEpisodes,
): EpisodeMap | null {
  const of = page?.titleId ?? "";
  const [kept, setKept] = useState<Shown | null>(null);
  const shown: Shown =
    kept?.of === of ? kept : { of, selected: null, pointed: null, loaded: NOTHING };
  const change = (part: Partial<Shown>) => {
    setKept((now) => ({ ...(now?.of === of ? now : shown), ...part }));
  };

  const { loaded } = shown;
  const seasons = useMemo(
    () =>
      (page ? spansOf(page) : []).map((span) => {
        const known = loaded.get(span.season);
        return known?.length
          ? { season: span.season, episodes: known.map(({ number }) => number) }
          : span;
      }),
    [page, loaded],
  );
  const cell = episodeCellWidth(seasons);
  const manySeasons = seasons.length > 1;
  const across = Math.floor((space.width - labelColumns(manySeasons)) / cell);
  const rows = useMemo(() => episodeMapRows(seasons, across), [seasons, across]);

  const seen = page?.seen ?? NONE_SEEN;
  const next = nextOnMap(rows, seen);
  const visible = visibleRows(rows, shown.selected ?? next, space.rows);

  // Only the seasons on screen are asked for; the catalog keeps what it was asked.
  const tmdbId = page && !page.oneRun ? page.tmdbId : undefined;
  const wanted = tmdbId
    ? [...new Set(visible.map(({ season }) => season))].filter((season) => !loaded.has(season))
    : [];
  const wantedKey = wanted.join();
  useEffect(() => {
    if (!tmdbId || !wantedKey) return undefined;
    let here = true;
    void Promise.all(
      wantedKey.split(",").map(async (key) => {
        const season = Number(key);
        return [season, (await load(tmdbId, season).catch(() => null)) ?? []] as const;
      }),
    ).then((answers) => {
      if (!here) return undefined;
      setKept((now) => {
        const base = now?.of === of ? now : { of, selected: null, pointed: null, loaded: NOTHING };
        return { ...base, loaded: new Map([...base.loaded, ...answers]) };
      });
      return undefined;
    });
    return () => {
      here = false;
    };
  }, [of, tmdbId, wantedKey, load]);

  const done = useMemo(
    () => new Set(seen.filter((one) => one.done).map((one) => `${one.season}:${one.episode}`)),
    [seen],
  );

  if (rows.length === 0 || space.rows < 1) return null;
  return {
    cell,
    manySeasons,
    visible,
    moreAbove: visible[0] !== rows[0],
    moreBelow: visible.at(-1) !== rows.at(-1),
    selected: shown.selected,
    pointed: shown.pointed,
    watched: (at) => done.has(`${at.season}:${at.episode}`),
    mark: (at) => markOfEpisode(page?.marks, at),
    about: (at) => loaded.get(at.season)?.find(({ number }) => number === at.episode),
    select: (selected) => change({ selected }),
    point: (pointed) => change({ pointed }),
    // From what is on the screen next, not last: held arrows arrive in bursts.
    move: (move) =>
      setKept((now) => {
        const base = now?.of === of ? now : shown;
        const selected = base.selected ? moveOnMap(rows, base.selected, move) : next;
        return { ...base, selected, pointed: null };
      }),
  };
}
