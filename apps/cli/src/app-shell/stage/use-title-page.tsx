// One title's page: what it is about, its buttons, its episodes and its trailer
//
// Browse opens and closes it and decides what each button does. Everything that
// happens on the page itself, keys included, is here.

import type { EpisodeAt } from "@/domain/media/episode-map";
import { describeFillerCount } from "@/domain/media/episode-marks";
import { seasonEpisodeCode } from "@/domain/media/spoken-episode";
import type { SearchResult, ShellMode } from "@/domain/types";
import { peekTitleDetail } from "@/services/catalog/title-page";
import type { Key } from "ink";
import React, { useCallback, useMemo, useState } from "react";

import { createLatestRequestGate } from "../browse-async";
import { isTypedCharacter } from "../browse-focus-zone";
import type { BrowseShellProps, DetailsSheetLocalContext } from "../browse-shell-props";
import { buildBrowseDetailsSheetSeed } from "../browse-shell-view";
import { buildDetailsSheet, type DetailsSheetModel } from "../details-sheet.model";
import { useEpisodeMarks } from "../hooks/use-episode-marks";
import { loadDetailsSheet } from "../load-details-sheet";
import { plainModeEnabled } from "../plain-mode";
import { clearRootContentTransitionFrame } from "../shell-screen-clear";
import type { BrowseShellOption } from "../types";
import type { HomeCard } from "./home-shelves";
import type { BrowseStage } from "./stage-browse-keys";
import {
  detailsActions,
  detailsLayout,
  StageDetails,
  type DetailsAction,
  type DetailsActionId,
} from "./stage-details";
import { useTrailer } from "./stage-trailer";
import { useEpisodeMap, type EpisodeMapPage, type LoadSeason } from "./use-episode-map";

const NO_LOCAL_DETAILS: DetailsSheetLocalContext = { history: null, availability: null };

export type TitlePageTarget<T> = {
  readonly option: BrowseShellOption<T>;
  readonly sheet: DetailsSheetModel;
  /** A home card knows where to resume; everything else plays by its value. */
  readonly card?: HomeCard;
  readonly action: number;
  readonly episodes: Omit<EpisodeMapPage, "sheet"> | null;
};

function episodesOf(
  value: Partial<SearchResult> | undefined,
  local: DetailsSheetLocalContext,
  isAnime: boolean,
): Omit<EpisodeMapPage, "sheet"> | null {
  const titleId = value?.id;
  if (!titleId || value.type === "movie") return null;
  const own = /^(?:tmdb:)?(\d+)$/u.exec(titleId)?.[1];
  return {
    titleId,
    tmdbId: value.externalIds?.tmdbId ?? own,
    oneRun: value.resolvedLane ? value.resolvedLane === "anime" : isAnime,
    seen: local.seen,
    marksFor: local.marksFor,
  };
}

export type TitlePage<T> = {
  readonly target: TitlePageTarget<T> | null;
  readonly trailer: ReturnType<typeof useTrailer>;
  readonly open: (option: BrowseShellOption<T> | undefined, card?: HomeCard) => void;
  readonly close: () => void;
  readonly choose: (action: number) => void;
};

/** Which title is open, and what is known about it so far. */
export function useTitlePage<T>({
  mode,
  shell,
  covered,
  onOpen,
  onClose,
}: {
  readonly mode: ShellMode;
  readonly shell: Pick<
    BrowseShellProps<T>,
    "detailsContextFor" | "openInlineTrailer" | "onPlayTrailer" | "idleContext"
  >;
  /** Something on top takes the place the trailer plays in. */
  readonly covered: boolean;
  readonly onOpen: () => void;
  readonly onClose: () => void;
}): TitlePage<T> {
  const { detailsContextFor } = shell;
  const [target, setTarget] = useState<TitlePageTarget<T> | null>(null);
  const [requests] = useState(createLatestRequestGate);
  const trailer = useTrailer({
    open: shell.openInlineTrailer,
    openWindow: shell.onPlayTrailer,
    active: !covered,
  });
  const { stop } = trailer;

  const close = useCallback(() => {
    requests.invalidate();
    clearRootContentTransitionFrame();
    setTarget(null);
    stop();
    onClose();
  }, [requests, stop, onClose]);

  const open = useCallback(
    (option: BrowseShellOption<T> | undefined, card?: HomeCard) => {
      if (!option) return;
      const request = requests.begin();
      onOpen();
      const seed = buildBrowseDetailsSheetSeed(option);
      // SAFETY: options carry a SearchResult or a test double of one; every field is optional.
      const value = option.value as Partial<SearchResult> | undefined;
      const titleId = typeof value?.id === "string" ? value.id : undefined;
      const cached = titleId ? (peekTitleDetail(titleId, seed.type) ?? null) : null;
      const local = (titleId && detailsContextFor?.(option.value)) || NO_LOCAL_DETAILS;
      const isAnime = mode === "anime" || value?.isAnime === true;

      clearRootContentTransitionFrame();
      setTarget({
        option,
        card,
        sheet: buildDetailsSheet({ seed, detail: cached, ...local }),
        action: 0,
        episodes: seed.type === "series" ? episodesOf(value, local, isAnime) : null,
      });

      // Only a cold title is fetched, through the shared catalog cache.
      if (!titleId || cached) return;
      void loadDetailsSheet(titleId, { seed, ...local }, value?.externalIds, isAnime).then(
        (sheet) => {
          if (requests.isCurrent(request)) setTarget((now) => (now ? { ...now, sheet } : now));
          return undefined;
        },
      );
    },
    [mode, detailsContextFor, requests, onOpen],
  );

  const choose = useCallback((action: number) => {
    setTarget((now) => (now ? { ...now, action } : now));
  }, []);
  // Keep the title open when its Queue card disappears. Play and Queue
  // must now address the title itself, never the removed entry or its neighbor.
  const queue = shell.idleContext?.upNext?.titles;
  const current = useMemo(() => {
    const run = target?.card?.run;
    if (target && run?.kind === "queued" && !queue?.some((row) => row.entryId === run.entryId))
      return { ...target, card: undefined };
    return target;
  }, [target, queue]);
  return { target: current, trailer, open, close, choose };
}

