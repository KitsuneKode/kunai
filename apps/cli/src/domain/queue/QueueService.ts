import type {
  QueueEntry,
  QueueEntryInput,
  QueueRepository,
  QueueSessionRecord,
} from "@kunai/storage";

import type { ListService } from "../lists/ListService";
import { getEpisodeIdentityKey, type MediaItemIdentity } from "../media/media-item-identity";
import {
  queuePlaybackIntentFromEntry,
  type QueuePlaybackFailureContext,
  type QueuePlaybackIntent,
} from "./queue-playback-intent";
import { INTERRUPTING_QUEUE_PRIORITY, planMediaQueuePlacement } from "./QueuePlanner";

export type { QueueEntry, QueueEntryInput };
export type { QueuePlaybackFailureContext, QueuePlaybackIntent };

export type QueueStatus = {
  readonly unplayedCount: number;
  readonly nextItem: QueueEntry | undefined;
  readonly isStale: boolean;
  readonly lastActivityAt: string | undefined;
};

const STALE_THRESHOLD_MS = 3 * 24 * 60 * 60 * 1000;

export class QueueService {
  constructor(
    private readonly repo: QueueRepository,
    private readonly sessionId: string,
  ) {}

  enqueue(input: Omit<QueueEntryInput, "sessionId">): QueueEntry {
    return this.repo.enqueue({ ...input, sessionId: this.sessionId });
  }

  enqueueMediaItem(
    item: MediaItemIdentity,
    options: {
      readonly placement: "next" | "after-current-chain" | "end";
      readonly source: string;
    },
  ): QueueEntry {
    const { priority } = planMediaQueuePlacement(options.placement);
    return this.enqueue({
      title: item.title,
      mediaKind: item.mediaKind,
      contentType: item.contentType,
      externalIds: item.externalIds,
      titleId: item.titleId,
      season: item.season,
      episode: item.episode,
      absoluteEpisode: item.absoluteEpisode,
      priority,
      source: options.source,
    });
  }

  peekNext(): QueueEntry | undefined {
    return this.repo.peekNext(this.sessionId);
  }

  /**
   * Claim an exact pending row for playback handoff.
   * Compare-and-set via storage; does not mark played until acknowledgePlaybackStarted.
   */
  beginPlayback(id: string, at = new Date().toISOString()): QueuePlaybackIntent | undefined {
    const entry = this.repo.getById(id);
    if (!entry || entry.sessionId !== this.sessionId) return undefined;
    if (!this.repo.markInFlight(id, this.sessionId, at)) return undefined;
    return queuePlaybackIntentFromEntry(entry);
  }

  /** Confirm playback-started for the exact claimed intent. */
  acknowledgePlaybackStarted(intent: QueuePlaybackIntent, at = new Date().toISOString()): boolean {
    return this.repo.acknowledgePlaybackStarted(intent.queueEntryId, this.sessionId, at);
  }

  /** Take back an acknowledgement: the source played a notice, not the title. */
  reopenAcknowledged(intent: QueuePlaybackIntent, at = new Date().toISOString()): boolean {
    return this.repo.reopenAcknowledged(intent.queueEntryId, this.sessionId, at);
  }

  /** Pre-start failure: restore the exact claimed row and retain failure context. */
  rollbackBeforeStart(intent: QueuePlaybackIntent, failure: QueuePlaybackFailureContext): boolean {
    return this.repo.restoreInFlightToPending(intent.queueEntryId, this.sessionId, failure);
  }

  getStatus(): QueueStatus {
    const unplayedCount = this.repo.countUnplayed(this.sessionId);
    const nextItem = this.repo.peekNext(this.sessionId);
    const lastActivityAt = this.repo.getLastActivity(this.sessionId);
    const isStale =
      lastActivityAt !== undefined &&
      Date.now() - new Date(lastActivityAt).getTime() > STALE_THRESHOLD_MS;

    return { unplayedCount, nextItem, isStale, lastActivityAt };
  }

  clear(): void {
    this.repo.clear(this.sessionId);
  }

  clearPlayed(): void {
    this.repo.clearPlayed(this.sessionId);
  }

  remove(id: string): void {
    this.repo.remove(id);
  }

