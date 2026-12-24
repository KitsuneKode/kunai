// Notifications: what happened since you last looked, each with one thing to do

import type { Container } from "@/container";
import type { MediaItemIdentity } from "@/domain/media/media-item-identity";
import { canShowDesktopNotice } from "@/infra/os/desktop-notice";
import { createContainerMediaActionRouter } from "@/services/media-actions/create-container-media-action-router";
import { createNotificationDownloadRetry } from "@/services/notifications/notification-download-retry";
import {
  parseAppUpdateVersion,
  parseNotificationJobId,
  parseNotificationMediaItem,
} from "@/services/notifications/notification-item";
import { settleNotices } from "@/services/notifications/settle-notices";
import React, { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { historyDataFor, historyTarget, playLabel } from "./history-list";
import { playDownload, playExactly } from "./launch-from-list";
import { useListHost } from "./list-host-context";
import { REMOVE_ACTION, type ListAction } from "./list-model";
import { episodeLabel } from "./list-words";
import { groupNotices, noticeRow, noticeText, type Notice } from "./notifications-model";
import { playHistorySelection } from "./play-history-selection";
import { StageList } from "./stage-list";
import { titleActions } from "./title-actions";
import { openReleasePage, updateNow } from "./update-from-list";

export function NotificationsList({ container }: { readonly container: Container }) {
  const { online } = useListHost();
  const { notificationService: notices, stateManager, config } = container;
  const [notice, setNotice] = useState<string | null>(null);
  const [, redraw] = useState(0);
  // What was unread stays marked as new while this screen is open, though
  // looking at it has already counted as reading it.
  const [fresh] = useState(() => new Set<string>());
  const revision = useSyncExternalStore(
    (listener) => notices.subscribe(listener),
    () => notices.getRevision(),
  );
  const groups = useMemo(() => {
    const records = notices.listAllActive();
    for (const record of records) if (!record.readAt) fresh.add(record.dedupKey);
    return groupNotices(records, fresh);
    // oxlint-disable-next-line react/memo-dependencies, react-hooks/exhaustive-deps -- `revision` says a notice changed
  }, [fresh, notices, revision]);

  useEffect(() => settleNotices(container), [container]);
  useEffect(() => {
    if (notices.countUnread() > 0) notices.markAllRead();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- `revision` says a notice changed
  }, [notices, revision]);

  const putAway = (gone: readonly Notice[]) => {
    const keys = gone.flatMap((group) => group.records.map((record) => record.dedupKey));
    for (const key of keys) notices.archive(key);
    container.sessionUndo?.recordInverse({
      label: gone.length === 1 ? "Dismissed" : `Dismissed ${gone.length}`,
      undoNoun: "dismiss",
      revert: () => {
        for (const key of keys) notices.unarchive(key);
        return { kind: "reverted" };
      },
    });
  };
  const seeDownloads: ListAction = {
    id: "downloads",
    label: "See downloads",
    run: () =>
      stateManager.dispatch({ type: "OPEN_OVERLAY", overlay: { type: "library", view: "queue" } }),
  };

  const tryAgain = async (group: Notice) => {
    if (!online) throw new Error("You are offline. Try again once you are back.");
    const retry = createNotificationDownloadRetry(container.downloadService);
    for (const record of group.records) {
      const item = parseNotificationMediaItem(record);
      if (!item) continue;
      const outcome = await retry.retryFailed({ jobId: parseNotificationJobId(record), item });
      if (outcome.status === "unavailable") throw new Error(outcome.reason);
      notices.remove(record.dedupKey);
    }
    setNotice("Downloading again.");
  };

  const mainActions = (group: Notice): readonly ListAction[] => {
    const [record] = group.records;
    const [item] = group.items;
    switch (group.kind) {
      case "new-episode":
        return item ? [playEpisode(container, item)] : [];
      case "download-complete": {
        const jobId = item ? readyDownload(container, group.items) : null;
        return [
          ...(jobId
            ? [
                {
                  id: "play",
                  label: ["Play", item && episodeLabel(item)].filter(Boolean).join(" "),
                  run: () => playDownload(container, jobId),
                },
              ]
            : []),
          {
            ...seeDownloads,
            run: () =>
              stateManager.dispatch({ type: "OPEN_OVERLAY", overlay: { type: "library" } }),
          },
        ];
      }
      case "download-failed":
        return [{ id: "again", label: "Try again", run: () => tryAgain(group) }, seeDownloads];
      case "app-update": {
        const version = record ? parseAppUpdateVersion(record) : null;
        return [
          {
            id: "update",
            label: "Update now",
            run: async () => {
              setNotice("Updating.");
              setNotice(await updateNow(container, version, setNotice));
            },
          },
          { id: "changes", label: "See what is new", run: () => openReleasePage(version) },
        ];
      }
      case "provider-health":
        return [
          {
            id: "source",
            label: "Choose another source",
            run: () =>
              stateManager.dispatch({
                type: "OPEN_OVERLAY",
                overlay: { type: "settings", initialSectionId: "section:sources" },
              }),
          },
        ];
      default:
        return [];
    }
  };

  const actionsOf = (group: Notice): readonly ListAction[] => {
    const [item] = group.items;
    const main = mainActions(group);
    const dismiss: ListAction = {
      id: REMOVE_ACTION,
      label: "Dismiss",
      run: () => putAway([group]),
    };
    return [
      ...main,
      ...(item && group.kind !== "download-failed"
        ? titleActions(item, {
            container,
            source: "notifications",
            onNotice: setNotice,
            online,
            omit: [
              "favorite",
              "playlist",
              "save",
              "follow",
              ...(group.kind === "download-complete" ? (["download"] as const) : []),
            ],
          })
        : []),
      ...(item && group.kind === "new-episode"
        ? [
            {
              id: "mute",
              label: "Mute this title",
              run: async () => {
                const result = await createContainerMediaActionRouter(container).run({
                  actionId: "mute",
                  item,
                  source: "notifications",
                });
                if (result.status === "unsupported") throw new Error(result.reason);
                putAway([group]);
              },
            },
          ]
        : []),
      dismiss,
    ];
  };

  const desktop = config.desktopNotifications;
  const tools: readonly ListAction[] = [
    ...(groups.length > 1
      ? [{ id: "clear", label: "Dismiss all", run: () => putAway(groups) }]
      : []),
    // Not in an empty inbox, where it would be the one thing Enter does.
    ...(groups.length > 0 && (desktop || canShowDesktopNotice())
      ? [
          {
            id: "desktop",
            label: desktop ? "Keep them off the desktop" : "Show on the desktop too",
            run: async () => {
              await config.update({ desktopNotifications: !desktop });
              await config.save();
              setNotice(
                desktop ? "Only shown here now." : "Shown on the desktop while Kunai is open.",
              );
              redraw((count) => count + 1);
            },
          },
        ]
      : []),
  ];

  return (
    <StageList
      name="Notifications"
      items={groups}
      idOf={(group) => group.id}
      textOf={noticeSearchText}
      rowOf={(group) => noticeRow(group, Date.now())}
      groupOf={(group) => (group.fresh ? "New" : "Earlier")}
      actionsOf={actionsOf}
      tools={tools}
      notice={notice}
      empty={{
        title: "Nothing new",
        line: "New episodes of what you follow, finished downloads and updates show here.",
      }}
    />
  );
}

function noticeSearchText(group: Notice): string {
  return `${group.items[0]?.title ?? group.records[0]?.title ?? ""} ${noticeText(group)}`.toLowerCase();
}

/** The episode after your last one when there is one, otherwise the one it names. */
function playEpisode(container: Container, item: MediaItemIdentity): ListAction {
  const entry = container.historyRepository.getLatestForTitle(item.titleId);
  if (entry) {
    const preference = container.config.getRaw().continueSourcePreference ?? "auto";
    const data = historyDataFor(container, [entry]);
    const target = historyTarget({ titleId: item.titleId, entry }, data.context, preference);
    if (target.state !== "again") {
      return {
        id: "play",
        label: playLabel(target),
        run: () => playHistorySelection(container, target.selection, preference),
      };
    }
  }
  const part = episodeLabel(item);
  return {
    id: "play",
    label: part ? `Play ${part}` : "Play",
    run: () => playExactly(container, item),
  };
}

function readyDownload(container: Container, items: readonly MediaItemIdentity[]): string | null {
  for (const item of items) {
    const jobs = container.downloadService
      .listCompleted(5_000)
      .filter((job) => job.titleId === item.titleId);
    const wanted = item.episode ?? item.absoluteEpisode;
    const job = jobs.find(
      (candidate) =>
        candidate.episode === wanted &&
        (item.season === undefined || candidate.season === item.season),
    );
    if (job) return job.id;
  }
  return null;
}