type TitlePageView = {
  readonly stage: BrowseStage;
  readonly body: React.ReactNode;
  /** The page has the keyboard while it is open. */
  readonly key: (input: string, key: Key) => void;
};

/** The open page on screen; null while there is none. */
export function useTitlePageView<T>(
  { target, trailer, close, choose }: TitlePage<T>,
  {
    can,
    onAction,
    onEpisode,
    onType,
    loadSeason,
    active,
    ...space
  }: {
    readonly can: Omit<Parameters<typeof detailsActions>[1], "trailerOn">;
    readonly onAction: (id: DetailsActionId, target: TitlePageTarget<T>) => void;
    readonly onEpisode: (at: EpisodeAt, target: TitlePageTarget<T>) => void;
    /** A letter closes the page and starts a search with it. */
    readonly onType: (letter: string) => void;
    readonly loadSeason?: LoadSeason;
    readonly active: boolean;
    readonly width: number;
    readonly rows: number;
    readonly art: string | undefined;
  },
): TitlePageView | null {
  const layout = detailsLayout({ ...space, episodes: Boolean(target?.episodes) });
  const episodePage = useMemo(
    () => (target?.episodes ? { ...target.episodes, sheet: target.sheet } : null),
    [target],
  );
  const marks = useEpisodeMarks(
    episodePage?.marksFor?.({ ...episodePage, aired: episodePage.sheet.seasons.aired }) ?? null,
  );
  const map = useEpisodeMap(
    episodePage && { ...episodePage, marks },
    { width: layout.textWidth, rows: layout.mapRows },
    loadSeason,
  );
  if (!target) return null;

  const actions = detailsActions(target.sheet, { ...can, trailerOn: trailer.on });
  const run = (action: DetailsAction | undefined) => {
    if (action?.id === "trailer") {
      if (target.sheet.trailerUrl) trailer.toggle(target.sheet.trailerUrl);
    } else if (action) onAction(action.id, target);
  };
  const episodes = trailer.on || plainModeEnabled() ? null : map;
  const selected = episodes?.selected ?? null;

  return {
    stage: {
      kind: "details",
      action: selected
        ? `play ${map?.manySeasons ? seasonEpisodeCode(selected.season, selected.episode) : `E${selected.episode}`}`
        : actions[target.action]?.label.toLowerCase(),
      choices: actions.length,
      trailer: trailer.on,
      episodes: episodes ? (selected ? "in" : "below") : undefined,
    },
    body: (
      <StageDetails
        sheet={target.sheet}
        actions={actions}
        selected={selected ? null : target.action}
        layout={layout}
        episodes={episodes}
        fillerCount={describeFillerCount(marks)}
        trailer={trailer.view}
        active={active}
        onRun={(index) => {
          choose(index);
          run(actions[index]);
        }}
        onEpisode={(at) => onEpisode(at, target)}
      />
    ),
    key(input, key) {
      if (trailer.key(input, key.escape)) return;
      if (key.escape) close();
      else if (key.return) {
        if (selected) onEpisode(selected, target);
        else run(actions[target.action]);
      } else if (episodes && key.downArrow) episodes.move("down");
      else if (episodes && selected && key.upArrow) episodes.move("up");
      else if (episodes && selected && (key.leftArrow || key.rightArrow)) {
        episodes.move(key.leftArrow ? "left" : "right");
      } else if (key.leftArrow || key.rightArrow || key.tab) {
        const step = key.leftArrow || (key.tab && key.shift) ? -1 : 1;
        const count = Math.max(1, actions.length);
        choose((target.action + step + count) % count);
      } else if (isTypedCharacter(input, key) && input !== " ") {
        close();
        onType(input);
      }
    },
  };
}
