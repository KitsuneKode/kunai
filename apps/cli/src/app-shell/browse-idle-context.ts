import type { BrowseIdleContext } from "@/app-shell/types";
import type { Container } from "@/container";
import { localDayKey } from "@/domain/calendar/local-day";
import { seasonEpisodeCode } from "@/domain/media/spoken-episode";
import {
  historyLaunchSelectionFromContinuation,
  type HistoryLaunchSelection,
} from "@/services/continuation/continuation-launch-selection";
import {
  firstPlayableContinuation,
  type ContinuationSignalsFor,
} from "@/services/continuation/ContinueWatchingService";
import {
  cachedContinuationSignals,
  offlineContinuationSignal,
} from "@/services/continuation/history-continuation-signals";
import {
  correctedHistoryMediaKind,
  historyContentType,
  historyEpisodeLabel,
  readLatestHistoryByTitle,
} from "@/services/continuation/history-progress";
import type { HistoryProgress, QueueEntry } from "@/services/storage/storage-read-models";
import { applyYoutubeHistoryEnrichment } from "@/services/youtube/youtube-history-metadata";

import {
  collectHomeTitles,
  HOME_SHELF_LIMIT,
  minutesLeft,
  watchedShare,
} from "./stage/home-titles";

type IdleContextContainer = Pick<
  Container,
  | "queueService"
  | "releaseProgressCache"
  | "offlineAssetService"
  | "historyRepository"
  | "listService"
  | "followedTitleRepository"
  | "config"
  | "episodeMarks"
>;

function queuedHomeTitles(
  waiting: readonly QueueEntry[],
  history: Record<string, HistoryProgress> = {},
): BrowseIdleContext["upNext"] {
  if (waiting.length === 0) return undefined;
  return {
    total: waiting.length,
    titles: waiting.slice(0, HOME_SHELF_LIMIT).map((entry) => ({
      entryId: entry.id,
      title: entry.title,
      ep: queuedEpisode(entry),
      titleId: entry.titleId,
      mediaKind: entry.mediaKind,
      posterUrl: history[entry.titleId]?.posterUrl,
    })),
  };
}

/** Films carry `undefined` here, not `null`. Both mean there is no episode. */
function queuedEpisode({ mediaKind, season, episode }: QueueEntry): string | undefined {
  if (typeof episode !== "number") return undefined;
  if (mediaKind === "video") return `#${episode}`;
  return typeof season === "number" ? seasonEpisodeCode(season, episode) : undefined;
}

