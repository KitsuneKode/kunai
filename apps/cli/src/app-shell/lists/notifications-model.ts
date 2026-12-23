// Notices as rows: one per title and kind, however many episodes it covers

import type { MediaItemIdentity } from "@/domain/media/media-item-identity";
import { parseNotificationMediaItem } from "@/services/notifications/notification-item";
import type { NotificationRecord } from "@/services/storage/storage-read-models";

import type { ListRow, ListTone } from "./list-model";
import { episodeLabel, kindLabel, plural, whenLabel } from "./list-words";

export type Notice = {
  readonly id: string;
  readonly kind: string;
  /** Newest first. */
  readonly records: readonly NotificationRecord[];
  readonly items: readonly MediaItemIdentity[];
  readonly fresh: boolean;
};

/** `fresh` holds the keys that were unread when the screen opened. */
export function groupNotices(
  records: readonly NotificationRecord[],
  fresh: ReadonlySet<string>,
): readonly Notice[] {
  const groups = new Map<string, NotificationRecord[]>();
  for (const record of records) {
    const item = parseNotificationMediaItem(record);
    // New and seen stay apart, or one new episode would drag old ones back up.
    const id = item
      ? [record.kind, item.titleId, fresh.has(record.dedupKey) ? "new" : "seen"].join(":")
      : record.dedupKey;
    const group = groups.get(id);
    if (group) group.push(record);
    else groups.set(id, [record]);
  }
  const notices = [...groups].map(([id, group]): Notice => ({
    id,
    kind: group[0]?.kind ?? "",
    records: group,
    items: distinctEpisodes(group),
    fresh: group.some((record) => fresh.has(record.dedupKey)),
  }));
  return [
    ...notices.filter((notice) => notice.fresh),
    ...notices.filter((notice) => !notice.fresh),
  ];
}

function distinctEpisodes(records: readonly NotificationRecord[]): readonly MediaItemIdentity[] {
  const seen = new Set<string>();
  return records
    .flatMap((record) => parseNotificationMediaItem(record) ?? [])
    .filter((item) => {
      const key = episodeLabel(item) ?? "";
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .toSorted((a, b) => place(a) - place(b));
}

function place(item: MediaItemIdentity): number {
  return (item.season ?? 0) * 100_000 + (item.episode ?? item.absoluteEpisode ?? 0);
}

const WORDS: Readonly<Record<string, { readonly one: string; readonly many: string }>> = {
  "new-episode": { one: "is out", many: "are out" },
  "download-complete": { one: "is downloaded", many: "are downloaded" },
  "download-failed": { one: "did not download", many: "did not download" },
};

const TONES: Readonly<Record<string, ListTone>> = {
  "new-episode": "new",
  "download-complete": "done",
  "download-failed": "warn",
  "provider-health": "warn",
};

/** "S2 E4 is out", "3 episodes are downloaded". */
export function noticeText(notice: Notice): string {
  const words = WORDS[notice.kind];
  const [first] = notice.items;
  if (!words || !first) return notice.records[0]?.body ?? "";
  if (notice.items.length > 1) return `${plural(notice.items.length, "episode")} ${words.many}`;
  // One notice can cover a whole drop or a season, which its episode alone does not say.
  const body = notice.records[0]?.body ?? "";
  if (/ (is|are) out$/.test(body)) return body;
  return `${episodeLabel(first) ?? "It"} ${words.one}`;
}

export function noticeRow(notice: Notice, now: number): ListRow {
  const [record] = notice.records;
  const [item] = notice.items;
  const text = noticeText(notice);
  return {
    title: item?.title ?? record?.title ?? "",
    end: whenLabel(record?.updatedAt, now),
    kind: item ? kindLabel(item.mediaKind) : undefined,
    facts: text,
    tone: notice.fresh ? TONES[notice.kind] : undefined,
    quiet: !notice.fresh,
    about: [text],
    art: item
      ? {
          titleId: item.titleId,
          titleType: item.mediaKind === "video" ? undefined : item.contentType,
          externalIds: item.externalIds,
          isAnime: item.mediaKind === "anime",
        }
      : undefined,
  };
}
