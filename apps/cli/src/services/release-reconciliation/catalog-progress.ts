import type { CatalogScheduleInput } from "@/services/catalog/CatalogScheduleService";
import type { CatalogSeriesReleaseProgress } from "@/services/catalog/release-progress";

import type {
  CatalogProgressFailure,
  CatalogProgressReport,
  CatalogProgressResult,
} from "./ReleaseReconciliationService";
import type { ReleaseReconciliationCandidate } from "./types";

const ANILIST_BATCH_SIZE = 50;
const ANILIST_BATCH_LIMIT = 2;
const TMDB_TITLE_LIMIT = 10;
const TMDB_CONCURRENCY = 5;

export type CatalogProgressPort = {
  readonly prefetchAnimeReleaseProgressForTitles: (
    titleIds: readonly string[],
    signal: AbortSignal,
  ) => Promise<void>;
  readonly peekAnimeReleaseProgress: (titleId: string) => CatalogSeriesReleaseProgress | null;
  readonly getSeriesReleaseProgress: (
    input: CatalogScheduleInput,
    signal?: AbortSignal,
  ) => Promise<CatalogSeriesReleaseProgress | null>;
};

export async function loadCatalogProgress(
  catalog: CatalogProgressPort,
  candidates: readonly ReleaseReconciliationCandidate[],
  signal: AbortSignal = new AbortController().signal,
): Promise<CatalogProgressReport> {
  const found: CatalogProgressResult[] = [];
  const empty: ReleaseReconciliationCandidate[] = [];
  const failed: CatalogProgressFailure[] = [];
  const report: CatalogProgressReport = { found, empty, failed };
  const settle = (
    candidate: ReleaseReconciliationCandidate,
    progress: CatalogSeriesReleaseProgress | null,
  ) => {
    if (progress) found.push({ candidate, ...progress });
    else empty.push(candidate);
  };

  const anilist = candidates.filter((candidate) => candidate.source === "anilist");
  for (const batch of batches(anilist, ANILIST_BATCH_SIZE).slice(0, ANILIST_BATCH_LIMIT)) {
    if (signal.aborted) return report;
    try {
      await catalog.prefetchAnimeReleaseProgressForTitles(
        batch.map((candidate) => candidate.catalogId),
        signal,
      );
      for (const candidate of batch) {
        settle(candidate, catalog.peekAnimeReleaseProgress(candidate.catalogId));
      }
    } catch (error) {
      failed.push(...batch.map((candidate) => ({ candidate, error })));
    }
  }

  const tmdb = candidates.filter((candidate) => candidate.source === "tmdb");
  for (const batch of batches(tmdb.slice(0, TMDB_TITLE_LIMIT), TMDB_CONCURRENCY)) {
    if (signal.aborted) return report;
    await Promise.all(
      batch.map(async (candidate) => {
        try {
          const progress = await catalog.getSeriesReleaseProgress(
            {
              source: "tmdb",
              titleId: candidate.catalogId,
              titleName: candidate.title,
              type: "series",
              season: candidate.anchorSeason,
            },
            signal,
          );
          settle(candidate, progress);
        } catch (error) {
          failed.push({ candidate, error });
        }
      }),
    );
  }
  return report;
}

function batches<T>(items: readonly T[], size: number): readonly (readonly T[])[] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );
}
