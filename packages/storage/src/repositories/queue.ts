import { isJsonObject, type ProviderExternalIds } from "@kunai/types";

import type { KunaiDatabase } from "../sqlite";

export type QueueItemStatus = "pending" | "in-flight" | "played" | "skipped" | "failed";

export interface QueuePlaybackFailureRecord {
  readonly code:
    | "search-cancelled"
    | "episode-cancelled"
    | "provider-exhausted"
    | "mpv-launch-failed"
    | "playback-aborted"
    | "handoff-failed";
  readonly stage: "handoff" | "episode-selection" | "provider-resolution" | "player-launch";
  readonly at: string;
  readonly detail?: string;
}

export interface QueueEntry {
  readonly id: string;
  readonly title: string;
  readonly mediaKind: string;
  readonly contentType?: "movie" | "series";
  readonly externalIds?: ProviderExternalIds;
  readonly titleId: string;
  readonly season?: number;
  readonly episode?: number;
  readonly absoluteEpisode?: number;
  readonly priority: number;
  readonly source: string;
  readonly addedAt: string;
  readonly playedAt?: string;
  readonly sessionId: string;
  readonly status: QueueItemStatus;
  readonly queuePosition?: number;
  readonly completedAt?: string;
  readonly inFlightAt?: string;
  readonly lastFailure?: QueuePlaybackFailureRecord;
}

export type QueueSessionStatus = "active" | "recoverable" | "closed" | "expired";

export interface QueueSessionInput {
  readonly id: string;
  readonly status: QueueSessionStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly closedAt?: string;
  readonly lastActivityAt?: string;
  /** PID of the kunai process that owns this session; absent on pre-042 rows. */
  readonly ownerPid?: number;
  readonly ownerHostname?: string;
  readonly ownerProcessStartId?: string;
}

export interface QueueSessionRecord extends QueueSessionInput {
  readonly itemCount: number;
}

export interface QueueEntryInput {
  readonly title: string;
  readonly mediaKind: string;
  readonly contentType?: "movie" | "series";
  readonly externalIds?: ProviderExternalIds;
  readonly titleId: string;
  readonly season?: number;
  readonly episode?: number;
  readonly absoluteEpisode?: number;
  readonly priority?: number;
  readonly queuePosition?: number;
  readonly source: string;
  readonly sessionId: string;
}

interface QueueEntryRow {
  readonly id: string;
  readonly title: string;
  readonly media_kind: string;
  readonly content_type: string | null;
  readonly external_ids_json: string | null;
  readonly title_id: string;
  readonly season: number | null;
  readonly episode: number | null;
  readonly absolute_episode: number | null;
  readonly priority: number;
  readonly source: string;
  readonly added_at: string;
  readonly played_at: string | null;
  readonly session_id: string;
  readonly status?: QueueItemStatus;
  readonly queue_position?: number | null;
  readonly completed_at?: string | null;
  readonly in_flight_at?: string | null;
  readonly last_failure_json?: string | null;
}

interface QueueSessionRow {
  readonly id: string;
  readonly status: QueueSessionStatus;
  readonly created_at: string;
  readonly updated_at: string;
  readonly closed_at: string | null;
  readonly last_activity_at?: string | null;
  readonly owner_pid?: number | null;
  readonly owner_hostname?: string | null;
  readonly owner_process_start_id?: string | null;
  readonly item_count: number;
}

const FAILURE_CODES = new Set<QueuePlaybackFailureRecord["code"]>([
  "search-cancelled",
  "episode-cancelled",
  "provider-exhausted",
  "mpv-launch-failed",
  "playback-aborted",
  "handoff-failed",
]);

const FAILURE_STAGES = new Set<QueuePlaybackFailureRecord["stage"]>([
  "handoff",
  "episode-selection",
  "provider-resolution",
  "player-launch",
]);

function parseFailureRecord(
  raw: string | null | undefined,
): QueuePlaybackFailureRecord | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const record = parsed as Record<string, unknown>;
    if (
      typeof record.code !== "string" ||
      !FAILURE_CODES.has(record.code as QueuePlaybackFailureRecord["code"])
    ) {
      return undefined;
    }
    if (
      typeof record.stage !== "string" ||
      !FAILURE_STAGES.has(record.stage as QueuePlaybackFailureRecord["stage"])
    ) {
      return undefined;
    }
    if (typeof record.at !== "string") return undefined;
    return {
      code: record.code as QueuePlaybackFailureRecord["code"],
      stage: record.stage as QueuePlaybackFailureRecord["stage"],
      at: record.at,
      ...(typeof record.detail === "string" ? { detail: record.detail } : {}),
    };
  } catch {
    return undefined;
  }
}

