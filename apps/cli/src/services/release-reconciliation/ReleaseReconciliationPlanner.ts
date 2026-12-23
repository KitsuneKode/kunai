import {
  compareEpisodeCursors,
  pickHighestEpisodeCursor,
  toEpisodeCursor,
} from "@/domain/media/episode-cursor";

import type {
  ExistingReleaseProjection,
  ReleaseReconciliationCandidate,
  ReleaseReconciliationAttention,
  ReleaseReconciliationHistoryRow,
  ReleaseReconciliationSkip,
  ReleaseReconciliationSource,
  ReleaseReconciliationTrigger,
} from "./types";

/**
 * Most titles looked at in one go. Fifty anime share a request, and the loader
 * caps the shows that need one each, so this only bounds the bookkeeping.
 */
export const RECONCILIATION_LIMIT = 100;

export type PlanReleaseReconciliationCandidatesInput = {
  readonly trigger: ReleaseReconciliationTrigger;
  readonly now: string;
  readonly historyRows: readonly ReleaseReconciliationHistoryRow[];
  readonly existingProjections: ReadonlyMap<string, ExistingReleaseProjection>;
  readonly mutedTitleIds?: ReadonlySet<string>;
  readonly attentionByTitleId?: ReadonlyMap<string, ReleaseReconciliationAttention>;
};

export type ReleaseReconciliationCandidatePlan = {
  readonly candidates: readonly ReleaseReconciliationCandidate[];
  readonly skipped: readonly ReleaseReconciliationSkip[];
};

export function planReleaseReconciliationCandidates(
  input: PlanReleaseReconciliationCandidatesInput,
): ReleaseReconciliationCandidatePlan {
  const skipped: ReleaseReconciliationSkip[] = [];
  const grouped = new Map<string, ReleaseReconciliationHistoryRow[]>();

  for (const row of input.historyRows) {
    if (row.mediaKind === "movie") {
      skipped.push({ titleId: row.titleId, reason: "movie" });
      continue;
    }
    if (row.mediaKind !== "series" && row.mediaKind !== "anime") {
      skipped.push({ titleId: row.titleId, reason: "missing-catalog-id" });
      continue;
    }
    if (input.mutedTitleIds?.has(row.titleId)) {
      skipped.push({ titleId: row.titleId, reason: "muted" });
      continue;
    }

    const identity = getCatalogIdentity(row);
    if (!identity) {
      skipped.push({ titleId: row.titleId, reason: "missing-catalog-id" });
      continue;
    }

    const groupKey = `${identity.source}:${identity.catalogId}`;
    const group = grouped.get(groupKey) ?? [];
    group.push(row);
    grouped.set(groupKey, group);
  }

  const planned: ReleaseReconciliationCandidate[] = [];
  const budget = input.trigger === "post-playback" ? 1 : RECONCILIATION_LIMIT;
  const sortedGroups = [...grouped.entries()].sort((left, right) =>
    compareCandidateGroups(left, right, input),
  );

  for (const [, rows] of sortedGroups) {
    const first = rows[0];
    if (!first) continue;
    const identity = getCatalogIdentity(first);
    if (!identity) continue;

    const highest = pickHighestEpisodeCursor(rows);
    if (!highest || typeof highest.episode !== "number") {
      skipped.push({ titleId: first.titleId, reason: "no-normal-episode" });
      continue;
    }

    const dueProjection = input.existingProjections.get(first.titleId);
    if (dueProjection && dueProjection.nextCheckAt > input.now) {
      skipped.push({ titleId: first.titleId, reason: "not-due" });
      continue;
    }

    if (planned.length >= budget) {
      skipped.push({ titleId: first.titleId, reason: "budget-exhausted" });
      continue;
    }

    const rowForTitle = pickHighestRow(rows);
    const notStarted = rows.every((row) => row.notStarted);
    const anchorWatchedAt = rows.reduce<string | undefined>((latest, row) => {
      if (!row.updatedAt) return latest;
      return !latest || row.updatedAt > latest ? row.updatedAt : latest;
    }, undefined);
    planned.push({
      titleId: first.titleId,
      mediaKind: first.mediaKind === "anime" ? "anime" : "series",
      source: identity.source,
      catalogId: identity.catalogId,
      title: rowForTitle?.title ?? first.title,
      season: highest.season,
      episode: highest.episode,
      absoluteEpisode: highest.absoluteEpisode,
      anchorSeason: notStarted ? undefined : highest.season,
      anchorEpisode: notStarted ? 0 : highest.episode,
      anchorWatchedAt,
      attention: attentionForTitle(first.titleId, input.attentionByTitleId),
    });
  }

  return { candidates: planned, skipped };
}

function compareCandidateGroups(
  [, leftRows]: readonly [string, ReleaseReconciliationHistoryRow[]],
  [, rightRows]: readonly [string, ReleaseReconciliationHistoryRow[]],
  input: PlanReleaseReconciliationCandidatesInput,
): number {
  const left = leftRows[0];
  const right = rightRows[0];
  if (!left || !right) return 0;
  const rank =
    attentionRank(attentionForTitle(left.titleId, input.attentionByTitleId)) -
    attentionRank(attentionForTitle(right.titleId, input.attentionByTitleId));
  if (rank !== 0) return rank;
  const leftDue = input.existingProjections.get(left.titleId)?.nextCheckAt ?? "";
  const rightDue = input.existingProjections.get(right.titleId)?.nextCheckAt ?? "";
  const due = leftDue.localeCompare(rightDue);
  if (due !== 0) return due;
  const recent = (Date.parse(right.updatedAt) || 0) - (Date.parse(left.updatedAt) || 0);
  if (recent !== 0) return recent;
  return left.titleId.localeCompare(right.titleId);
}

function attentionForTitle(
  titleId: string,
  attentionByTitleId?: ReadonlyMap<string, ReleaseReconciliationAttention>,
): ReleaseReconciliationAttention {
  return attentionByTitleId?.get(titleId) ?? "dormant-history";
}

function attentionRank(attention: ReleaseReconciliationAttention): number {
  if (attention === "selected-title") return 0;
  if (attention === "offline-enrolled") return 1;
  if (attention === "continue-visible") return 2;
  if (attention === "visible-stale") return 3;
  return 4;
}

function pickHighestRow(
  rows: readonly ReleaseReconciliationHistoryRow[],
): ReleaseReconciliationHistoryRow | undefined {
  return [...rows].sort((left, right) => {
    const leftCursor = toEpisodeCursor(left);
    const rightCursor = toEpisodeCursor(right);
    if (leftCursor && rightCursor) return compareEpisodeCursors(rightCursor, leftCursor);
    if (leftCursor) return -1;
    if (rightCursor) return 1;
    return (Date.parse(right.updatedAt) || 0) - (Date.parse(left.updatedAt) || 0);
  })[0];
}

/** Which catalog knows this title, and under what id. */
export function getCatalogIdentity(
  row: Pick<ReleaseReconciliationHistoryRow, "titleId" | "externalIds">,
): { source: ReleaseReconciliationSource; catalogId: string } | undefined {
  if (row.externalIds?.anilistId) {
    return { source: "anilist", catalogId: row.externalIds.anilistId };
  }
  if (row.externalIds?.tmdbId) {
    return { source: "tmdb", catalogId: row.externalIds.tmdbId };
  }
  if (row.titleId.startsWith("anilist:")) {
    return { source: "anilist", catalogId: row.titleId.slice("anilist:".length) };
  }
  if (row.titleId.startsWith("tmdb:")) {
    return { source: "tmdb", catalogId: row.titleId.slice("tmdb:".length) };
  }
  return undefined;
}
