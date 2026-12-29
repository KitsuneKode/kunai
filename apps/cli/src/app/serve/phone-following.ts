import type { Container } from "@/container";
import { parseNotificationMediaItem } from "@/services/notifications/notification-item";
import { settleNotices } from "@/services/notifications/settle-notices";
import { resolveCanonicalCatalogTitleId } from "@kunai/core";

import { historyLookup, type KnownTitle } from "./phone-cards";
import type {
  PhoneCard,
  PhoneFollowState,
  PhoneNotification,
  PhoneNotifications,
} from "./phone-types";

export type PhoneFollowingDeps = {
  readonly followedTitleRepository: Pick<Container["followedTitleRepository"], "get" | "upsert">;
  readonly notificationService: Pick<
    Container["notificationService"],
    "listAllActive" | "markRead" | "markAllRead" | "archive"
  >;
  readonly historyRepository: Pick<Container["historyRepository"], "listByTitleIds">;
  readonly updateService?: Pick<Container["updateService"], "currentVersion">;
  readonly register: (
    item: NonNullable<ReturnType<typeof parseNotificationMediaItem>>,
  ) => PhoneCard | null;
  readonly now?: () => string;
};

function followedIdOf(known: KnownTitle): string {
  return resolveCanonicalCatalogTitleId(historyLookup(known));
}

function candidateIds(known: KnownTitle): string[] {
  const lookup = historyLookup(known);
  const canonical = resolveCanonicalCatalogTitleId(lookup);
  const prefix = lookup.kind === "anime" ? "anilist:" : "tmdb:";
  const bare = known.title.id.replace(/^(?:tmdb|anilist):/, "");
  return [...new Set([canonical, known.title.id, `${prefix}${bare}`])];
}

export function followStateOf(
  repo: Pick<Container["followedTitleRepository"], "get"> | undefined,
  known: KnownTitle,
): "following" | "muted" | undefined {
  if (!repo) return undefined;
  for (const id of candidateIds(known)) {
    const pref = repo.get(id)?.preference;
    if (pref === "following" || pref === "muted") return pref;
  }
  return undefined;
}

export function createPhoneFollowing(deps: PhoneFollowingDeps) {
  const now = deps.now ?? (() => new Date().toISOString());

  function settle(): void {
    if (!deps.updateService) return;
    settleNotices({
      historyRepository: deps.historyRepository,
      notificationService: deps.notificationService,
      updateService: deps.updateService,
    });
  }

  function list(): PhoneNotifications {
    settle();
    const records = deps.notificationService
      .listAllActive()
      .filter((record) => record.kind === "new-episode");
    const items = records.map((record): PhoneNotification => {
      const parsed = parseNotificationMediaItem(record);
      const card = parsed ? deps.register(parsed) : null;
      const item: PhoneNotification = {
        dedupKey: record.dedupKey,
        title: record.title,
        body: record.body,
        read: Boolean(record.readAt),
        createdAt: record.createdAt,
      };
      return card ? { ...item, key: card.key } : item;
    });
    const unreadCount = items.reduce((sum, item) => sum + (item.read ? 0 : 1), 0);
    return { unreadCount, items };
  }

  function setFollow(known: KnownTitle, state: PhoneFollowState): PhoneFollowState {
    const lookup = historyLookup(known);
    const titleId = followedIdOf(known);
    const mediaKind = lookup.kind === "movie" ? "movie" : "series";
    deps.followedTitleRepository.upsert({
      titleId,
      mediaKind,
      title: known.title.name,
      preference: state,
      updatedAt: now(),
      externalIds: known.title.externalIds,
    });
    if (state === "muted") {
      const ids = new Set(candidateIds(known));
      for (const record of deps.notificationService.listAllActive()) {
        if (record.kind !== "new-episode") continue;
        const parsed = parseNotificationMediaItem(record);
        if (parsed && ids.has(parsed.titleId)) deps.notificationService.archive(record.dedupKey);
      }
    }
    return state;
  }

  function markRead(input: {
    readonly dedupKey?: string;
    readonly all?: true;
  }): PhoneNotifications {
    if (input.all) deps.notificationService.markAllRead(now());
    else if (input.dedupKey) deps.notificationService.markRead(input.dedupKey, now());
    return list();
  }

  return { list, setFollow, markRead };
}
