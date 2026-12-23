import type { ReleaseNewSeason, ReleaseProgressProjection } from "@kunai/storage";

import { planReleaseReconciliationCandidates } from "./ReleaseReconciliationPlanner";
import type {
  ExistingReleaseProjection,
  ReleaseReconciliationCandidate,
  ReleaseReconciliationHistoryRow,
  ReleaseReconciliationAttention,
  ReleaseReconciliationSkip,
  ReleaseReconciliationTrigger,
} from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_REFRESH_INTERVAL_MS = 2 * 60 * 60 * 1000;
/** Schedules move, so even a known date is looked at again within a day. */
const LONGEST_WAIT_MS = DAY_MS;
/** A show with nothing scheduled and nothing new for this long has most likely ended. */
const QUIET_AFTER_MS = 60 * DAY_MS;
const QUIET_WAIT_MS = 7 * DAY_MS;
const RETRY_BACKOFF_MS = [15, 30, 60, 120].map((minutes) => minutes * 60 * 1000);

export type CatalogProgressResult = {
  readonly candidate: ReleaseReconciliationCandidate;
  readonly latestAiredSeason?: number;
  readonly latestAiredEpisode?: number;
  readonly nextAiringSeason?: number;
  readonly nextAiringEpisode?: number;
  readonly nextAiringAt?: string;
  readonly latestKnownReleaseAt?: string;
  readonly newSeason?: ReleaseNewSeason;
  readonly sourceFingerprint: string;
};

export type CatalogProgressFailure = {
  readonly candidate: ReleaseReconciliationCandidate;
  readonly error: unknown;
};

/** What came back, title by title: one that fails never holds up the others. */
export type CatalogProgressReport = {
  readonly found: readonly CatalogProgressResult[];
  /** The catalog answered, and knows no dates. */
  readonly empty: readonly ReleaseReconciliationCandidate[];
  readonly failed: readonly CatalogProgressFailure[];
};

export type ReleaseProgressRepositoryLike = {
  readonly getByTitleIds: (
    titleIds: readonly string[],
  ) => Map<string, ReleaseProgressProjection | ExistingReleaseProjection>;
  readonly upsert: (input: ReleaseProgressProjection) => void;
};

export type ReleaseProgressWriterLike = {
  readonly upsertAuthoritative: (input: ReleaseProgressProjection) => void;
};

export type ReleaseReconciliationServiceOptions = {
  readonly repository: ReleaseProgressRepositoryLike;
  readonly writer: ReleaseProgressWriterLike;
  readonly loadProgress: (
    candidates: readonly ReleaseReconciliationCandidate[],
    signal?: AbortSignal,
  ) => Promise<CatalogProgressReport>;
};

export type ReleaseReconciliationInput = {
  readonly trigger: ReleaseReconciliationTrigger;
  readonly now: string;
  readonly historyRows: readonly ReleaseReconciliationHistoryRow[];
  readonly mutedTitleIds?: ReadonlySet<string>;
  readonly attentionByTitleId?: ReadonlyMap<string, ReleaseReconciliationAttention>;
  readonly signal?: AbortSignal;
};

export type ReleaseReconciliationResult = {
  readonly candidateCount: number;
  readonly fetchedCount: number;
  readonly writtenCount: number;
  readonly skipped: readonly ReleaseReconciliationSkip[];
};

export class ReleaseReconciliationService {
  constructor(private readonly options: ReleaseReconciliationServiceOptions) {}

  async reconcile(input: ReleaseReconciliationInput): Promise<ReleaseReconciliationResult> {
    const titleIds = input.historyRows.map((row) => row.titleId);
    const existingProjections = this.options.repository.getByTitleIds(titleIds);
    const plan = planReleaseReconciliationCandidates({
      trigger: input.trigger,
      now: input.now,
      historyRows: input.historyRows,
      existingProjections,
      mutedTitleIds: input.mutedTitleIds,
      attentionByTitleId: input.attentionByTitleId,
    });

    if (plan.candidates.length === 0 || input.signal?.aborted) {
      return {
        candidateCount: plan.candidates.length,
        fetchedCount: 0,
        writtenCount: 0,
        skipped: plan.skipped,
      };
    }

    const report = await this.loadProgress(plan.candidates, input.signal);
    const written = [
      ...report.found.map((result) => buildProjection(result, input.now)),
      ...report.empty.map((candidate) =>
        withoutAnswer(candidate, existingProjections.get(candidate.titleId), input.now),
      ),
      ...report.failed.map(({ candidate, error }) =>
        afterFailure(candidate, existingProjections.get(candidate.titleId), input.now, error),
      ),
    ];
    for (const projection of written) this.options.writer.upsertAuthoritative(projection);
    return {
      candidateCount: plan.candidates.length,
      fetchedCount: report.found.length,
      writtenCount: written.length,
      skipped: plan.skipped,
    };
  }

