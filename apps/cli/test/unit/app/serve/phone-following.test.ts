import { describe, expect, test } from "bun:test";

import { createPhoneAnswers } from "@/app/serve/phone-answers";
import { createPhoneFollowing, followStateOf } from "@/app/serve/phone-following";
import type { FollowedTitleRecord, NotificationRecord } from "@kunai/storage";

import { createStubPhoneAnswersDeps, createStubPhoneLibrary } from "./phone-test-fixtures";

describe("phone-following", () => {
  test("follows, unfollows, mutes, lists unread count, and marks read", () => {
    const followed = new Map<string, FollowedTitleRecord>();
    const notices = new Map<string, NotificationRecord>([
      [
        "new-playable-episode:tmdb:42:1:5",
        {
          id: "n1",
          dedupKey: "new-playable-episode:tmdb:42:1:5",
          kind: "new-episode",
          title: "My Show",
          body: "S1 E5 is out",
          itemJson: JSON.stringify({
            titleId: "tmdb:42",
            mediaKind: "series",
            contentType: "series",
            title: "My Show",
            season: 1,
            episode: 5,
          }),
          createdAt: "2026-12-29T10:00:00Z",
          updatedAt: "2026-12-29T10:00:00Z",
        },
      ],
      [
        "app-update:9.9.9",
        {
          id: "n2",
          dedupKey: "app-update:9.9.9",
          kind: "app-update",
          title: "Update",
          body: "Ignore non-episode",
          createdAt: "2026-12-29T10:00:00Z",
          updatedAt: "2026-12-29T10:00:00Z",
        },
      ],
    ]);

    const following = createPhoneFollowing({
      now: () => "2026-12-29T12:00:00Z",
      followedTitleRepository: {
        get: (id) => followed.get(id),
        upsert: (row) => {
          followed.set(row.titleId, row);
          return row;
        },
      },
      notificationService: {
        listAllActive: () => [...notices.values()].filter((n) => !n.archivedAt),
        markRead: (key, at) => {
          const item = notices.get(key);
          if (item) notices.set(key, { ...item, readAt: at });
        },
        markAllRead: (at) => {
          let count = 0;
          for (const [k, v] of notices) {
            if (!v.readAt) {
              notices.set(k, { ...v, readAt: at });
              count += 1;
            }
          }
          return count;
        },
        archive: (key) => {
          const item = notices.get(key);
          if (item) notices.set(key, { ...item, archivedAt: "2026-12-29T12:00:00Z" });
        },
      },
      historyRepository: {
        listByTitleIds: () => [],
      },
      register: (item) => ({
        key: `screen:series:${item.titleId}`,
        title: item.title,
        kind: "series",
      }),
    });

    const known = {
      lane: "screen" as const,
      title: { id: "42", type: "series" as const, name: "My Show" },
    };

    expect(followStateOf({ get: (id) => followed.get(id) }, known)).toBeUndefined();
    expect(following.setFollow(known, "following")).toBe("following");
    expect(followStateOf({ get: (id) => followed.get(id) }, known)).toBe("following");

    const before = following.list();
    expect(before.unreadCount).toBe(1);
    expect(before.items).toHaveLength(1);
    expect(before.items[0]?.key).toBe("screen:series:tmdb:42");

    const afterRead = following.markRead({ dedupKey: "new-playable-episode:tmdb:42:1:5" });
    expect(afterRead.unreadCount).toBe(0);
    expect(afterRead.items[0]?.read).toBe(true);

    // Muting archives active notifications for that title
    following.setFollow(known, "muted");
    expect(followStateOf({ get: (id) => followed.get(id) }, known)).toBe("muted");
    expect(following.list().items).toHaveLength(0);
  });

  test("routes POST /api/follow, GET /api/notifications, and POST /api/notifications/read", async () => {
    let currentState = "implicit";
    let unread = 2;
    const answers = createPhoneAnswers(
      createStubPhoneAnswersDeps({
        library: createStubPhoneLibrary({
          known: (key: string) =>
            key === "screen:series:42"
              ? { lane: "screen", title: { id: "42", type: "series", name: "My Show" } }
              : undefined,
        }),
        following: {
          list: () => ({ unreadCount: unread, items: [] }),
          setFollow: (_known, state) => {
            currentState = state;
            return state;
          },
          markRead: (input) => {
            unread = input.all ? 0 : Math.max(0, unread - 1);
            return { unreadCount: unread, items: [] };
          },
        },
      }),
    );

    const followRes = await answers(
      new Request("http://127.0.0.1:8486/api/follow", { method: "POST" }),
      { key: "screen:series:42", state: "following" },
      "dev",
      new AbortController().signal,
    );
    expect(followRes.status).toBe(200);
    expect(currentState).toBe("following");

    const listRes = await answers(
      new Request("http://127.0.0.1:8486/api/notifications"),
      {},
      "dev",
      new AbortController().signal,
    );
    expect(await listRes.json()).toEqual({ unreadCount: 2, items: [] });

    const readRes = await answers(
      new Request("http://127.0.0.1:8486/api/notifications/read", { method: "POST" }),
      { all: true },
      "dev",
      new AbortController().signal,
    );
    expect(await readRes.json()).toEqual({ unreadCount: 0, items: [] });
  });
});
