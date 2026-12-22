import type { Container } from "@/container";
import type { CatalogEpisodeBounds } from "@/domain/continuation/catalog-episode-bounds";
import type { HistoryReleaseSignal } from "@/domain/continuation/history-bucket";
import type { ContinueHistoryRelease } from "@/domain/continuation/history-reconciliation";
import { projectionFromViewDecision } from "@/services/continuation/continuation-policy";
import { continuationSignalsForHistoryEntry } from "@/services/continuation/history-continuation-signals";
import { historyContentType } from "@/services/continuation/history-progress";
import { continueReleaseFromProjection } from "@/services/continuation/release-next-episode";
import type { ReleaseProgressProjection } from "@/services/storage/storage-read-models";

import type { KeyScope } from "./keybindings";
import type { HistoryPickerOptionsContext } from "./panel-data";
import type { RootHistorySelection } from "./root-history-bridge";

/** Human-readable scope labels for the help overlay header. */
export const HELP_SCOPE_LABELS = {
  global: "global",
  editing: "editing",
  browse: "browse",
  search: "search",
  loading: "loading",
  lists: "your lists",
  player: "playing",
  postPlayback: "post-play",
  stats: "stats",
} satisfies Record<KeyScope, string>;

/** Prefer the span header at scrollIndex; otherwise the nearest header above. */
export function findDiagnosticsSpanIdNearScroll(
  lines: readonly { readonly spanId?: string }[],
  scrollIndex: number,
): string | null {
  if (lines.length === 0) return null;
  const start = Math.max(0, Math.min(scrollIndex, lines.length - 1));
  for (let i = start; i >= 0; i -= 1) {
    const spanId = lines[i]?.spanId;
    if (spanId) return spanId;
  }
  for (let i = start + 1; i < lines.length; i += 1) {
    const spanId = lines[i]?.spanId;
    if (spanId) return spanId;
  }
  return null;
}

export function readCachedHistoryNextReleases(
  entries: ReadonlyArray<[string, RootHistorySelection["entry"]]>,
  cachedProgress: ReadonlyMap<string, ReleaseProgressProjection>,
): NonNullable<HistoryPickerOptionsContext["nextReleases"]> {
  const releases = new Map<string, ContinueHistoryRelease>();
  for (const [titleId, entry] of entries) {
    const release = continueReleaseFromProjection(cachedProgress.get(titleId), entry);
    if (release) releases.set(titleId, release);
  }
  return releases;
}

export function readCachedHistoryReleaseSignals(
  entries: ReadonlyArray<[string, RootHistorySelection["entry"]]>,
  cachedProgress: ReadonlyMap<string, ReleaseProgressProjection>,
): NonNullable<HistoryPickerOptionsContext["releaseSignals"]> {
  const signals = new Map<string, HistoryReleaseSignal>();
  for (const [titleId] of entries) {
    const projection = cachedProgress.get(titleId);
    if (!projection) continue;
    signals.set(titleId, {
      status: projection.status,
      newEpisodeCount: projection.newEpisodeCount,
      latestKnownReleaseAt: projection.latestKnownReleaseAt ?? null,
      latestAiredEpisode: projection.latestAiredEpisode ?? null,
    });
  }
  return signals;
}

export function readCachedHistoryProjections(
  entries: ReadonlyArray<[string, RootHistorySelection["entry"]]>,
  container: Container,
  cachedProgress: ReadonlyMap<string, ReleaseProgressProjection>,
  catalogBounds: ReadonlyMap<string, CatalogEpisodeBounds>,
): NonNullable<HistoryPickerOptionsContext["projections"]> {
  const titleIds = entries.map(([titleId]) => titleId);
  const policies = new Map(
    container.offlineTitlePolicies
      .listByTitleIds(titleIds)
      .map((policy) => [policy.titleId, policy]),
  );
  const nextReadyCursors: Array<{ titleId: string; season: number; episode: number }> = [];
  for (const [titleId, entry] of entries) {
    if (historyContentType(entry) !== "series") continue;
    nextReadyCursors.push({
      titleId,
      season: entry.season ?? 1,
      episode: entry.episode ?? entry.absoluteEpisode ?? 1,
    });
  }
  const nextReadyAssets =
    container.offlineAssetService.listNextReadyByTitleCursors(nextReadyCursors);
  const nextReadyByTitle = new Map<string, { season: number; episode: number; jobId?: string }>();
  for (const asset of nextReadyAssets) {
    if (asset.season === undefined || asset.episode === undefined) continue;
    nextReadyByTitle.set(asset.titleId, {
      season: asset.season,
      episode: asset.episode,
      jobId: asset.originJobId,
    });
  }
  const projections = new Map();
  // One read for the whole list: a query per title is most of the wait on a long history.
  const rowsByTitle = Map.groupBy(
    container.historyRepository.listByTitleIds(titleIds),
    (row) => row.titleId,
  );
  for (const [titleId, entry] of entries) {
    const releaseProgress = cachedProgress.get(titleId);
    const nextRelease = continueReleaseFromProjection(releaseProgress, entry);
    const policy = policies.get(titleId);
    const offline =
      policy || nextReadyByTitle.has(titleId)
        ? {
            enrolled: policy?.enrolled === true,
            readyNextEpisodes: (() => {
              const nextReady = nextReadyByTitle.get(titleId);
              return nextReady ? [nextReady] : [];
            })(),
          }
        : null;
    projections.set(
      titleId,
      projectionFromViewDecision(
        container.continueWatchingService.titleDecision(
          titleId,
          continuationSignalsForHistoryEntry({
            titleId,
            entry,
            nextRelease,
            releaseProgress,
            offline,
            catalogBounds: catalogBounds.get(titleId) ?? null,
          }),
          rowsByTitle.get(titleId) ?? [],
        ),
      ),
    );
  }
  return projections;
}
