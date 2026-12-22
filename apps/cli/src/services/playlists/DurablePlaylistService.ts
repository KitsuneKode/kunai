import type { MediaProviderHint } from "@/domain/media/media-item-identity";
import type { QueueService } from "@/domain/queue/QueueService";
import type {
  PlaylistsRepository,
  UserPlaylistItemRecord,
  UserPlaylistRecord,
} from "@kunai/storage";
import type { ProviderExternalIds } from "@kunai/types";

export type { UserPlaylistItemRecord, UserPlaylistRecord };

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

  /** Add everything to the end of Up Next. */
  loadIntoQueue(queueService: QueueService, playlistId: string): number {
    return this.queueItems(queueService, this.repo.listItems(playlistId)).length;
  }

  /**
   * Put these in front of everything already waiting, to be started right
   * away. Nothing keeps a "play next" mark: a series in the playlist runs to
   * its end before the row after it, the same as anywhere else.
   */
  playItems(queueService: QueueService, items: readonly UserPlaylistItemRecord[]): string[] {
    const waiting = queueService.getUnplayed().map((entry) => entry.id);
    const added = this.queueItems(queueService, items);
    queueService.arrange([...added, ...waiting], 0);
    return added;
  }

  private queueItems(
    queueService: QueueService,
    items: readonly UserPlaylistItemRecord[],
  ): string[] {
    return items.map(
      (item) =>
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
        }).id,
    );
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

  /** Put the items in exactly this order. */
  reorderItems(playlistId: string, orderedIds: readonly string[]): void {
    this.repo.reorderItems(playlistId, orderedIds);
  }

  /** Bring back a removed item exactly as it was, position included. */
  restoreItem(item: UserPlaylistItemRecord): void {
    this.repo.addItem(item);
  }

  /** Bring back a deleted playlist with everything it held. */
  restorePlaylist(playlist: UserPlaylistRecord, items: readonly UserPlaylistItemRecord[]): void {
    this.repo.create(playlist);
    this.repo.addItems(items);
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