function mapQueueRow(row: QueueEntryRow): QueueEntry {
  const externalIds = parseExternalIds(row.external_ids_json);
  // Older search results stored videos as movies. Normalize on every read so
  // membership, removal and playback all see the same row without rewriting it.
  const legacyVideo =
    row.media_kind === "movie" && (row.title_id.startsWith("youtube:") || externalIds?.youtubeId);
  return {
    id: row.id,
    title: row.title,
    mediaKind: legacyVideo ? "video" : row.media_kind,
    contentType:
      row.content_type === "movie" || row.content_type === "series" ? row.content_type : undefined,
    externalIds,
    titleId: row.title_id,
    season: row.season ?? undefined,
    episode: row.episode ?? undefined,
    absoluteEpisode: row.absolute_episode ?? undefined,
    priority: row.priority,
    source: row.source,
    addedAt: row.added_at,
    playedAt: row.played_at ?? undefined,
    sessionId: row.session_id,
    status: row.status ?? (row.played_at ? "played" : "pending"),
    queuePosition: row.queue_position ?? undefined,
    completedAt: row.completed_at ?? undefined,
    inFlightAt: row.in_flight_at ?? undefined,
    lastFailure: parseFailureRecord(row.last_failure_json),
  };
}

function mapQueueSessionRow(row: QueueSessionRow): QueueSessionRecord {
  return {
    id: row.id,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    closedAt: row.closed_at ?? undefined,
    lastActivityAt: row.last_activity_at ?? undefined,
    ownerPid: row.owner_pid ?? undefined,
    ownerHostname: row.owner_hostname ?? undefined,
    ownerProcessStartId: row.owner_process_start_id ?? undefined,
    itemCount: row.item_count,
  };
}

/**
 * Canonical queue ordering.
 *
 * `rowid` is the load-bearing part. Without it the first three keys tie
 * completely for items enqueued in the same millisecond — `queue_position` is
 * NULL until something reorders the list, `priority` defaults to 0, and
 * `added_at` only has millisecond precision — and SQLite is then free to return
 * a tied set in any order. It does: the same three inserts came back in
 * insertion order on Linux and in a different order on macOS, so "add whole
 * season" could produce an arbitrary queue.
 *
 * `playlist_queue` is not WITHOUT ROWID, so `rowid` is a stable insertion
 * counter and the natural tiebreak. Kept in one place because all three read
 * paths must agree — a peek that disagrees with the list it is peeking into is
 * its own bug.
 */
const QUEUE_ORDER_BY =
  "COALESCE(queue_position, 2147483647) ASC, priority DESC, added_at ASC, rowid ASC";

export class QueueRepository {
  constructor(private readonly db: KunaiDatabase) {}

  enqueue(input: QueueEntryInput): QueueEntry {
    return this.db.transaction(() => {
      const entry = this.insertEntry(input);
      if (input.queuePosition !== undefined || entry.priority <= 0) return entry;

      const ordered = this.getAll(input.sessionId);
      // An explicit reorder takes precedence over the SQL priority tie-breaker.
      // Insert new priority intent into that order without undoing the user's
      // relative ordering, or allowing a new NULL position to strand "next".
      if (!ordered.some((row) => row.queuePosition !== undefined)) return entry;
      const remaining = ordered.filter((row) => row.id !== entry.id);
      const before = remaining.findIndex(
        (row) => row.status === "pending" && row.priority < entry.priority,
      );
      remaining.splice(before < 0 ? remaining.length : before, 0, entry);
      this.setQueuePositions(remaining.map((row) => row.id));
      return this.getById(entry.id) ?? entry;
    })();
  }

