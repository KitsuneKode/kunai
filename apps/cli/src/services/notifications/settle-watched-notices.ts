// A new episode you have already watched is not news

import type { Container } from "@/container";
import { isFinished } from "@/services/continuation/history-progress";

import { parseNotificationMediaItem } from "./notification-item";

type Ports = Pick<Container, "historyRepository" | "notificationService">;

export function settleWatchedNotices(container: Ports): void {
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
