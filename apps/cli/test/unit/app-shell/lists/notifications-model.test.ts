import { expect, test } from "bun:test";

import { groupNotices, noticeRow, noticeText } from "@/app-shell/lists/notifications-model";
import { settleNotices } from "@/services/notifications/settle-notices";
import type { NotificationRecord } from "@kunai/storage";

function episode(titleId: string, number: number, kind = "new-episode"): NotificationRecord {
  return {
    id: `${kind}:${titleId}:${number}`,
    dedupKey: `${kind}:${titleId}:${number}`,
    kind,
    title: titleId,
    body: "",
    itemJson: JSON.stringify({
      mediaKind: "series",
      contentType: "series",
      titleId,
      title: titleId,
      season: 1,
      episode: number,
    }),
    createdAt: "2026-05-17T00:00:00.000Z",
    updatedAt: "2026-05-17T00:00:00.000Z",
  };
}

test("a title is one line however many episodes came out, with the next to watch first", () => {
  const [notice, ...rest] = groupNotices(
    [episode("Dark", 8), episode("Dark", 6), episode("Dark", 7)],
    new Set(),
  );
  expect(rest).toEqual([]);
  expect(notice?.items.map((item) => item.episode)).toEqual([6, 7, 8]);
  expect(notice && noticeText(notice)).toBe("3 episodes are out");
});

test("new ones come first and do not drag the seen ones back up", () => {
  const fresh = episode("Dark", 8);
  const notices = groupNotices(
    [episode("Pluto", 2), fresh, episode("Dark", 7)],
    new Set([fresh.dedupKey]),
  );
  expect(notices.map((notice) => [noticeText(notice), notice.fresh])).toEqual([
    ["S1 E8 is out", true],
    ["S1 E2 is out", false],
    ["S1 E7 is out", false],
  ]);
  const now = Date.parse("2026-05-17T10:00:00.000Z");
  expect(noticeRow(notices[0]!, now)).toMatchObject({ tone: "new", quiet: false });
  expect(noticeRow(notices[1]!, now)).toMatchObject({ tone: undefined, quiet: true });
});

test("a finished download and a failed one stay two lines", () => {
  const notices = groupNotices(
    [episode("Dark", 1, "download-complete"), episode("Dark", 2, "download-failed")],
    new Set(),
  );
  expect(notices.map(noticeText)).toEqual(["S1 E1 is downloaded", "S1 E2 did not download"]);
});

test("an episode you have watched since is no longer news", () => {
  const archived: string[] = [];
  const settle = settleNotices as (ports: unknown) => void;
  settle({
    notificationService: {
      listAllActive: () => [
        episode("Dark", 6),
        episode("Dark", 7),
        episode("Dark", 6, "download-complete"),
      ],
      archive: (key: string) => archived.push(key),
    },
    updateService: { currentVersion: "0.5.0" },
    historyRepository: {
      listByTitleIds: () => [
        { titleId: "Dark", season: 1, episode: 6, completed: true, positionSeconds: 0 },
        { titleId: "Dark", season: 1, episode: 7, completed: false, positionSeconds: 5 },
      ],
    },
  });
  expect(archived).toEqual(["new-episode:Dark:6"]);
});

test("only the newest version you do not have yet is worth a line", () => {
  const archived: string[] = [];
  const settle = settleNotices as (ports: unknown) => void;
  settle({
    updateService: { currentVersion: "0.5.0" },
    notificationService: {
      listAllActive: () =>
        ["0.4.9", "0.5.0", "0.5.1", "0.10.0"].map((version) => ({
          dedupKey: `app-update:${version}`,
          kind: "app-update",
        })),
      archive: (key: string) => archived.push(key),
    },
    historyRepository: { listByTitleIds: () => [] },
  });
  expect(archived).toEqual(["app-update:0.4.9", "app-update:0.5.0", "app-update:0.5.1"]);
});

test("the running version clears obsolete restart prompts and keeps a newer pending install", () => {
  const archived: string[] = [];
  settleNotices({
    historyRepository: { listByTitleIds: () => [] },
    updateService: { currentVersion: "0.7.1" },
    notificationService: {
      listAllActive: () =>
        ["app-restart-required:0.7.1", "app-update:0.7.2", "app-restart-required:0.7.2"].map(
          (dedupKey) => ({ ...episode("x", 1), dedupKey, kind: dedupKey.split(":")[0]! }),
        ),
      archive: (key) => {
        archived.push(key);
      },
    },
  });
  expect(archived).toEqual(["app-restart-required:0.7.1", "app-update:0.7.2"]);
});
