import { describe, expect, test } from "bun:test";

import {
  createNotificationQueueState,
  enqueueNotificationItems,
  formatNotificationToast,
  NOTIFICATION_TOAST_TTL_MS,
  syncNotificationQueueFromActive,
  tickNotificationQueue,
} from "@/app-shell/notification-queue";

const item = (dedupKey: string, kind: string, title: string) => ({
  dedupKey,
  kind,
  title,
  body: "E1 is out",
});

describe("notification-queue", () => {
  test("folds duplicate dedupKey updates in the queue", () => {
    let state = createNotificationQueueState();
    state = enqueueNotificationItems(state, [item("k1", "download-complete", "Show A")], 1_000);
    state = enqueueNotificationItems(
      state,
      [item("k1", "download-complete", "Show A (retry)")],
      1_100,
    );
    expect(state.queue).toHaveLength(0);
    expect(state.current?.title).toBe("Show A (retry)");
  });

  test("priority orders queued items after the current toast expires", () => {
    let state = enqueueNotificationItems(
      createNotificationQueueState(),
      [
        { ...item("low", "app-update", "Update"), priority: "low" },
        { ...item("high", "download-failed", "Failed"), priority: "high" },
      ],
      1_000,
    );
    expect(state.current?.dedupKey).toBe("high");

    const advanced = tickNotificationQueue(state, 1_000 + NOTIFICATION_TOAST_TTL_MS);
    expect(advanced.toast).toBe(formatNotificationToast({ kind: "app-update", title: "Update" }));
    expect(advanced.state.current?.dedupKey).toBe("low");
  });

  test("sync sequences multiple unseen arrivals instead of overwriting", () => {
    const seeded = syncNotificationQueueFromActive({
      state: createNotificationQueueState(),
      active: [item("a", "download-complete", "A"), item("b", "download-failed", "B")],
      seenKeys: new Set<string>(),
      now: 2_000,
    });
    expect(seeded.toast).toBe("B: E1 is out");
    expect(seeded.state.queue).toHaveLength(1);
    expect(seeded.state.queue[0]?.dedupKey).toBe("a");

    const advanced = tickNotificationQueue(seeded.state, 2_000 + NOTIFICATION_TOAST_TTL_MS);
    expect(advanced.toast).toContain("A: E1 is out");
  });

  test("several of a kind at once are one line", () => {
    const synced = syncNotificationQueueFromActive({
      state: createNotificationQueueState(),
      active: ["A", "B", "C", "D"].map((title) => item(title, "new-episode", title)),
      seenKeys: new Set<string>(),
      now: 1_000,
    });
    expect(synced.toast).toBe("4 new episodes: A, B, C and 1 more");
    expect(synced.state.queue).toEqual([]);
  });

  test("seeded-on-mount arrivals do not toast", () => {
    const active = [item("k1", "new-episode", "A"), item("k2", "download-complete", "B")];
    const seenKeys = new Set(active.map((entry) => entry.dedupKey));
    const synced = syncNotificationQueueFromActive({
      state: createNotificationQueueState(),
      active,
      seenKeys,
      now: 1_000,
    });
    expect(synced.toast).toBeNull();
  });
});

test("background installation asks for a restart without claiming the new version is running", () => {
  expect(
    syncNotificationQueueFromActive({
      state: createNotificationQueueState(),
      active: [
        {
          ...item("app-restart-required:0.7.2", "app-restart-required", "Kunai 0.7.2 is ready"),
          body: "It starts the next time you open Kunai",
        },
      ],
      seenKeys: new Set(),
      now: 1,
    }).toast,
  ).toBe("Kunai 0.7.2 is ready · Restart to use it");
});
