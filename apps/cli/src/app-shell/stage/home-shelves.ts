// What the home screen offers, as shelves of cards
//
// Everything here comes from local state that is already read: history, the
// queue, downloads, the release cache and the watchlist. A card says what it
// is, how far along, and what Enter does. Nothing on it fetches.

import type { ContentKind } from "@/domain/media/content-kind";
import { spokenEpisode as sayEpisode } from "@/domain/media/spoken-episode";
import { isYoutubeTitleId } from "@/domain/media/youtube-id";
import type { LocalTitleEntry } from "@/domain/palette/local-title-index";
import type { ShellMode } from "@/domain/types";

import { kindLabel } from "../lists/list-words";
import { formatNewSinceVisitLine, formatReadyForYouNowMeta } from "../return-loop-copy";
import { sanitizeTerminalText } from "../shell-text";
import type { BrowseIdleContext, HomeTitle, ShellAction } from "../types";

export type HomeRun =
  | { readonly kind: "action"; readonly action: ShellAction }
  | { readonly kind: "title"; readonly entry: LocalTitleEntry }
  | { readonly kind: "queued"; readonly entryId: string };

export type HomeCard = {
  readonly id: string;
  readonly title: string;
  /** "Episode 4", "Film": what Enter plays. */
  readonly line?: string;
  /** "9 min left", "Downloaded". */
  readonly note?: string;
  /** Watched share, 0 to 1. */
  readonly progress?: number;
  readonly posterUrl?: string;
  /** Names the catalog row whose artwork and details belong to this card. */
  readonly titleId?: string;
  readonly titleType?: "movie" | "series";
  /** Its colour on the page. Absent on cards that are not one title. */
  readonly kind?: ContentKind;
  readonly verb: string;
  readonly run: HomeRun;
};

export type HomeShelfId = "continue" | "up-next" | "new" | "saved" | "downloaded";

export type HomeShelf = {
  readonly id: HomeShelfId;
  readonly label: string;
  readonly cards: readonly HomeCard[];
};

/** `S01E04` as a person says it. A code we do not know is shown as it came. */
export function spokenEpisode(code: string | undefined): string | undefined {
  return code ? sayEpisode(sanitizeTerminalText(code)) : undefined;
}

const act = (action: ShellAction): HomeRun => ({ kind: "action", action });

function titleCard(id: string, source: HomeTitle, verb: string): HomeCard {
  const { entry } = source;
  return {
    id: `${id}:${entry.titleId}`,
    title: sanitizeTerminalText(entry.title),
    line: spokenEpisode(source.ep) ?? (entry.contentType === "movie" ? "Film" : undefined),
    note: source.note,
    progress: source.progress,
    posterUrl: source.posterUrl,
    titleId: entry.titleId,
    titleType: entry.contentType,
    kind: entry.mediaKind,
    verb,
    run: { kind: "title", entry },
  };
}

function continueCards(context: BrowseIdleContext): HomeCard[] {
  const cards: HomeCard[] = [];
  const { continueWatching: watching } = context;
  if (watching) {
    cards.push({
      id: "continue",
      title: sanitizeTerminalText(watching.title),
      line: spokenEpisode(watching.ep),
      note: watching.nextUp ? "Next episode" : watching.remainingLabel,
      progress: watching.progress,
      posterUrl: watching.posterUrl,
      titleId: watching.titleId,
      titleType: watching.mediaKind === "movie" ? "movie" : "series",
      kind: watching.mediaKind,
      verb: watching.nextUp ? "Play" : "Resume",
      // Without a target there is nothing to resume; the full list can still help.
      run: act(watching.titleId ? "resume-continue-watching" : "continue"),
    });
  }
  const offline = offlineCard(context);
  if (offline && offline.titleId !== watching?.titleId) cards.push(offline);
  for (const title of context.shelves?.unfinished ?? []) {
    if (cards.some((card) => card.titleId === title.entry.titleId)) continue;
    cards.push(titleCard("unfinished", title, "Resume"));
  }
  return cards;
}