  private insertEntry(input: QueueEntryInput): QueueEntry {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    this.db
      .query(
        `INSERT INTO playlist_queue
           (id, title, media_kind, content_type, external_ids_json, title_id, season, episode, absolute_episode,
            priority, source, added_at, played_at, session_id, status, queue_position, completed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 'pending', ?, NULL)`,
      )
      .run(
        id,
        input.title,
        input.mediaKind,
        input.contentType ?? null,
        serializeExternalIds(input.externalIds),
        input.titleId,
        input.season ?? null,
        input.episode ?? null,
        input.absoluteEpisode ?? null,
        input.priority ?? 0,
        input.source,
        now,
        input.sessionId,
        input.queuePosition ?? null,
      );

    this.touchSessionActivity(input.sessionId, now);

    const row = this.db
      .query<QueueEntryRow, [string]>("SELECT * FROM playlist_queue WHERE id = ?")
      .get(id);
    if (!row) throw new Error(`Playlist item not found after insert: ${id}`);
    return mapQueueRow(row);
  }

  getById(id: string): QueueEntry | undefined {
    const row = this.db
      .query<QueueEntryRow, [string]>("SELECT * FROM playlist_queue WHERE id = ?")
      .get(id);
    return row ? mapQueueRow(row) : undefined;
  }

  getAll(sessionId: string): QueueEntry[] {
    return this.db
      .query<QueueEntryRow, [string]>(
        `SELECT * FROM playlist_queue WHERE session_id = ?
         ORDER BY ${QUEUE_ORDER_BY}`,
      )
      .all(sessionId)
      .map(mapQueueRow);
  }

  getAllForSession(sessionId: string): QueueEntry[] {
    return this.getAll(sessionId);
  }

  getUnplayed(sessionId: string): QueueEntry[] {
    return this.db
      .query<QueueEntryRow, [string]>(
        `SELECT * FROM playlist_queue WHERE session_id = ? AND played_at IS NULL
         ORDER BY ${QUEUE_ORDER_BY}`,
      )
      .all(sessionId)
      .map(mapQueueRow);
  }

  peekNext(sessionId: string): QueueEntry | undefined {
    const row = this.db
      .query<QueueEntryRow, [string]>(
        `SELECT * FROM playlist_queue WHERE session_id = ? AND status = 'pending'
         ORDER BY ${QUEUE_ORDER_BY} LIMIT 1`,
      )
      .get(sessionId);
    return row === null ? undefined : mapQueueRow(row);
  }

  markPlayed(id: string): void {
    const now = new Date().toISOString();
    this.db
      .query(
        "UPDATE playlist_queue SET played_at = ?, status = 'played', completed_at = ? WHERE id = ?",
      )
      .run(now, now, id);
  }

  /**
   * Claim a pending row for playback handoff.
   * Compare-and-set: only succeeds when id+session are pending.
   */
  markInFlight(id: string, sessionId: string, at: string): boolean {
    const result = this.db
      .query(
        `UPDATE playlist_queue
         SET status = 'in-flight', in_flight_at = ?, last_failure_json = NULL
         WHERE id = ? AND session_id = ? AND status = 'pending' AND played_at IS NULL`,
      )
      .run(at, id, sessionId);
    if (result.changes === 0) return false;
    this.touchSessionActivity(sessionId, at);
    return true;
  }

  /**
   * Acknowledge confirmed playback startup (`playback-started`).
   * Compare-and-set: only the exact in-flight row transitions to played.
   */
  acknowledgePlaybackStarted(id: string, sessionId: string, at: string): boolean {
    const result = this.db
      .query(
        `UPDATE playlist_queue
         SET status = 'played', played_at = ?, completed_at = ?
         WHERE id = ? AND session_id = ? AND status = 'in-flight'`,
      )
      .run(at, at, id, sessionId);
    if (result.changes === 0) return false;
    this.touchSessionActivity(sessionId, at);
    return true;
  }

  /** What started turned out not to be the title: the claim is open again. */
  reopenAcknowledged(id: string, sessionId: string, at: string): boolean {
    const result = this.db
      .query(
        `UPDATE playlist_queue
         SET status = 'in-flight', played_at = NULL, completed_at = NULL
         WHERE id = ? AND session_id = ? AND status = 'played'`,
      )
      .run(id, sessionId);
    if (result.changes === 0) return false;
    this.touchSessionActivity(sessionId, at);
    return true;
  }

  /**
   * Pre-start failure: restore the exact in-flight row to pending with failure context.
   * Preserves queue_position so the item stays in place.
   */
  restoreInFlightToPending(
    id: string,
    sessionId: string,
    failure: QueuePlaybackFailureRecord,
  ): boolean {
    const result = this.db
      .query(
        `UPDATE playlist_queue
         SET status = 'pending', in_flight_at = NULL, last_failure_json = ?
         WHERE id = ? AND session_id = ? AND status = 'in-flight'`,
      )
      .run(JSON.stringify(failure), id, sessionId);
    if (result.changes === 0) return false;
    this.touchSessionActivity(sessionId, failure.at);
    return true;
  }

