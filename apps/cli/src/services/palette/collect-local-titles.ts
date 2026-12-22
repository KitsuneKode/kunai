// =============================================================================
// collect-local-titles.ts — repository glue for the universal `/` palette.
//
// Runs ONCE per palette open: bulk repository reads into an in-memory entry
// list, deduped by normalized title. The per-keystroke matcher then only ever
// walks this list — no SQLite hit per typed character.
//
// Source precedence decides which row survives dedupe: history first (richest
// launch anchor — provider, position, external ids), then queue, followed,
// lists, playlists.
// =============================================================================

import { dedupeLocalTitleEntries, type LocalTitleEntry } from "@/domain/palette/local-title-index";
import type { QueueService } from "@/domain/queue/QueueService";
import { isPlaceholderTitleName } from "@/domain/types";
import {
  correctedHistoryMediaKind,
  historyContentType,
  historyEpisodeLabel,
} from "@/services/continuation/history-progress";
import type {
  FollowedTitleRepository,
  HistoryProgress,
  HistoryRepository,
  ListItem,
  ListRepository,
  PlaylistsRepository,
} from "@kunai/storage";
import type { MediaKind } from "@kunai/types";

// SAFETY: storage rows persist the provider's media-kind vocabulary verbatim;
// the corpus feeds display rows, not provider routing, so a value outside the
// union passes through unchanged rather than throwing on stale data.
const toEntryMediaKind = (mediaKind: string): MediaKind => mediaKind as MediaKind;

export type LocalTitleRepos = {
  readonly historyRepository: Pick<HistoryRepository, "listLatestByTitle">;
  readonly followedTitleRepository: Pick<FollowedTitleRepository, "listByPreference">;
  readonly listRepository: Pick<ListRepository, "getLists" | "getItems">;
  readonly playlistsRepository: Pick<PlaylistsRepository, "list" | "listItems">;
  readonly queueService: Pick<QueueService, "getUnplayed">;
};

const toMillis = (value?: string | null): number => {
  if (!value) return 0;
  const millis = Date.parse(value);
  return Number.isFinite(millis) ? millis : 0;
};

const seasonEpisodeDetail = (
  season?: number,
  episode?: number,
  absoluteEpisode?: number,
): string | null => {
  if (season !== undefined && episode !== undefined) {
    return `S${season} E${episode}`;
  }
  if (episode !== undefined) return `E${episode}`;
  if (absoluteEpisode !== undefined) return `E${absoluteEpisode}`;
  return null;
};

export function historyTitleEntry(row: HistoryProgress): LocalTitleEntry {
  return {
    titleId: row.titleId,
    mediaKind: correctedHistoryMediaKind(row),
    contentType: historyContentType(row),
    title: row.title,
    source: "history",
    providerId: row.providerId,
    externalIds: row.externalIds,
    season: row.season,
    episode: row.episode,
    absoluteEpisode: row.absoluteEpisode,
    historyEntry: row,
    recency: toMillis(row.lastWatchedAt ?? row.updatedAt),
    detail: [historyEpisodeLabel(row), "history"].filter(Boolean).join(" · "),
  };
}

export function listTitleEntry(item: ListItem, listName: string): LocalTitleEntry {
  const episodePart =
    item.contentType !== "movie" ? seasonEpisodeDetail(item.season, item.episode) : null;
  return {
    titleId: item.titleId,
    mediaKind: toEntryMediaKind(item.mediaKind),
    contentType: item.contentType,
    title: item.title,
    source: "list",
    externalIds: item.externalIds,
    season: item.season,
    episode: item.episode,
    recency: toMillis(item.addedAt),
    detail: [episodePart, listName].filter(Boolean).join(" · "),
  };
}

export function collectLocalTitleEntries(repos: LocalTitleRepos): LocalTitleEntry[] {
  const entries: LocalTitleEntry[] = [];

  for (const row of repos.historyRepository.listLatestByTitle(500)) {
    if (isPlaceholderTitleName(row.title, row.titleId)) continue;
    entries.push(historyTitleEntry(row));
  }

  for (const entry of repos.queueService.getUnplayed()) {
    if (isPlaceholderTitleName(entry.title, entry.titleId)) continue;
    const episodePart =
      entry.contentType !== "movie"
        ? seasonEpisodeDetail(entry.season, entry.episode, entry.absoluteEpisode)
        : null;
    entries.push({
      titleId: entry.titleId,
      mediaKind: toEntryMediaKind(entry.mediaKind),
      contentType: entry.contentType,
      title: entry.title,
      source: "queue",
      externalIds: entry.externalIds,
      season: entry.season,
      episode: entry.episode,
      absoluteEpisode: entry.absoluteEpisode,
      queueEntryId: entry.id,
      recency: toMillis(entry.addedAt),
      detail: [episodePart, "queued"].filter(Boolean).join(" · "),
    });
  }

  for (const preference of ["following", "implicit"] as const) {
    for (const record of repos.followedTitleRepository.listByPreference(preference)) {
      if (isPlaceholderTitleName(record.title, record.titleId)) continue;
      entries.push({
        titleId: record.titleId,
        mediaKind: toEntryMediaKind(record.mediaKind),
        title: record.title,
        source: "followed",
        recency: toMillis(record.updatedAt),
        detail: "following",
      });
    }
  }

  for (const list of repos.listRepository.getLists()) {
    for (const item of repos.listRepository.getItems(list.id)) {
      if (isPlaceholderTitleName(item.title, item.titleId)) continue;
      entries.push(listTitleEntry(item, list.name));
    }
  }

  for (const playlist of repos.playlistsRepository.list()) {
    for (const item of repos.playlistsRepository.listItems(playlist.id)) {
      if (isPlaceholderTitleName(item.title, item.titleId)) continue;
      const episodePart =
        item.contentType !== "movie"
          ? seasonEpisodeDetail(item.season, item.episode, item.absoluteEpisode)
          : null;
      entries.push({
        titleId: item.titleId,
        mediaKind: toEntryMediaKind(item.mediaKind),
        contentType: item.contentType,
        title: item.title,
        source: "playlist",
        externalIds: item.externalIds,
        season: item.season,
        episode: item.episode,
        absoluteEpisode: item.absoluteEpisode,
        recency: toMillis(item.addedAt),
        detail: [episodePart, playlist.name].filter(Boolean).join(" · "),
      });
    }
  }

  return dedupeLocalTitleEntries(entries);
}
