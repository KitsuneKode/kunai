// The titles behind the home screen's lead cards
//
// Pure over rows the idle context has already read, so filling the shelves
// costs no extra query and never the network.

import {
  continuationTargetReason,
  type HistoryLaunchSelection,
} from "@/services/continuation/continuation-launch-selection";
import {
  firstPlayableContinuation,
  type ContinuationSignalsFor,
} from "@/services/continuation/ContinueWatchingService";
import { historyEpisodeLabel } from "@/services/continuation/history-progress";
import { historyTitleEntry, listTitleEntry } from "@/services/palette/collect-local-titles";
import type { HistoryProgress, ListItem } from "@/services/storage/storage-read-models";

import { minutesLeftLabel } from "../human-time";
import type { BrowseIdleContext, HomeTitle } from "../types";

/** More than any terminal shows in one row; the rest is what History is for. */
export const HOME_SHELF_LIMIT = 10;
const SCAN_LIMIT = 60;

export type HomeTitleInput = {
  /** Newest first. */
  readonly history: ReadonlyArray<readonly [titleId: string, entry: HistoryProgress]>;
  readonly signalsFor: ContinuationSignalsFor;
  readonly hasNewEpisodes: (titleId: string) => boolean;
  readonly watchlist: readonly ListItem[];
  /** Already shown as the lead card. */
  readonly leadTitleId: string | undefined;
};

export function watchedShare(entry: HistoryProgress): number | undefined {
  const duration = entry.durationSeconds ?? 0;
  return duration > 0 ? Math.min(1, Math.max(0, entry.positionSeconds / duration)) : undefined;
}

export function minutesLeft(entry: HistoryProgress): string | undefined {
  const seconds = (entry.durationSeconds ?? 0) - entry.positionSeconds;
  return minutesLeftLabel(seconds);
}

export function collectHomeTitles(
  input: HomeTitleInput,
): NonNullable<BrowseIdleContext["shelves"]> {
  const unfinished: HomeTitle[] = [];
  const fresh: HomeTitle[] = [];
  const posters = new Map(input.history.map(([titleId, entry]) => [titleId, entry.posterUrl]));

  for (const [titleId, entry] of input.history.slice(0, SCAN_LIMIT)) {
    if (titleId === input.leadTitleId) continue;
    const decision = firstPlayableContinuation([[titleId, entry]], input.signalsFor);
    if (!decision?.target) continue;
    const resumes = decision.state === "resume";
    const target = decision.target;
    const targetEpisode: HistoryLaunchSelection["targetEpisode"] =
      !resumes && target.episode !== undefined
        ? {
            season: target.season ?? 1,
            episode: target.episode,
            reason: continuationTargetReason(decision),
          }
        : undefined;
    const isNew = !resumes && input.hasNewEpisodes(titleId);
    const title: HomeTitle = {
      entry: { ...historyTitleEntry(entry), titleId, targetEpisode },
      ep: resumes
        ? historyEpisodeLabel(entry)
        : historyEpisodeLabel({ ...entry, season: target.season, episode: target.episode }),
      note: resumes ? minutesLeft(entry) : isNew ? "New episode" : "Up next",
      progress: resumes ? watchedShare(entry) : undefined,
      posterUrl: entry.posterUrl,
    };
    const shelf = isNew ? fresh : unfinished;
    if (shelf.length < HOME_SHELF_LIMIT) shelf.push(title);
  }

  return {
    unfinished,
    fresh,
    saved: input.watchlist.slice(0, HOME_SHELF_LIMIT).map((item) => ({
      entry: listTitleEntry(item, "Watchlist"),
      posterUrl: posters.get(item.titleId),
    })),
  };
}