  remove(id: string): void {
    this.db.query("DELETE FROM playlist_queue WHERE id = ?").run(id);
  }

  clear(sessionId: string): void {
    this.db.query("DELETE FROM playlist_queue WHERE session_id = ?").run(sessionId);
  }

  /**
   * Persist an explicit ordering — assigns queue_position = index for each id in order.
   *
   * Transactional because `queue_position` is a total ordering across rows: a
   * half-applied batch is not a stale queue, it is an invalid one, with
   * duplicate or missing positions. The loop can be interrupted by a crash, the
   * memory watchdog's SIGKILL, or the shutdown coordinator's force-exit
   * deadline, so all-or-nothing is the only safe shape.
   *
   * Safe to call from inside another transaction — `restoreQueueSession` does.
   * bun:sqlite nests via SAVEPOINT, so an outer rollback still undoes this.
   */
  setQueuePositions(orderedIds: readonly string[]): void {
    if (orderedIds.length === 0) return;
    // One statement, not one per row: the previous per-id loop paid N
    // round-trips per reorder and widened the write-transaction window for no
    // reason. A single CASE keeps the same all-or-nothing shape with one
    // fsync-adjacent step instead of N.
    const cases = orderedIds.map(() => "WHEN ? THEN ?").join(" ");
    const targets = orderedIds.map(() => "?").join(", ");
    const params: (string | number)[] = [];
    for (const [index, id] of orderedIds.entries()) {
      params.push(id, index);
    }
    for (const id of orderedIds) params.push(id);
    this.db.transaction(() => {
      this.db
        .query<unknown, (string | number)[]>(
          `UPDATE playlist_queue SET queue_position = CASE id ${cases} END WHERE id IN (${targets})`,
        )
        .run(...params);
    })();
  }

  /**
   * Persist one arrangement of a queue: the order and, with it, which rows are
   * placed ahead of the series on screen. Both live or fail together, so a row
   * can never sit in front while still being ranked behind.
   */
  arrange(rows: readonly { readonly id: string; readonly priority: number }[]): void {
    const update = this.db.query("UPDATE playlist_queue SET priority = ? WHERE id = ?");
    this.db.transaction(() => {
      for (const row of rows) update.run(row.priority, row.id);
      this.setQueuePositions(rows.map((row) => row.id));
    })();
  }

  clearPlayed(sessionId: string): void {
    this.db
      .query("DELETE FROM playlist_queue WHERE session_id = ? AND played_at IS NOT NULL")
      .run(sessionId);
  }