  /** Make this the next one, in front even of rows added with "play next". */
  moveToTop(id: string): boolean {
    const waiting = this.getUnplayed();
    const row = waiting.find((entry) => entry.id === id);
    if (!row) return false;
    const others = waiting.filter((entry) => entry.id !== id);
    const ahead = others.filter((entry) => entry.priority >= INTERRUPTING_QUEUE_PRIORITY).length;
    return this.arrange([id, ...others.map((entry) => entry.id)], ahead > 0 ? ahead + 1 : 0);
  }

  /**
   * Put everything still waiting into exactly this order. The first `ahead`
   * rows play before the series on screen; the rest wait for it to finish.
   * Ids this queue does not hold are ignored, and rows the caller did not name
   * (added meanwhile) stay in front or behind, whichever they were added as.
   */
  arrange(orderedIds: readonly string[], ahead: number): boolean {
    const waiting = this.getUnplayed();
    const byId = new Map(waiting.map((entry) => [entry.id, entry]));
    const named = orderedIds.flatMap((id) => byId.get(id) ?? []);
    const namedIds = new Set(named.map((entry) => entry.id));
    const unnamed = waiting
      .filter((entry) => !namedIds.has(entry.id))
      .map((entry) => ({ id: entry.id, priority: entry.priority }));
    const next = [
      ...unnamed.filter((row) => row.priority >= INTERRUPTING_QUEUE_PRIORITY),
      ...named.map((entry, index) => ({
        id: entry.id,
        priority:
          index < ahead
            ? Math.max(entry.priority, INTERRUPTING_QUEUE_PRIORITY)
            : entry.priority >= INTERRUPTING_QUEUE_PRIORITY
              ? 0
              : entry.priority,
      })),
      ...unnamed.filter((row) => row.priority < INTERRUPTING_QUEUE_PRIORITY),
    ];
    const unchanged = next.every(
      (row, index) => waiting[index]?.id === row.id && waiting[index]?.priority === row.priority,
    );
    if (unchanged) return false;
    this.repo.arrange(next);
    return true;
  }

  getAll(): QueueEntry[] {
    return this.repo.getAll(this.sessionId);
  }

  getUnplayed(): QueueEntry[] {
    return this.repo.getUnplayed(this.sessionId);
  }

  /**
   * Episode-identity keys for everything still waiting to play, for surfaces
   * that need to answer "is this already queued?" without loading the queue.
   *
   * Unplayed only: a finished entry is history, not a queue member, and badging
   * it would tell the user they cannot re-queue something they can.
   */
  getQueuedEpisodeKeys(): Set<string> {
    return new Set(this.getUnplayed().map(getEpisodeIdentityKey));
  }

  listRecoverableSessions(): QueueSessionRecord[] {
    return this.repo.listRecoverableQueueSessions();
  }

  getSession(id: string): QueueSessionRecord | undefined {
    return this.repo.getQueueSession(id);
  }

  /**
   * Shutdown persistence policy: a session with unplayed items becomes
   * explicitly recoverable (startup recovery offers it back); an empty one is
   * closed. Never emits notifications — startup recovery owns signals.
   */
  prepareForShutdown(at = new Date().toISOString()): "recoverable" | "closed" {
    if (this.repo.countUnplayed(this.sessionId) > 0) {
      this.repo.markQueueSessionRecoverable(this.sessionId, at);
      return "recoverable";
    }
    this.repo.closeQueueSession(this.sessionId, at);
    return "closed";
  }

  restoreRecoverableSession(sourceSessionId: string): {
    readonly restoredIds: string[];
    readonly previousInFlightId?: string;
  } {
    const previousInFlightId = this.repo
      .getAll(sourceSessionId)
      .find((entry) => entry.status === "in-flight")?.id;
    const restoredIds = this.repo.restoreQueueSession(
      sourceSessionId,
      this.sessionId,
      new Date().toISOString(),
    );
    return { restoredIds, previousInFlightId };
  }

  refillFromWatchlist(listService: ListService): number {
    const watchlist = listService.getWatchlist();
    const existingTitleIds = new Set(this.repo.getAll(this.sessionId).map((i) => i.titleId));

    let added = 0;
    for (const item of watchlist) {
      if (!existingTitleIds.has(item.titleId)) {
        this.enqueueMediaItem(
          {
            title: item.title,
            mediaKind: item.mediaKind as MediaItemIdentity["mediaKind"],
            contentType: item.contentType,
            externalIds: item.externalIds,
            titleId: item.titleId,
            season: item.season,
            episode: item.episode,
          },
          { placement: "end", source: "watchlist" },
        );
        added++;
      }
    }
    return added;
  }
}
