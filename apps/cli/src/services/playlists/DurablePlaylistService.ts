import type { MediaProviderHint } from "@/domain/media/media-item-identity";
import type { QueueService } from "@/domain/queue/QueueService";
import type { PlaylistsRepository, UserPlaylistRecord } from "@kunai/storage";
import type { ProviderExternalIds } from "@kunai/types";

import {
  exportKunaiPlaylist,
  importKunaiPlaylist,
  type KunaiPlaylistDocument,
  type KunaiPlaylistExportInput,
} from "./KunaiPlaylistFormat";
import type { PlaylistProgressProjectionInput } from "./PlaylistProjectionService";
import { projectPlaylistItems } from "./PlaylistProjectionService";

export interface DurablePlaylistClock {
  readonly now: () => string;
  readonly id: (prefix: string) => string;
}

export interface DurablePlaylistItemInput {
  readonly titleId: string;
  readonly mediaKind: string;
  readonly contentType?: "movie" | "series";
  readonly externalIds?: ProviderExternalIds;
  readonly title: string;
  readonly season?: number;
  readonly episode?: number;
  readonly absoluteEpisode?: number;
  readonly providerHints?: readonly (
    | MediaProviderHint
    | (MediaProviderHint & Record<string, unknown>)
  )[];
  readonly notes?: string;
}

export class DurablePlaylistService {
  constructor(
    private readonly repo: PlaylistsRepository,
    private readonly clock: DurablePlaylistClock = {
      now: () => new Date().toISOString(),
      id: (prefix) => `${prefix}-${crypto.randomUUID()}`,
    },
  ) {}

  createPlaylist(name: string, description?: string): UserPlaylistRecord {
    const now = this.clock.now();
    return this.repo.create({
      id: this.clock.id("playlist"),
      name,
      description,
      createdAt: now,
      updatedAt: now,
    });
  }

  listPlaylists(): UserPlaylistRecord[] {
    return this.repo.list();
  }

  listItems(playlistId: string) {
    return this.repo.listItems(playlistId);
  }

  addItem(playlistId: string, input: DurablePlaylistItemInput): void {
    const items = this.repo.listItems(playlistId);
    this.repo.addItem({
      id: this.clock.id("playlist-item"),
      playlistId,
      titleId: input.titleId,
      mediaKind: input.mediaKind,
      contentType: input.contentType,
      externalIds: input.externalIds,
      title: input.title,
      season: input.season,
      episode: input.episode,
      absoluteEpisode: input.absoluteEpisode,
      // Not the count: after a removal that number is already taken.
      sortOrder: items.reduce((last, item) => Math.max(last, item.sortOrder), -1) + 1,
      providerHintsJson: JSON.stringify(input.providerHints ?? []),
      notes: input.notes,
      addedAt: this.clock.now(),
    });
  }

  exportPlaylist(
    playlistId: string,
    name: string,
    progress: readonly PlaylistProgressProjectionInput[],
  ): KunaiPlaylistDocument {
    const items = this.repo.listItems(playlistId);
    const projected = projectPlaylistItems({
      items: items.map((item) => ({
        id: item.id,
        playlistId: item.playlistId,
        titleId: item.titleId,
        mediaKind: item.mediaKind,
        title: item.title,
        season: item.season,
        episode: item.episode,
        sortOrder: item.sortOrder,
        addedAt: item.addedAt,
      })),
      progress,
    });

    const exportItems: KunaiPlaylistExportInput["items"] = items.map((item) => {
      const progressItem = projected.find((candidate) => candidate.id === item.id);
      return {
        titleId: item.titleId,
        mediaKind: item.mediaKind,
        contentType: item.contentType,
        externalIds: item.externalIds,
        title: item.title,
        season: item.season,
        episode: item.episode,
        absoluteEpisode: item.absoluteEpisode,
        sortOrder: item.sortOrder,
        providerHints: parseProviderHints(item.providerHintsJson),
        progressPercent: progressItem?.progressPercent,
      };
    });

    return exportKunaiPlaylist({
      playlist: { id: playlistId, name },
      items: exportItems,
      exportedAt: this.clock.now(),
    });
  }

  loadIntoQueue(queueService: QueueService, playlistId: string): number {
    const items = [...this.repo.listItems(playlistId)].sort(
      (left, right) => left.sortOrder - right.sortOrder,
    );
    for (const item of items) {
      queueService.enqueue({
        title: item.title,
        mediaKind: item.mediaKind,
        contentType: item.contentType,
        externalIds: item.externalIds,
        titleId: item.titleId,
        season: item.season,
        episode: item.episode,
        absoluteEpisode: item.absoluteEpisode,
        source: "durable-playlist",
      });
    }
    return items.length;
  }

  importPlaylist(document: KunaiPlaylistDocument): UserPlaylistRecord {
    const imported = importKunaiPlaylist(document);
    const playlist = this.createPlaylist(imported.playlist.name, "Imported Kunai playlist");
    this.repo.addItems(
      [...imported.items]
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((item, sortOrder) => ({
          id: this.clock.id("playlist-item"),
          playlistId: playlist.id,
          titleId: item.titleId,
          mediaKind: item.mediaKind,
          contentType: item.contentType,
          externalIds: item.externalIds,
          title: item.title,
          season: item.season,
          episode: item.episode,
          absoluteEpisode: item.absoluteEpisode,
          sortOrder,
          providerHintsJson: JSON.stringify(item.providerHints ?? []),
          addedAt: this.clock.now(),
        })),
    );
    return playlist;
  }

  renamePlaylist(playlistId: string, name: string): UserPlaylistRecord {
    return this.repo.updatePlaylist(playlistId, {
      name,
      updatedAt: this.clock.now(),
    });
  }

  deletePlaylist(playlistId: string): void {
    this.repo.deletePlaylist(playlistId);
  }

  removeItem(itemId: string): void {
    this.repo.removeItem(itemId);
  }

  /** Swap an item with its neighbour; false at either end or for an unknown id. */
  moveItem(playlistId: string, itemId: string, direction: -1 | 1): boolean {
    const ids = this.repo.listItems(playlistId).map((item) => item.id);
    const from = ids.indexOf(itemId);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= ids.length) return false;
    const neighbour = ids[to];
    if (neighbour === undefined) return false;
    ids[to] = itemId;
    ids[from] = neighbour;
    this.repo.reorderItems(playlistId, ids);
    return true;
  }
}

function parseProviderHints(value: string | undefined): readonly MediaProviderHint[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((hint): hint is Record<string, unknown> => Boolean(hint) && typeof hint === "object")
      .flatMap((hint) =>
        typeof hint.providerId === "string"
          ? [
              {
                providerId: hint.providerId,
                sourceId: typeof hint.sourceId === "string" ? hint.sourceId : undefined,
                qualityLabel: typeof hint.qualityLabel === "string" ? hint.qualityLabel : undefined,
              },
            ]
          : [],
      );
  } catch {
    return [];
  }
}
