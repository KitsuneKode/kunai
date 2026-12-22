// What the home screen offers, as shelves of cards
//
// Everything here comes from local state that is already read: history, the
// queue, downloads, the release cache and the watchlist. A card says what it
// is, how far along, and what Enter does. Nothing on it fetches.

import type { LocalTitleEntry } from "@/domain/palette/local-title-index";

import { formatNewSinceVisitLine, formatReadyForYouNowMeta } from "../return-loop-copy";
import { sanitizeTerminalText } from "../shell-text";
import type { BrowseIdleContext, HomeTitle, ShellAction } from "../types";

export type HomeRun =
  | { readonly kind: "action"; readonly action: ShellAction }
  | { readonly kind: "title"; readonly entry: LocalTitleEntry };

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
  readonly verb: string;
  readonly run: HomeRun;
};

export type HomeShelfId = "continue" | "new" | "saved" | "downloaded" | "popular";

export type HomeShelf = {
  readonly id: HomeShelfId;
  readonly label: string;
  readonly cards: readonly HomeCard[];
};

const SEASON_EPISODE = /^S(\d+)E(\d+)$/;

/** `S01E04` as a person says it. A code we do not know is shown as it came. */
export function spokenEpisode(code: string | undefined): string | undefined {
  if (!code) return undefined;
  const clean = sanitizeTerminalText(code);
  const match = SEASON_EPISODE.exec(clean);
  if (!match) return clean;
  const season = Number(match[1]);
  const episode = `pisode ${Number(match[2])}`;
  return season > 1 ? `Season ${season}, e${episode}` : `E${episode}`;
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
    verb,
    run: { kind: "title", entry },
  };
}

function continueCards(context: BrowseIdleContext): HomeCard[] {
  const cards: HomeCard[] = [];
  const { continueWatching: watching, playlistNext: queued } = context;
  if (watching) {
    cards.push({
      id: "continue",
      title: sanitizeTerminalText(watching.title),
      line: spokenEpisode(watching.ep),
      note: watching.nextUp ? "Up next" : watching.remainingLabel,
      progress: watching.progress,
      posterUrl: watching.posterUrl,
      titleId: watching.titleId,
      titleType: watching.mediaKind === "movie" ? "movie" : "series",
      verb: watching.nextUp ? "Play" : "Resume",
      // Without a target there is nothing to resume; the full list can still help.
      run: act(watching.titleId ? "resume-continue-watching" : "continue"),
    });
  }
  const offline = offlineCard(context);
  if (offline && offline.titleId !== watching?.titleId) cards.push(offline);
  if (queued?.titleId) {
    cards.push({
      id: "queue",
      title: sanitizeTerminalText(queued.title),
      line: spokenEpisode(queued.ep),
      note: "Next in queue",
      titleId: queued.titleId,
      titleType: queued.mediaKind === "movie" ? "movie" : "series",
      verb: "Play",
      run: act("play-queue-next"),
    });
  }
  for (const title of context.shelves?.unfinished ?? []) {
    cards.push(titleCard("unfinished", title, "Resume"));
  }
  return cards;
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
      verb: "Open schedule",
      // Counts tracked titles, so it opens the schedule on Tracked. The All tab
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
      title: "On your schedule today",
      line: airing === 1 ? "1 title airs" : `${airing} titles air`,
      verb: "Open schedule",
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
    /** The local reads finished, so an empty answer means a fresh profile. */
    readonly ready: boolean;
    readonly nowMs: number;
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
  const shelves = context
    ? [
        shelf("continue", "Continue", continueCards(context)),
        shelf("new", "New", newCards(context, options.nowMs)),
        shelf("saved", "Saved", savedCards(context)),
      ].filter((candidate) => candidate.cards.length > 0)
    : [];
  if (shelves.length > 0 || !options.ready) return shelves;
  return [
    shelf("popular", "Popular", [
      {
        id: "trending",
        title: "Trending this week",
        verb: "Open",
        run: act("trending"),
      },
    ]),
  ];
}

export type HomePosition = { readonly shelf: number; readonly card: number };

/** The card at a position, after the shelves underneath it may have changed. */
export function clampHomePosition(
  shelves: readonly HomeShelf[],
  position: HomePosition,
): HomePosition {
  const shelfIndex = Math.max(0, Math.min(position.shelf, shelves.length - 1));
  const count = shelves[shelfIndex]?.cards.length ?? 0;
  return { shelf: shelfIndex, card: Math.max(0, Math.min(position.card, count - 1)) };
}