  private async loadProgress(
    candidates: readonly ReleaseReconciliationCandidate[],
    signal: AbortSignal | undefined,
  ): Promise<CatalogProgressReport> {
    let report: CatalogProgressReport;
    try {
      report = await this.options.loadProgress(candidates, signal);
    } catch (error) {
      report = {
        found: [],
        empty: [],
        failed: candidates.map((candidate) => ({ candidate, error })),
      };
    }
    // Being told to stop is not the catalog failing: those titles stay due.
    return signal?.aborted ? { ...report, failed: [] } : report;
  }
}

type StoredProjection = ReleaseProgressProjection | ExistingReleaseProjection | undefined;

/** What is stored for a title, or a blank row for one never checked before. */
function storedOrUnknown(
  candidate: ReleaseReconciliationCandidate,
  existing: StoredProjection,
  now: string,
): ReleaseProgressProjection {
  if (isFullProjection(existing)) return existing;
  return {
    titleId: candidate.titleId,
    mediaKind: candidate.mediaKind,
    source: candidate.source,
    title: candidate.title,
    anchorSeason: candidate.anchorSeason,
    anchorEpisode: candidate.anchorEpisode,
    newEpisodeCount: 0,
    status: "unknown",
    checkedAt: now,
    nextCheckAt: now,
    staleAfterAt: isoAfter(now, DAY_MS),
    sourceFingerprint: `unknown:${candidate.source}:${candidate.catalogId}`,
    errorCount: 0,
  };
}

/** The catalog answered and has no dates for this title. Ask again tomorrow. */
function withoutAnswer(
  candidate: ReleaseReconciliationCandidate,
  existing: StoredProjection,
  now: string,
): ReleaseProgressProjection {
  return {
    ...storedOrUnknown(candidate, existing, now),
    checkedAt: now,
    nextCheckAt: isoAfter(now, DAY_MS),
    errorCount: 0,
    lastError: undefined,
  };
}

function afterFailure(
  candidate: ReleaseReconciliationCandidate,
  existing: StoredProjection,
  now: string,
  error: unknown,
): ReleaseProgressProjection {
  const stored = storedOrUnknown(candidate, existing, now);
  const errorCount = stored.errorCount + 1;
  return {
    ...stored,
    checkedAt: now,
    nextCheckAt: isoAfter(now, backoffMsForErrorCount(errorCount)),
    errorCount,
    lastError: errorMessage(error),
  };
}

/**
 * "New episodes" means episodes that aired AFTER the user last watched the title —
 * not merely episodes they have not gotten to yet. A finished back-catalog season
 * you stopped partway through (watched ep2 of 12) is "continue watching", NOT "10
 * new episodes". Recency is proven by comparing the latest episode's air date to the
 * anchor's last-watch timestamp; when no air date is known we fall back to the airing
 * status (an ongoing/releasing show drops episodes continuously, so a delta is
 * genuinely new, while a finished show with no air date is back-catalog).
 */
function airedSinceLastWatch(input: {
  readonly hasUpcoming: boolean;
  readonly latestKnownReleaseAt?: string;
  readonly anchorWatchedAt?: string;
}): boolean {
  const { hasUpcoming, latestKnownReleaseAt, anchorWatchedAt } = input;
  if (latestKnownReleaseAt && anchorWatchedAt) {
    const aired = Date.parse(latestKnownReleaseAt);
    const watched = Date.parse(anchorWatchedAt);
    if (Number.isFinite(aired) && Number.isFinite(watched)) return aired > watched;
  }
  return hasUpcoming;
}

/**
 * Pure new-episode delta + status. Guards the absolute-vs-cour numbering mismatch:
 * when the reported latest-aired episode is BELOW the watched anchor (e.g. history
 * stored absolute ep 64 but AniList reports cour-relative ep 5), the delta is not
 * trustworthy — emit "unknown" rather than a false "caught-up" that would hide a
 * new cour forever. A positive delta only becomes "new-episodes" when those episodes
 * aired since the user's last watch (see {@link airedSinceLastWatch}).
 */
