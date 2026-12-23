export type CalendarContentKind = "anime" | "series" | "movie";
export type CalendarReleasePrecision = "timestamp" | "date" | "unknown";
export type CalendarReleaseStatus = "released" | "upcoming" | "unknown";
export type CalendarContinuationState =
  | "resume"
  | "next-up"
  | "offline-ready"
  | "new-episodes"
  | "new-season"
  | "airing-weekly"
  | "up-to-date"
  | "empty";

// Domain-facing input contract for the builder. `CatalogScheduleItem` (a service
// type) is a structural superset, so callers pass it directly — this keeps the
// domain layer free of any service/infra import.
export type CalendarScheduleInput = {
  readonly source: "anilist" | "tmdb";
  readonly titleId: string;
  readonly titleName: string;
  readonly type: CalendarContentKind;
  readonly season?: number;
  readonly episode?: number;
  readonly episodeTitle?: string;
  readonly releaseAt: string | null;
  readonly releasePrecision: CalendarReleasePrecision;
  readonly status: CalendarReleaseStatus;
  readonly posterPath?: string | null;
  readonly popularity?: number;
  readonly averageScore?: number;
};
export type CalendarReleaseReason =
  | "airing-today"
  | "upcoming-episode"
  | "movie-release"
  | "provider-confirmed"
  | "catalog-only";

export type CalendarItem = {
  readonly source: "anilist" | "tmdb";
  readonly titleId: string;
  readonly title: string;
  readonly contentKind: CalendarContentKind;
  readonly season?: number;
  readonly episode?: number;
  readonly episodeTitle?: string;
  readonly releaseAt: string | null;
  readonly releasePrecision: CalendarReleasePrecision;
  readonly releaseStatus: CalendarReleaseStatus;
  readonly providerConfirmed: boolean;
  readonly reason: CalendarReleaseReason;
  readonly poster?: string | null;
  readonly popularity?: number;
  readonly averageScore?: number;
  readonly newEpisodeCount?: number;
  readonly inWatchlist?: boolean;
  readonly inHistory?: boolean;
  readonly continuation?: {
    readonly state: CalendarContinuationState;
    readonly badge?: string;
    readonly playable: boolean;
    readonly targetTitleId?: string;
    readonly season?: number;
    readonly episode?: number;
  };
};

export type CalendarItemContext = {
  readonly nowMs: number;
  readonly inWatchlist?: boolean;
  readonly inHistory?: boolean;
  readonly newEpisodeCount?: number;
  readonly providerConfirmed?: boolean;
  readonly continuation?: CalendarItem["continuation"];
};

export function buildCalendarItem(
  item: CalendarScheduleInput,
  ctx: CalendarItemContext,
): CalendarItem {
  const contentKind: CalendarContentKind =
    item.type === "movie" ? "movie" : item.type === "anime" ? "anime" : "series";
  const releaseStatus = item.status;
  const releasedToday = isSameLocalDay(item.releaseAt, ctx.nowMs);
  // Unknown precision/date can never be provider-confirmed (spec invariant).
  const providerConfirmed =
    releaseStatus !== "unknown" && Boolean(ctx.providerConfirmed) && Boolean(item.releaseAt);
  const reason = classifyReason({ contentKind, releaseStatus, releasedToday, providerConfirmed });

  return {
    source: item.source,
    titleId: item.titleId,
    title: item.titleName,
    contentKind,
    season: item.season,
    episode: item.episode,
    episodeTitle: item.episodeTitle,
    releaseAt: item.releaseAt,
    releasePrecision: item.releasePrecision,
    releaseStatus,
    providerConfirmed,
    reason,
    poster: item.posterPath ?? null,
    popularity: item.popularity,
    averageScore: item.averageScore,
    newEpisodeCount: ctx.newEpisodeCount,
    inWatchlist: ctx.inWatchlist,
    inHistory: ctx.inHistory,
    continuation: ctx.continuation,
  };
}

function classifyReason(input: {
  readonly contentKind: CalendarContentKind;
  readonly releaseStatus: CalendarReleaseStatus;
  readonly releasedToday: boolean;
  readonly providerConfirmed: boolean;
}): CalendarReleaseReason {
  if (input.releaseStatus === "unknown") return "catalog-only";
  if (input.providerConfirmed) return "provider-confirmed";
  if (input.contentKind === "movie") return "movie-release";
  if (input.releasedToday) return "airing-today";
  if (input.releaseStatus === "upcoming") return "upcoming-episode";
  return "catalog-only";
}

function isSameLocalDay(releaseAt: string | null, nowMs: number): boolean {
  if (!releaseAt) return false;
  const release = new Date(releaseAt);
  if (Number.isNaN(release.getTime())) return false;
  const now = new Date(nowMs);
  return (
    release.getFullYear() === now.getFullYear() &&
    release.getMonth() === now.getMonth() &&
    release.getDate() === now.getDate()
  );
}
