// The single path for bringing a recoverable queue
// session back into the current one.
//
// Prefer queue-owned in-flight identity. Legacy history inference is only a
// fallback when no in-flight row exists, and then only to promote an entry that
// already belongs to the restored session — never to invent a new queue row.

import { sameEpisodeNumbering } from "@/domain/media/episode-numbering";
import type { QueueEntry } from "@kunai/storage";
import type { HistoryProgress } from "@kunai/storage";
import { isHistoryProgressFinished as isFinished } from "@kunai/storage";

import type { QueueService } from "./QueueService";

/**
 * Below this, playback never really started (a mis-click, or a title opened and
 * immediately abandoned) and resuming it would be noise. Matches the threshold
 * the browse idle "continue watching" cue already uses.
 */
const RESUME_MIN_POSITION_SECONDS = 30;

/**
 * How far past the session's own last activity a history row may still be
 * treated as "what was playing when this queue stopped". The session stamp and
 * the final history checkpoint are written moments apart during shutdown, so a
 * small window absorbs that skew — while still rejecting anything watched in a
 * later session, which was never part of this queue.
 */
const RESUME_SESSION_GRACE_MS = 5 * 60 * 1000;

export type QueueRestoreResult = {
  readonly restoredCount: number;
  /** The in-progress episode promoted to the head, if one was found. */
  readonly resumeHead: QueueEntry | undefined;
};

export type RestoreQueueSessionDeps = {
  readonly queue: Pick<
    QueueService,
    "restoreRecoverableSession" | "getAll" | "moveToTop" | "peekNext" | "getSession"
  >;
  readonly readHistory: () => readonly HistoryProgress[];
};

type EpisodeIdentity = {
  readonly titleId: string;
  readonly season?: number;
  readonly episode?: number;
  readonly absoluteEpisode?: number;
};

function isResumable(progress: HistoryProgress): boolean {
  return !isFinished(progress) && progress.positionSeconds >= RESUME_MIN_POSITION_SECONDS;
}

/**
 * Exact media identity, including absolute anime episode when present.
 *
 * The numbering rule is shared with the offline keep/delete sets. Requiring
 * only *one* side to carry an absolute episode compared `13 === undefined`, so
 * an absolute-numbered history row never matched its own season-relative queue
 * entry and the resume head was never promoted after a crash.
 */
function sameEpisodeIdentity(left: EpisodeIdentity, right: EpisodeIdentity): boolean {
  if (left.titleId !== right.titleId) return false;
  return sameEpisodeNumbering(left, right);
}

function withinSessionWindow(
  historyUpdatedAt: string,
  sessionCreatedAt: string,
  sessionLastActivityAt: string,
): boolean {
  const historyAt = Date.parse(historyUpdatedAt);
  const createdAt = Date.parse(sessionCreatedAt);
  const lastActivityAt = Date.parse(sessionLastActivityAt);
  if (Number.isNaN(historyAt) || Number.isNaN(createdAt) || Number.isNaN(lastActivityAt)) {
    return false;
  }
  return historyAt >= createdAt && historyAt <= lastActivityAt + RESUME_SESSION_GRACE_MS;
}

export function restoreQueueSessionWithResume(
  deps: RestoreQueueSessionDeps,
  sourceSessionId: string,
): QueueRestoreResult {
  // Read session bounds and in-flight identity before restore closes the session.
  const session = deps.queue.getSession(sourceSessionId);
  const { restoredIds, previousInFlightId } = deps.queue.restoreRecoverableSession(sourceSessionId);
  if (restoredIds.length <= 0) return { restoredCount: 0, resumeHead: undefined };

  const restoredIdSet = new Set(restoredIds);
  const restoredEntries = deps.queue.getAll().filter((entry) => restoredIdSet.has(entry.id));

  let resumeHead: QueueEntry | undefined;
  if (previousInFlightId) {
    resumeHead = restoredEntries.find((entry) => entry.id === previousInFlightId);
  } else if (session) {
    const lastActivityAt = session.lastActivityAt ?? session.updatedAt;
    const mostRecentMatch = [...deps.readHistory()]
      .filter(isResumable)
      .filter((row) => withinSessionWindow(row.updatedAt, session.createdAt, lastActivityAt))
      .sort((left, right) => (Date.parse(right.updatedAt) || 0) - (Date.parse(left.updatedAt) || 0))
      .map((row) => restoredEntries.find((entry) => sameEpisodeIdentity(entry, row)))
      .find((entry): entry is QueueEntry => entry !== undefined);
    resumeHead = mostRecentMatch;
  }

  if (resumeHead) {
    deps.queue.moveToTop(resumeHead.id);
  }
  return { restoredCount: restoredIds.length, resumeHead };
}

/** Past this the queue is an old plan, not where you stopped. It stays on offer in Up Next. */
const CONTINUE_WITHIN_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Put the queue back the way it was when Kunai last closed. Nothing plays; it
 * is simply still there. Does nothing when this run already has a queue.
 */
export function continueLastQueue(
  deps: RestoreQueueSessionDeps & {
    readonly queue: Pick<QueueService, "listRecoverableSessions">;
  },
  now: number,
): QueueRestoreResult {
  const nothing: QueueRestoreResult = { restoredCount: 0, resumeHead: undefined };
  if (deps.queue.peekNext()) return nothing;
  const last = deps.queue.listRecoverableSessions()[0];
  if (!last) return nothing;
  const usedAt = Date.parse(last.lastActivityAt ?? last.updatedAt);
  if (!Number.isFinite(usedAt) || now - usedAt > CONTINUE_WITHIN_MS) return nothing;
  return restoreQueueSessionWithResume(deps, last.id);
}
