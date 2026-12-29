// What stopped being news puts itself away

import type { Container } from "@/container";
import { isFinished } from "@/services/continuation/history-progress";
import { isNewerVersion } from "@/services/update/upgrade-planner";

import { parseAppUpdateVersion, parseNotificationMediaItem } from "./notification-item";

type WatchedPorts = {
  readonly historyRepository: Pick<Container["historyRepository"], "listByTitleIds">;
  readonly notificationService: Pick<Container["notificationService"], "listAllActive" | "archive">;
};
type UpdatePorts = {
  readonly notificationService: Pick<Container["notificationService"], "listAllActive" | "archive">;
  readonly updateService: Pick<Container["updateService"], "currentVersion">;
};

export function settleNotices(container: WatchedPorts & UpdatePorts): void {
  settleWatched(container);
  settleUpdates(container);
}

/** Only the newest version you do not have yet is worth a line. */
function settleUpdates({ notificationService, updateService }: UpdatePorts): void {
  const updates = notificationService.listAllActive().flatMap((record) => {
    const version = parseAppUpdateVersion(record);
    return version ? [{ key: record.dedupKey, version }] : [];
  });
  const newest = updates.reduce(
    (best, { version }) => (isNewerVersion(version, best) ? version : best),
    updateService.currentVersion,
  );
  for (const { key, version } of updates) {
    if (version !== newest || version === updateService.currentVersion) {
      notificationService.archive(key);
    }
  }
}

/** An episode you have watched since is not new. */
function settleWatched(container: WatchedPorts): void {
  const waiting = container.notificationService.listAllActive().flatMap((record) => {
    const item = record.kind === "new-episode" ? parseNotificationMediaItem(record) : null;
    return item ? [{ key: record.dedupKey, item }] : [];
  });
  if (waiting.length === 0) return;
  const watched = new Set(
    container.historyRepository
      .listByTitleIds([...new Set(waiting.map(({ item }) => item.titleId))])
      .filter(isFinished)
      .map((row) => episodeKey(row.titleId, row.season, row.episode ?? row.absoluteEpisode)),
  );
  for (const { key, item } of waiting) {
    const { titleId, season, episode, absoluteEpisode } = item;
    if (watched.has(episodeKey(titleId, season, episode ?? absoluteEpisode))) {
      container.notificationService.archive(key);
    }
  }
}

function episodeKey(titleId: string, season: number | undefined, episode: number | undefined) {
  // Anime counts straight through and history files it under season 1.
  return `${titleId}:${season ?? 1}:${episode ?? 1}`;
}