  /**
   * Write rows captured earlier, verbatim — every column including id,
   * status, positions, and failure context. Session-undo restore path: a
   * plain `enqueue` would mint a new id and append at the tail, which is not
   * the state the user had. `INSERT OR REPLACE` covers both shapes the caller
   * hands down: a row the forward mutation deleted, and a row it only
   * modified (id still occupied — the caller verified the occupant is the
   * post-mutation state before calling).
   */
  restoreEntries(entries: readonly QueueEntry[]): void {
    this.db.transaction(() => {
      const insert = this.db.query(
        `INSERT OR REPLACE INTO playlist_queue
           (id, title, media_kind, content_type, external_ids_json, title_id, season, episode, absolute_episode,
            priority, source, added_at, played_at, session_id, status, queue_position, completed_at, in_flight_at, last_failure_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      let latestActivity: string | undefined;
      for (const entry of entries) {
        insert.run(
          entry.id,
          entry.title,
          entry.mediaKind,
          entry.contentType ?? null,
          serializeExternalIds(entry.externalIds),
          entry.titleId,
          entry.season ?? null,
          entry.episode ?? null,
          entry.absoluteEpisode ?? null,
          entry.priority,
          entry.source,
          entry.addedAt,
          entry.playedAt ?? null,
          entry.sessionId,
          entry.status,
          entry.queuePosition ?? null,
          entry.completedAt ?? null,
          entry.inFlightAt ?? null,
          entry.lastFailure ? JSON.stringify(entry.lastFailure) : null,
        );
        if (latestActivity === undefined || entry.addedAt > latestActivity) {
          latestActivity = entry.addedAt;
        }
      }
      const sessions = new Set(entries.map((entry) => entry.sessionId));
      for (const sessionId of sessions) {
        this.touchSessionActivity(sessionId, latestActivity ?? new Date().toISOString());
      }
    })();
  }

  countUnplayed(sessionId: string): number {
    const row = this.db
      .query<{ count: number }, [string]>(
        "SELECT COUNT(*) AS count FROM playlist_queue WHERE session_id = ? AND played_at IS NULL",
      )
      .get(sessionId);
    return row?.count ?? 0;
  }

  getLastActivity(sessionId: string): string | undefined {
    const row = this.db
      .query<{ last_at: string | null }, [string]>(
        "SELECT MAX(added_at) AS last_at FROM playlist_queue WHERE session_id = ?",
      )
      .get(sessionId);
    return row?.last_at ?? undefined;
  }

  createQueueSession(input: QueueSessionInput): QueueSessionRecord {
    const lastActivityAt = input.lastActivityAt ?? input.updatedAt;
    this.db
      .query(
        `INSERT OR REPLACE INTO playback_queue_sessions
           (id, status, created_at, updated_at, closed_at, last_activity_at, owner_pid, owner_hostname, owner_process_start_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.status,
        input.createdAt,
        input.updatedAt,
        input.closedAt ?? null,
        lastActivityAt,
        input.ownerPid ?? null,
        input.ownerHostname ?? null,
        input.ownerProcessStartId ?? null,
      );
    const record = this.getQueueSession(input.id);
    if (!record) throw new Error(`Queue session not found after insert: ${input.id}`);
    return record;
  }

  getQueueSession(id: string): QueueSessionRecord | undefined {
    const row = this.db
      .query<QueueSessionRow, [string]>(
        `SELECT s.*, COUNT(q.id) AS item_count
         FROM playback_queue_sessions s
         LEFT JOIN playlist_queue q ON q.session_id = s.id AND q.status IN ('pending', 'in-flight')
         WHERE s.id = ?
         GROUP BY s.id`,
      )
      .get(id);
    return row ? mapQueueSessionRow(row) : undefined;
  }

  markQueueSessionRecoverable(
    id: string,
    updatedAt: string,
    observed?: {
      ownerPid?: number | null;
      ownerHostname?: string | null;
      ownerProcessStartId?: string | null;
      activityAt?: string | null;
    },
  ): void {
    if (!observed) {
      this.db
        .query(
          "UPDATE playback_queue_sessions SET status = 'recoverable', updated_at = ? WHERE id = ? AND status = 'active'",
        )
        .run(updatedAt, id);
      return;
    }
    // Compare-and-swap on the row the liveness check actually read: a session
    // re-created (new owner_pid) or refreshed (newer activity) between the
    // observation and this write is live work, not a crashed leftover.
    const clauses = ["id = ?", "status = 'active'"];
    const params: (string | number | null)[] = [];
    if (observed.ownerPid !== undefined) {
      clauses.push("owner_pid IS ?");
      params.push(observed.ownerPid);
    }
    if (observed.activityAt !== undefined) {
      clauses.push("COALESCE(last_activity_at, updated_at) IS ?");
      params.push(observed.activityAt);
    }
    if (observed.ownerHostname !== undefined) {
      clauses.push("owner_hostname IS ?");
      params.push(observed.ownerHostname);
    }
    if (observed.ownerProcessStartId !== undefined) {
      clauses.push("owner_process_start_id IS ?");
      params.push(observed.ownerProcessStartId);
    }
    this.db
      .query(
        `UPDATE playback_queue_sessions SET status = 'recoverable', updated_at = ? WHERE ${clauses.join(" AND ")}`,
      )
      .run(updatedAt, id, ...params);
  }

  /**
   * Active sessions (other than `exceptSessionId`) that still hold claimable
   * rows. Callers triage by owner liveness before marking recoverable —
   * 'active' alone does not mean crashed: a live second instance owns one.
   */
  listActiveQueueSessionsWithPendingWork(exceptSessionId: string): QueueSessionRecord[] {
    return this.db
      .query<QueueSessionRow, [string]>(
        `SELECT s.*, COUNT(q.id) AS item_count
         FROM playback_queue_sessions s
         JOIN playlist_queue q ON q.session_id = s.id AND q.status IN ('pending', 'in-flight')
         WHERE s.status = 'active' AND s.id != ?
         GROUP BY s.id`,
      )
      .all(exceptSessionId)
      .map(mapQueueSessionRow);
  }

  markActiveQueueSessionsRecoverable(exceptSessionId: string, updatedAt: string): number {
    const result = this.db
      .query(
        `UPDATE playback_queue_sessions
         SET status = 'recoverable', updated_at = ?
         WHERE status = 'active'
           AND id != ?
           AND EXISTS (
             SELECT 1 FROM playlist_queue q
             WHERE q.session_id = playback_queue_sessions.id
               AND q.status IN ('pending', 'in-flight')
           )`,
      )
      .run(updatedAt, exceptSessionId);
    return result.changes;
  }

  closeQueueSession(id: string, closedAt: string): void {
    this.db
      .query(
        "UPDATE playback_queue_sessions SET status = 'closed', updated_at = ?, closed_at = ? WHERE id = ?",
      )
      .run(closedAt, closedAt, id);
  }

  restoreQueueSession(
    sourceSessionId: string,
    targetSessionId: string,
    restoredAt: string,
  ): string[] {
    const restore = this.db.transaction(() => {
      // CAS the session claim inside the transaction: a second 'r' press, a
      // notification action racing one, or another instance's restore must not
      // re-run the move — and a session that was closed or re-activated since
      // it was marked recoverable is not ours to drain.
      const claimed = this.db
        .query(
          `UPDATE playback_queue_sessions
           SET updated_at = ?
           WHERE id = ? AND status = 'recoverable'`,
        )
        .run(restoredAt, sourceSessionId);
      if (claimed.changes === 0) return [];

      const currentEntries = this.getAll(targetSessionId);
      const currentPlayed = currentEntries.filter((entry) => entry.status === "played");
      const currentPending = currentEntries.filter((entry) => entry.status !== "played");

      // Reset in-flight rows back to pending so restored work is claimable again.
      this.db
        .query(
          `UPDATE playlist_queue
           SET status = 'pending', in_flight_at = NULL
           WHERE session_id = ?
             AND status = 'in-flight'`,
        )
        .run(sourceSessionId);

      const restoredEntries = this.getAll(sourceSessionId).filter(
        (entry) => entry.status === "pending" && entry.playedAt === undefined,
      );
      const restoredIds = restoredEntries.map((entry) => entry.id);
      if (restoredIds.length === 0) {
        this.closeQueueSession(sourceSessionId, restoredAt);
        return restoredIds;
      }

      this.db
        .query(
          `UPDATE playlist_queue
           SET session_id = ?
           WHERE session_id = ?
             AND status = 'pending'
             AND played_at IS NULL`,
        )
        .run(targetSessionId, sourceSessionId);

      this.setQueuePositions([
        ...currentPlayed.map((entry) => entry.id),
        ...restoredIds,
        ...currentPending.map((entry) => entry.id),
      ]);
      this.closeQueueSession(sourceSessionId, restoredAt);
      return restoredIds;
    });
    return restore();
  }

  listRecoverableQueueSessions(limit = 5): QueueSessionRecord[] {
    return this.db
      .query<QueueSessionRow, [number]>(
        `SELECT s.*, COUNT(q.id) AS item_count
         FROM playback_queue_sessions s
         LEFT JOIN playlist_queue q ON q.session_id = s.id AND q.status IN ('pending', 'in-flight')
         WHERE s.status = 'recoverable'
         GROUP BY s.id
         HAVING item_count > 0
         ORDER BY COALESCE(s.last_activity_at, s.updated_at) DESC
         LIMIT ?`,
      )
      .all(limit)
      .map(mapQueueSessionRow);
  }

  private touchSessionActivity(sessionId: string, at: string): void {
    this.db
      .query(
        `UPDATE playback_queue_sessions
         SET last_activity_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(at, at, sessionId);
  }
}

function serializeExternalIds(externalIds: ProviderExternalIds | undefined): string | null {
  return externalIds && Object.keys(externalIds).length > 0 ? JSON.stringify(externalIds) : null;
}

function parseExternalIds(value: string | null): ProviderExternalIds | undefined {
  if (!value) return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!isJsonObject(parsed)) return undefined;
    // SAFETY: the object/array/null check above leaves a plain JSON object —
    // the externalIds contract shape.
    return parsed as ProviderExternalIds;
  } catch {
    return undefined;
  }
}