export async function buildBrowseIdleContext(
  container: IdleContextContainer,
  options?: {
    readonly preloadedHistory?: Record<string, HistoryProgress>;
  },
): Promise<{
  readonly idleContext: BrowseIdleContext | undefined;
  readonly continueWatchingSelection: ContinueWatchingSelection | null;
}> {
  const waiting = container.queueService
    .getUnplayed()
    .filter((entry) => entry.status !== "in-flight");
  let upNext = queuedHomeTitles(waiting);
  const releaseSummary = container.releaseProgressCache.summarizeActive();

  let continueWatching: BrowseIdleContext["continueWatching"];
  let continueWatchingSelection: ContinueWatchingSelection | null = null;
  let offlineReadyNext: BrowseIdleContext["offlineReadyNext"];
  let savedNext: BrowseIdleContext["savedNext"];
  let calendarNudge: BrowseIdleContext["calendarNudge"];
  let newSinceVisit: BrowseIdleContext["newSinceVisit"];
  let shelves: BrowseIdleContext["shelves"];

  try {
    const allHistory =
      options?.preloadedHistory ?? readLatestHistoryByTitle(container.historyRepository);
    upNext = queuedHomeTitles(waiting, allHistory);
    const entries = Object.entries(allHistory);
    const sortedByRecency = [...entries].sort(
      ([, left], [, right]) =>
        (Date.parse(right.updatedAt) || 0) - (Date.parse(left.updatedAt) || 0),
    );

    const cursors = sortedByRecency
      .filter(([, entry]) => historyContentType(entry) === "series")
      .map(([titleId, entry]) => ({
        titleId,
        season: entry.season ?? 1,
        episode: entry.episode ?? entry.absoluteEpisode ?? 1,
      }));
    const readyAssets = container.offlineAssetService.listNextReadyByTitleCursors(cursors);
    const readyByTitle = new Map(readyAssets.map((asset) => [asset.titleId, asset]));
    const releaseByTitle = container.releaseProgressCache.getByTitleIds(
      sortedByRecency.map(([titleId]) => titleId),
    );

    // The same rule as `--continue`: the newest title with something to play —
    // resume an unfinished episode, or the next aired one after a finished
    // episode. A downloaded next episode is left to the offline row below.
    const signalsFor: ContinuationSignalsFor = (titleId, anchor) => {
      const asset = readyByTitle.get(titleId);
      return cachedContinuationSignals({
        entry: anchor,
        releaseProgress: releaseByTitle.get(titleId),
        container,
        offline: offlineContinuationSignal(
          false,
          asset?.season !== undefined && asset.episode !== undefined
            ? { season: asset.season, episode: asset.episode, jobId: asset.originJobId }
            : undefined,
        ),
      });
    };
    const decision = firstPlayableContinuation(
      sortedByRecency,
      signalsFor,
      (candidate) => candidate.primaryAction?.kind !== "play-local",
    );
    const sourceEntry = decision?.target ? allHistory[decision.target.titleId] : undefined;
    if (decision?.target && sourceEntry) {
      const { target } = decision;
      const displayTop = applyYoutubeHistoryEnrichment(sourceEntry);
      continueWatchingSelection = historyLaunchSelectionFromContinuation({
        ...decision,
        target: { ...target, sourceEntry },
      });
      const isResume = decision.state === "resume";
      const progressed = { ...displayTop, positionSeconds: sourceEntry.positionSeconds };
      continueWatching = {
        title: displayTop.title,
        ep: isResume
          ? historyEpisodeLabel(displayTop)
          : historyEpisodeLabel({ ...displayTop, season: target.season, episode: target.episode }),
        remainingLabel: isResume ? minutesLeft(progressed) : undefined,
        progress: isResume ? watchedShare(progressed) : undefined,
        posterUrl: displayTop.posterUrl,
        titleId: target.titleId,
        mediaKind: correctedHistoryMediaKind(sourceEntry),
        nextUp: !isResume,
      };
    }

    for (const [titleId, entry] of sortedByRecency) {
      const asset = readyByTitle.get(titleId);
      if (asset?.season === undefined || asset.episode === undefined) continue;
      offlineReadyNext = {
        title: entry.title,
        ep: seasonEpisodeCode(asset.season, asset.episode),
        titleId,
        posterUrl: entry.posterUrl,
        offlineJobId: asset.originJobId,
      };
      break;
    }

    // Movies and one-off videos have no next-episode cursor, but offline they
    // are exactly the local shelf the home surface must promote. Prefer a
    // download attached to recent history; otherwise fall back to the newest
    // ready asset so a library with no history is still visible.
    if (!offlineReadyNext) {
      let wholeLibraryAssets: ReturnType<Container["offlineAssetService"]["listAllAssets"]> = [];
      try {
        wholeLibraryAssets = container.offlineAssetService
          .listAllAssets()
          .filter((asset) => asset.state === "ready");
      } catch {
        // The whole-library row is additive; calendar/watchlist reads below still matter.
      }
      const byTitle = new Map(wholeLibraryAssets.map((asset) => [asset.titleId, asset]));
      let selected: (typeof wholeLibraryAssets)[number] | undefined;
      let selectedTitle: string | undefined;
      for (const [titleId, entry] of sortedByRecency) {
        selected = byTitle.get(titleId);
        if (selected) {
          selectedTitle = entry.title;
          break;
        }
      }
      if (!selected) {
        selected = wholeLibraryAssets[0];
        selectedTitle = selected?.titleName;
      }
      if (selected) {
        offlineReadyNext = {
          title: selectedTitle ?? selected.titleName,
          ep:
            selected.season !== undefined && selected.episode !== undefined
              ? seasonEpisodeCode(selected.season, selected.episode)
              : undefined,
          titleId: selected.titleId,
          posterUrl: allHistory[selected.titleId]?.posterUrl,
          offlineJobId: selected.originJobId,
        };
      }
    }

    // Local dates on both sides, as the calendar this nudge opens uses: the
    // UTC date of "now" and of each airing time put a user east or west of
    // UTC on the wrong day, so the nudge and the calendar's Today disagreed.
    // Muted titles stay silent here too.
    const todayKey = localDayKey(new Date());
    const mutedTitles = new Set(
      container.followedTitleRepository.listByPreference("muted").map((record) => record.titleId),
    );
    const progressMap = container.releaseProgressCache.getByTitleIds(entries.map(([id]) => id));
    let airingTodayCount = 0;
    for (const projection of progressMap.values()) {
      if (!projection.nextAiringAt || mutedTitles.has(projection.titleId)) continue;
      const airingAt = new Date(projection.nextAiringAt);
      if (!Number.isNaN(airingAt.getTime()) && localDayKey(airingAt) === todayKey) {
        airingTodayCount += 1;
      }
    }
    if (airingTodayCount > 0) {
      calendarNudge = { airingTodayCount };
    }

    // "New since you left": releases the attention system confirmed after the
    // last calendar visit. The `lastCalendarVisitAt <= 0` guard mirrors the
    // calendar's own newness rule — a first-ever visit must not flood the home
    // screen with the entire backlog. Muted titles stay silent even though
    // history-backed rows may still carry projections for them.
    const lastCalendarVisitAt = container.config.lastCalendarVisitAt;
    if (lastCalendarVisitAt > 0) {
      const fresh = container.releaseProgressCache
        .listNewSince(new Date(lastCalendarVisitAt).toISOString())
        .filter((projection) => !mutedTitles.has(projection.titleId));
      if (fresh.length > 0) {
        newSinceVisit = {
          episodeCount: fresh.reduce((count, row) => count + row.newEpisodeCount, 0),
          titleCount: fresh.length,
          sinceMs: lastCalendarVisitAt,
        };
      }
    }

    const watchlist = container.listService.getWatchlist();
    const topSaved = watchlist[0];
    if (topSaved) {
      savedNext = {
        title: topSaved.title,
        titleId: topSaved.titleId,
        total: watchlist.length,
      };
    }

    shelves = collectHomeTitles({
      history: sortedByRecency.filter(([titleId]) => !mutedTitles.has(titleId)),
      signalsFor,
      hasNewEpisodes: (titleId) => releaseByTitle.get(titleId)?.status === "new-episodes",
      watchlist,
      leadTitleId: continueWatching?.titleId,
    });
  } catch {
    // best-effort local reads only
  }

  const idleContext =
    upNext ||
    continueWatching ||
    offlineReadyNext ||
    savedNext ||
    releaseSummary.episodeCount > 0 ||
    calendarNudge ||
    newSinceVisit
      ? {
          upNext,
          continueWatching,
          offlineReadyNext,
          savedNext,
          todayReleaseCount: releaseSummary.episodeCount,
          todayReleaseTitleCount: releaseSummary.titleCount,
          newSinceVisit,
          calendarNudge,
          shelves,
        }
      : undefined;

  return { idleContext, continueWatchingSelection };
}

/** What the home row's continue launches: the history row and the episode to start. */
export type ContinueWatchingSelection = HistoryLaunchSelection;

let browseIdleRefreshListener: (() => void) | null = null;

export function setBrowseIdleRefreshListener(listener: (() => void) | null): void {
  browseIdleRefreshListener = listener;
}

export function requestBrowseIdleContextRefresh(): void {
  browseIdleRefreshListener?.();
}
