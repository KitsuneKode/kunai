import type { MediaItemIdentity } from "@/domain/media/media-item-identity";
import type { NotificationRepository, NotificationRecord } from "@kunai/storage";

import {
  deriveNotifications,
  type NotificationDerivationFlags,
  type NotificationSignal,
} from "./NotificationEngine";

/** Worth being able to look up, never worth a mark on the screen. */
const QUIET_KINDS: ReadonlySet<string> = new Set(["provider-manifest-updated"]);

export interface NotificationServiceDeps {
  readonly repo: NotificationRepository;
  readonly getMutedTitleIds: () => ReadonlySet<string>;
  /** Feature gates for which notification kinds are derived. Defaults to all on. */
  readonly derivationFlags?: NotificationDerivationFlags;
  /** Called once for each notice, when it first appears. Never for one already shown. */
  readonly onNew?: (records: readonly NotificationRecord[]) => void;
}

export class NotificationService {
  constructor(private readonly deps: NotificationServiceDeps) {}

  private readonly listeners = new Set<() => void>();
  private revision = 0;

  getRevision(): number {
    return this.revision;
  }

  /** Subscribe to "the notification set changed" — fires after any mutation. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitChange(): void {
    this.revision += 1;
    for (const listener of this.listeners) listener();
  }

  recordSignals(signals: readonly NotificationSignal[], now = new Date().toISOString()): void {
    const notifications = deriveNotifications({
      signals,
      mutedTitleIds: this.deps.getMutedTitleIds(),
      now,
      flags: this.deps.derivationFlags,
    });

    // Signals come again every cycle. One that was deleted stays gone, and one
    // that is already here keeps its place and its read state.
    const suppressed = this.deps.repo.listSuppressedKeys();
    const fresh: NotificationRecord[] = [];
    let changed = false;
    for (const notification of notifications) {
      const { dedupKey, kind, title, body } = notification;
      if (suppressed.has(dedupKey)) continue;
      const itemJson = notification.item
        ? JSON.stringify(notificationItemPayload(notification.item, notification.downloadJobId))
        : undefined;
      const existing = this.deps.repo.getByDedupKey(dedupKey);
      if (existing?.title === title && existing.body === body && existing.itemJson === itemJson) {
        continue;
      }
      // Older versions keyed an episode by source too; it was announced then.
      if (!existing && kind === "new-episode" && this.deps.repo.hasKeyUnder(dedupKey)) continue;
      const record = this.deps.repo.upsert({
        dedupKey,
        kind,
        title,
        body,
        itemJson,
        createdAt: notification.createdAt,
        updatedAt: existing?.updatedAt ?? notification.updatedAt,
      });
      changed = true;
      if (existing) continue;
      if (QUIET_KINDS.has(kind)) this.deps.repo.markRead(dedupKey, now);
      else fresh.push(record);
    }
    if (!changed) return;
    if (fresh.length > 0) this.deps.onNew?.(fresh);
    this.emitChange();
  }

  listActive(limit = 50, offset = 0): NotificationRecord[] {
    return this.deps.repo.listActive(limit, offset);
  }

  listArchived(limit = 50, offset = 0): NotificationRecord[] {
    return this.deps.repo.listArchived(limit, offset);
  }

  listAllActive(): NotificationRecord[] {
    return this.deps.repo.listAllActive();
  }

  listAllArchived(): NotificationRecord[] {
    return this.deps.repo.listAllArchived();
  }

  countUnread(): number {
    return this.deps.repo.countUnread();
  }

  countActive(): number {
    return this.deps.repo.countActive();
  }

  markRead(dedupKey: string, now = new Date().toISOString()): void {
    this.deps.repo.markRead(dedupKey, now);
    this.emitChange();
  }

  markAllRead(now = new Date().toISOString()): number {
    const marked = this.deps.repo.markAllRead(now);
    this.emitChange();
    return marked;
  }

  /** Bring back what was just put away. */
  unarchive(dedupKey: string): void {
    this.deps.repo.unarchive(dedupKey);
    this.emitChange();
  }

  archive(dedupKey: string, now = new Date().toISOString()): void {
    this.deps.repo.archive(dedupKey, now);
    this.emitChange();
  }

  delete(dedupKey: string, now = new Date().toISOString()): void {
    this.deps.repo.deleteByDedupKey(dedupKey, now);
    this.emitChange();
  }

  /**
   * Remove a notification because its underlying condition cleared — NOT a
   * user delete. Unlike `delete`, no suppression tombstone is written, so the
   * same dedupKey fires again if the condition returns.
   */
  remove(dedupKey: string): void {
    this.deps.repo.removeByDedupKey(dedupKey);
    this.emitChange();
  }

  deleteByKind(kind: string): number {
    const removed = this.deps.repo.deleteByKind(kind);
    this.emitChange();
    return removed;
  }

  clearArchived(): number {
    const removed = this.deps.repo.clearArchived();
    this.emitChange();
    return removed;
  }
}

/** The persisted item, plus the failed job a download-failed notice retries. */
function notificationItemPayload(
  item: MediaItemIdentity,
  downloadJobId: string | undefined,
): MediaItemIdentity & { readonly downloadJobId?: string } {
  if (!downloadJobId) return item;
  return { ...item, downloadJobId };
}
