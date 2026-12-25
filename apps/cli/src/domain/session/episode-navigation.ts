import type { EpisodeInfo } from "@/domain/types";
import type { EpisodeMark } from "@kunai/types";

/** What Previous and Next open from the episode that is playing, as the screens show it. */
export interface EpisodeNavigationState {
  readonly hasPrevious: boolean;
  readonly hasNext: boolean;
  readonly hasNextSeason: boolean;
  readonly hasUpcomingNext: boolean;
  readonly previousLabel?: string;
  readonly nextLabel?: string;
  readonly nextSeasonLabel?: string;
  readonly upcomingNextLabel?: string;
  readonly previousUnavailableReason?: string;
  readonly nextUnavailableReason?: string;
  readonly nextSeasonUnavailableReason?: string;
  /** The next episode is filler or recap itself. */
  readonly nextMark?: EpisodeMark;
  /** "Skips 3 filler episodes", when Next goes past some, or why it can't tell. */
  readonly skipNote?: string;
  /** "Skipped 3 filler episodes", for the episode that is on because of it. */
  readonly arrivedPast?: string;
  /** The episodes Next goes past because of the skip settings. */
  readonly skipped?: SkippedByNext;
}

export type SkippedByNext = {
  /** The first of them, which one key still opens. */
  readonly first: EpisodeInfo;
  readonly firstLabel: string;
  /** "Skipped 3 filler episodes" */
  readonly note: string;
  /** Where Next lands after them, when there is anything left. */
  readonly landsOn: EpisodeInfo | null;
};