function upNextCards({ upNext }: BrowseIdleContext): HomeCard[] {
  if (!upNext) return [];
  const cards = upNext.titles.map((queued, index): HomeCard => {
    const kind = kindLabel(queued.mediaKind).tint;
    return {
      id: `queued:${queued.entryId}`,
      title: sanitizeTerminalText(queued.title),
      line: spokenEpisode(queued.ep) ?? (kind === "movie" ? "Film" : undefined),
      note: index === 0 ? "Plays next" : undefined,
      posterUrl: queued.posterUrl,
      titleId: queued.titleId,
      titleType: kind === "movie" ? "movie" : "series",
      kind,
      verb: "Play",
      run: { kind: "queued", entryId: queued.entryId },
    };
  });
  // One title has no order to change.
  if (upNext.total < 2) return cards;
  return [
    ...cards,
    {
      id: "up-next",
      title: "Queue",
      line: `${upNext.total} titles`,
      verb: "Change the order",
      run: act("up-next"),
    },
  ];
}

function offlineCard(context: BrowseIdleContext): HomeCard | null {
  const ready = context.offlineReadyNext;
  if (!ready?.offlineJobId) return null;
  return {
    id: "offline",
    title: sanitizeTerminalText(ready.title),
    line: spokenEpisode(ready.ep),
    note: "Downloaded",
    posterUrl: ready.posterUrl,
    titleId: ready.titleId,
    titleType: ready.ep ? "series" : "movie",
    verb: "Play",
    run: act("play-offline-ready"),
  };
}

function newCards(context: BrowseIdleContext, nowMs: number): HomeCard[] {
  const cards = (context.shelves?.fresh ?? []).map((title) => titleCard("new", title, "Play"));
  const since = context.newSinceVisit;
  if (since && since.episodeCount > 0) {
    cards.push({
      id: "since-visit",
      title: formatNewSinceVisitLine(since.episodeCount, since.sinceMs, nowMs),
      verb: "Open calendar",
      // Counts tracked titles, so it opens the calendar on Yours. The All tab
      // would show a different number.
      run: act("tracked-calendar"),
    });
  }
  const releases = context.todayReleaseCount ?? 0;
  if (releases > 0) {
    cards.push({
      id: "releases",
      title: "Unwatched releases",
      line: formatReadyForYouNowMeta(releases, context.todayReleaseTitleCount ?? 0),
      verb: "Open",
      run: act("notifications"),
    });
  }
  const airing = context.calendarNudge?.airingTodayCount ?? 0;
  if (airing > 0) {
    cards.push({
      id: "airing",
      title: "On your calendar today",
      line: airing === 1 ? "1 title airs" : `${airing} titles air`,
      verb: "Open calendar",
      run: act("tracked-calendar"),
    });
  }
  return cards;
}

function savedCards(context: BrowseIdleContext): HomeCard[] {
  const saved = context.savedNext;
  if (!saved) return [];
  const cards = (context.shelves?.saved ?? []).map((title) => titleCard("saved", title, "Play"));
  if (cards.length === 0 || saved.total > cards.length) {
    cards.push({
      id: "watchlist",
      title: cards.length === 0 ? sanitizeTerminalText(saved.title) : "Watchlist",
      line: saved.total === 1 ? "1 saved" : `${saved.total} saved`,
      verb: "Open watchlist",
      run: act("watchlist"),
    });
  }
  return cards;
}

const shelf = (id: HomeShelfId, label: string, cards: readonly HomeCard[]): HomeShelf => ({
  id,
  label,
  cards,
});