export function computeReleaseProgress(input: {
  readonly latestAiredEpisode: number | undefined;
  readonly anchorEpisode: number;
  readonly hasUpcoming: boolean;
  readonly latestKnownReleaseAt?: string;
  readonly anchorWatchedAt?: string;
}): { readonly newEpisodeCount: number; readonly status: ReleaseProgressProjection["status"] } {
  const { latestAiredEpisode, anchorEpisode, hasUpcoming } = input;
  const hasReliableDelta =
    typeof latestAiredEpisode === "number" && latestAiredEpisode >= anchorEpisode;
  const rawDelta = hasReliableDelta ? latestAiredEpisode - anchorEpisode : 0;
  const isRecent = airedSinceLastWatch({
    hasUpcoming,
    latestKnownReleaseAt: input.latestKnownReleaseAt,
    anchorWatchedAt: input.anchorWatchedAt,
  });
  // Someone who follows a show without having started it hears of the newest
  // episode, not of a backlog of hundreds.
  const newEpisodeCount = rawDelta > 0 && isRecent ? (anchorEpisode === 0 ? 1 : rawDelta) : 0;
  const status: ReleaseProgressProjection["status"] =
    newEpisodeCount > 0
      ? "new-episodes"
      : hasUpcoming
        ? "upcoming"
        : hasReliableDelta
          ? "caught-up"
          : "unknown";
  return { newEpisodeCount, status };
}

/**
 * TMDB gives days without a time. Counting such an episode from the end of that
 * day, local time, keeps it on the right date everywhere and new to someone who
 * watched the one before it earlier the same day.
 */
export function releaseInstant(releaseAt: string | undefined): string | undefined {
  const day = releaseAt?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!day) return releaseAt;
  return new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]), 23, 59).toISOString();
}

function buildProjection(loaded: CatalogProgressResult, now: string): ReleaseProgressProjection {
  const result: CatalogProgressResult = {
    ...loaded,
    nextAiringAt: releaseInstant(loaded.nextAiringAt),
    latestKnownReleaseAt: releaseInstant(loaded.latestKnownReleaseAt),
    newSeason: loaded.newSeason && {
      ...loaded.newSeason,
      startedAt: releaseInstant(loaded.newSeason.startedAt),
      nextAiringAt: releaseInstant(loaded.newSeason.nextAiringAt),
    },
  };
  const { newEpisodeCount, status } = computeReleaseProgress({
    latestAiredEpisode: result.latestAiredEpisode,
    anchorEpisode: result.candidate.anchorEpisode,
    hasUpcoming: Boolean(result.nextAiringAt),
    latestKnownReleaseAt: result.latestKnownReleaseAt,
    anchorWatchedAt: result.candidate.anchorWatchedAt,
  });

  const waitMs = msUntilNextCheck(result, Date.parse(now));

  return {
    titleId: result.candidate.titleId,
    mediaKind: result.candidate.mediaKind,
    source: result.candidate.source,
    title: result.candidate.title,
    anchorSeason: result.candidate.anchorSeason,
    anchorEpisode: result.candidate.anchorEpisode,
    latestAiredSeason: result.latestAiredSeason,
    latestAiredEpisode: result.latestAiredEpisode,
    newEpisodeCount,
    nextAiringSeason: result.nextAiringSeason,
    nextAiringEpisode: result.nextAiringEpisode,
    nextAiringAt: result.nextAiringAt,
    latestKnownReleaseAt: result.latestKnownReleaseAt,
    newSeason: result.newSeason,
    status,
    checkedAt: now,
    nextCheckAt: isoAfter(now, waitMs),
    // Good until the next check, and a day longer in case that one fails.
    staleAfterAt: isoAfter(now, waitMs + DAY_MS),
    sourceFingerprint: result.sourceFingerprint,
    errorCount: 0,
  };
}

function msUntilNextCheck(result: CatalogProgressResult, nowMs: number): number {
  const untilNext = Date.parse(result.nextAiringAt ?? "") - nowMs;
  if (untilNext > 0) return Math.min(untilNext + 15 * 60 * 1000, LONGEST_WAIT_MS);
  // Due already, and the catalog has not moved on yet.
  if (untilNext <= 0) return DEFAULT_REFRESH_INTERVAL_MS;
  const sinceLast = nowMs - Date.parse(result.latestKnownReleaseAt ?? "");
  if (sinceLast > QUIET_AFTER_MS && !result.newSeason) return QUIET_WAIT_MS;
  return LONGEST_WAIT_MS;
}

function isoAfter(now: string, ms: number): string {
  return new Date(Date.parse(now) + ms).toISOString();
}

function backoffMsForErrorCount(errorCount: number): number {
  const index = Math.min(Math.max(0, errorCount - 1), RETRY_BACKOFF_MS.length - 1);
  return RETRY_BACKOFF_MS[index] ?? RETRY_BACKOFF_MS[RETRY_BACKOFF_MS.length - 1] ?? 15 * 60 * 1000;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isFullProjection(
  projection: ReleaseProgressProjection | ExistingReleaseProjection | undefined,
): projection is ReleaseProgressProjection {
  return Boolean(projection && "status" in projection && "errorCount" in projection);
}