export function buildHomeShelves(
  context: BrowseIdleContext | undefined,
  options: {
    /** Only local copies can play. Everything that needs a stream is left out. */
    readonly offline: boolean;
    readonly nowMs: number;
    /** In the YouTube lane: videos only, or nothing and the box to type in. */
    readonly mode?: ShellMode;
  },
): readonly HomeShelf[] {
  if (options.offline) {
    const ready = context ? offlineCard(context) : null;
    return [
      shelf("downloaded", "Downloaded", [
        ...(ready ? [ready] : []),
        {
          id: "library",
          title: "Downloads",
          line: "Everything on this computer",
          verb: "Open",
          run: act("library"),
        },
      ]),
    ];
  }
  if (!context) return [];
  const belongs = (card: HomeCard) => options.mode !== "youtube" || isYoutubeTitleId(card.titleId);
  return [
    shelf("continue", "Continue", continueCards(context).filter(belongs)),
    shelf(
      "up-next",
      context.upNext && context.upNext.total > 1 ? `Queue (${context.upNext.total})` : "Queue",
      upNextCards(context).filter(belongs),
    ),
    shelf("new", "New", newCards(context, options.nowMs).filter(belongs)),
    shelf("saved", "Saved", savedCards(context).filter(belongs)),
  ].filter((candidate) => candidate.cards.length > 0);
}

export type HomePosition = {
  readonly shelf: number;
  readonly card: number;
  /** Keeps the place when a shelf appears or goes above this one. */
  readonly on?: HomeShelfId;
};

/** The card at a position, after the shelves underneath it may have changed. */
export function clampHomePosition(
  shelves: readonly HomeShelf[],
  position: HomePosition,
): HomePosition {
  const kept = shelves.findIndex((candidate) => candidate.id === position.on);
  const shelfIndex = kept >= 0 ? kept : Math.max(0, Math.min(position.shelf, shelves.length - 1));
  const at = shelves[shelfIndex];
  const card = Math.max(0, Math.min(position.card, (at?.cards.length ?? 0) - 1));
  return { shelf: shelfIndex, card, on: at?.id };
}

export function homeMovement(
  shelves: readonly HomeShelf[],
  homeAt: HomePosition,
  homePosters: boolean,
  setHomePosition: (position: HomePosition) => void,
) {
  /** Arrow keys on home. False hands the key on: ↑ from the top is search history. */
  const moveHome = (key: {
    readonly upArrow: boolean;
    readonly downArrow: boolean;
    readonly leftArrow: boolean;
    readonly rightArrow: boolean;
  }): boolean => {
    const count = shelves[homeAt.shelf]?.cards.length ?? 0;
    if (count === 0) return false;
    const toShelf = (index: number, card = 0) => {
      setHomePosition(clampHomePosition(shelves, { shelf: index, card }));
      return true;
    };
    const toCard = (card: number) => toShelf(homeAt.shelf, card);
    if (homePosters) {
      if (key.leftArrow) return toCard(homeAt.card - 1);
      if (key.rightArrow) return toCard(homeAt.card + 1);
      if (key.downArrow)
        return toShelf(homeAt.shelf + 1, homeAt.shelf + 1 < shelves.length ? 0 : homeAt.card);
      if (key.upArrow && homeAt.shelf > 0) return toShelf(homeAt.shelf - 1);
      return false;
    }
    // Cards stacked as rows: up and down walk them, and cross to the next shelf.
    if (key.leftArrow) return homeAt.shelf > 0 ? toShelf(homeAt.shelf - 1) : true;
    if (key.rightArrow) return homeAt.shelf + 1 < shelves.length ? toShelf(homeAt.shelf + 1) : true;
    if (key.downArrow) {
      if (homeAt.card + 1 < count) return toCard(homeAt.card + 1);
      return homeAt.shelf + 1 < shelves.length ? toShelf(homeAt.shelf + 1) : true;
    }
    if (key.upArrow && homeAt.card > 0) return toCard(homeAt.card - 1);
    if (key.upArrow && homeAt.shelf > 0) return toShelf(homeAt.shelf - 1, Number.MAX_SAFE_INTEGER);
    return false;
  };

  return moveHome;
}
