import type { Container } from "@/container";
import { mergeHistoryWatchState } from "@/domain/continuation/merge-history-progress";
import type { SavedFilter } from "@/domain/search/categories";
import type { createSavedFiltersStore } from "@/services/persistence/saved-filters";
import type { HistoryProgress, HistoryRepository, ListItem } from "@kunai/storage";
import { isJsonNumber, type JsonObject, type JsonValue, type LooseJsonValue } from "@kunai/types";

import {
  asMediaKind,
  BACKUP_VERSION,
  listEntryFromItem,
  parseBackup,
  SAFE_SETTINGS_KEYS,
  sanitizeExternalIds,
  type BackupHistoryEntry,
  type BackupListEntry,
  type ParsedBackup,
} from "./phone-backup-parse";
import { changeSettings, readSettings } from "./phone-settings";
import type { PhoneBackupResult, PhoneBackupSummary, PhoneSettings } from "./phone-types";

export { BACKUP_VERSION, parseBackup };

type BackupListEntryDraft = { -readonly [K in keyof BackupListEntry]: BackupListEntry[K] };
type BackupHistoryEntryDraft = {
  -readonly [K in keyof BackupHistoryEntry]: BackupHistoryEntry[K];
};
type HistoryProgressDraft = { -readonly [K in keyof HistoryProgress]: HistoryProgress[K] };
type BackupSummaryDraft = { -readonly [K in keyof PhoneBackupSummary]: PhoneBackupSummary[K] };

export type PhoneBackupDeps = {
  readonly listService: {
    readonly getWatchlist: () => readonly ListItem[];
    readonly getFavorites: () => readonly ListItem[];
    readonly addToWatchlist: (item: BackupListEntry) => void;
    readonly addToFavorites: (item: BackupListEntry) => void;
    readonly removeFromWatchlist?: (titleId: string) => void;
    readonly removeFromFavorites?: (titleId: string) => void;
  };
  readonly historyRepository: Pick<
    HistoryRepository,
    "listAllProgress" | "getProgress" | "upsertProgress"
  > &
    Partial<Pick<HistoryRepository, "deleteProgressByKey" | "restoreProgressRow">>;
  readonly queueService: Pick<Container["queueService"], "getUnplayed" | "enqueueMediaItem"> &
    Partial<Pick<Container["queueService"], "remove">>;
  readonly savedFilters: Pick<
    ReturnType<typeof createSavedFiltersStore>,
    "list" | "add" | "flush"
  > &
    Partial<Pick<ReturnType<typeof createSavedFiltersStore>, "remove" | "restore">>;
  readonly settings: {
    readonly read: () => PhoneSettings;
    readonly change: (body: JsonObject) => Promise<PhoneSettings | null>;
  };
  /** Wraps all SQLite mutations in one transaction when a real database is wired. */
  readonly runTransaction?: <T>(work: () => T) => T;
  readonly now?: () => string;
};

function listKey(entry: { readonly titleId: string; readonly mediaKind: string }): string {
  return `${entry.mediaKind}:${entry.titleId}`;
}

function queueKey(entry: {
  readonly titleId: string;
  readonly mediaKind: string;
  readonly season?: number;
  readonly episode?: number;
}): string {
  return `${entry.mediaKind}:${entry.titleId}:${entry.season ?? ""}:${entry.episode ?? ""}`;
}

function toHistoryProgress(entry: BackupHistoryEntry): HistoryProgress {
  const progress: HistoryProgressDraft = {
    key: queueKey(entry),
    titleId: entry.titleId,
    mediaKind: entry.mediaKind,
    title: entry.title,
    season: entry.season,
    episode: entry.episode,
    absoluteEpisode: entry.absoluteEpisode,
    positionSeconds: entry.positionSeconds,
    durationSeconds: entry.durationSeconds,
    watchedSeconds: entry.watchedSeconds ?? 0,
    completed: entry.completed,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    externalIds: entry.externalIds,
    posterUrl: entry.posterUrl,
  };
  if (entry.completedAt) progress.completedAt = entry.completedAt;
  if (entry.lastWatchedAt) progress.lastWatchedAt = entry.lastWatchedAt;
  return progress;
}

function shouldUpdateHistory(existing: HistoryProgress, incoming: BackupHistoryEntry): boolean {
  if (incoming.completed && !existing.completed) return true;
  if (
    !existing.completed &&
    !incoming.completed &&
    incoming.positionSeconds > existing.positionSeconds
  )
    return true;
  if ((incoming.watchedSeconds ?? 0) > (existing.watchedSeconds ?? 0)) return true;
  if ((incoming.durationSeconds ?? 0) > (existing.durationSeconds ?? 0)) return true;
  return false;
}

export function createPhoneBackup(deps: PhoneBackupDeps) {
  const now = deps.now ?? (() => new Date().toISOString());
  const runTransaction = deps.runTransaction ?? (<T>(work: () => T) => work());
  const currentYear = () => {
    const parsedYear = Number(now().slice(0, 4));
    return Number.isInteger(parsedYear) && parsedYear >= 1970
      ? parsedYear
      : new Date().getUTCFullYear();
  };

  function exportLibrary() {
    const watchlist = deps.listService
      .getWatchlist()
      .map(listEntryFromItem)
      .filter((entry): entry is BackupListEntry => entry !== null);
    const favorites = deps.listService
      .getFavorites()
      .map(listEntryFromItem)
      .filter((entry): entry is BackupListEntry => entry !== null);
    const history: BackupHistoryEntry[] = deps.historyRepository
      .listAllProgress()
      .filter((row) => row.mediaKind !== "video" && !row.externalIds?.youtubeId)
      .map((row): BackupHistoryEntry => {
        const entry: BackupHistoryEntryDraft = {
          titleId: row.titleId,
          mediaKind: asMediaKind(row.mediaKind),
          title: row.title,
          positionSeconds: row.positionSeconds,
          completed: row.completed,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        };
        if (isJsonNumber(row.season)) entry.season = row.season;
        if (isJsonNumber(row.episode)) entry.episode = row.episode;
        if (isJsonNumber(row.absoluteEpisode)) entry.absoluteEpisode = row.absoluteEpisode;
        if (isJsonNumber(row.durationSeconds)) entry.durationSeconds = row.durationSeconds;
        if (isJsonNumber(row.watchedSeconds)) entry.watchedSeconds = row.watchedSeconds;
        if (row.completedAt) entry.completedAt = row.completedAt;
        if (row.lastWatchedAt) entry.lastWatchedAt = row.lastWatchedAt;
        if (row.externalIds) {
          const externalIds = sanitizeExternalIds(row.externalIds);
          if (externalIds) entry.externalIds = externalIds;
        }
        if (row.posterUrl && row.posterUrl.startsWith("https://")) entry.posterUrl = row.posterUrl;
        return entry;
      });
    const upNext: BackupListEntry[] = deps.queueService
      .getUnplayed()
      .filter((entry) => entry.mediaKind !== "video" && !entry.externalIds?.youtubeId)
      .map((entry): BackupListEntry => {
        const item: BackupListEntryDraft = {
          titleId: entry.titleId,
          mediaKind: asMediaKind(entry.mediaKind),
          title: entry.title,
        };
        if (entry.contentType === "movie" || entry.contentType === "series") {
          item.contentType = entry.contentType;
        }
        if (isJsonNumber(entry.season)) item.season = entry.season;
        if (isJsonNumber(entry.episode)) item.episode = entry.episode;
        if (isJsonNumber(entry.absoluteEpisode)) item.absoluteEpisode = entry.absoluteEpisode;
        if (entry.externalIds) {
          const externalIds = sanitizeExternalIds(entry.externalIds);
          if (externalIds) item.externalIds = externalIds;
        }
        return item;
      });
    const saved = deps.savedFilters.list();
    // Only explicit safe settings from readSettings() — never keys, tokens, or installId.
    const rawSettings = deps.settings.read();
    const settings: Partial<PhoneSettings> = {};
    for (const key of SAFE_SETTINGS_KEYS) {
      Object.assign(settings, { [key]: rawSettings[key] });
    }
    return {
      version: BACKUP_VERSION,
      exportedAt: now(),
      watchlist,
      favorites,
      history,
      upNext,
      savedFilters: saved,
      settings,
    };
  }

  function diff(parsed: ParsedBackup): PhoneBackupSummary {
    const existingWatchlist = new Set(deps.listService.getWatchlist().map(listKey));
    const existingFavorites = new Set(deps.listService.getFavorites().map(listKey));
    const existingQueue = new Set(deps.queueService.getUnplayed().map(queueKey));
    const existingFilters = new Set(deps.savedFilters.list().map((f) => f.id));
    const currentSettings = deps.settings.read();

    const watchlist = parsed.watchlist.filter((e) => !existingWatchlist.has(listKey(e))).length;
    const favorites = parsed.favorites.filter((e) => !existingFavorites.has(listKey(e))).length;
    const upNext = parsed.upNext.filter((e) => !existingQueue.has(queueKey(e))).length;
    const savedFilters = parsed.savedFilters.filter((f) => !existingFilters.has(f.id)).length;
    let history = 0;
    for (const entry of parsed.history) {
      const existing = deps.historyRepository.getProgress(
        {
          id: entry.titleId,
          kind: entry.mediaKind,
          title: entry.title,
          externalIds: entry.externalIds,
        },
        entry.mediaKind === "movie"
          ? undefined
          : {
              season: entry.season,
              episode: entry.episode,
              absoluteEpisode: entry.absoluteEpisode,
            },
      );
      if (!existing || shouldUpdateHistory(existing, entry)) history += 1;
    }
    let settings = 0;
    for (const key of SAFE_SETTINGS_KEYS) {
      const value = parsed.settings[key];
      if (value !== undefined && currentSettings[key] !== value) {
        settings += 1;
      }
    }
    const summary: BackupSummaryDraft = {
      watchlist,
      favorites,
      history,
      upNext,
      savedFilters,
      settings,
    };
    if (parsed.ignoredFields.length > 0) summary.ignoredFields = parsed.ignoredFields;
    if (parsed.skippedSettings.length > 0) summary.skippedSettings = parsed.skippedSettings;
    if (parsed.skippedFilters > 0) summary.skippedFilters = parsed.skippedFilters;
    if (parsed.skippedYoutube > 0) summary.skippedYoutube = parsed.skippedYoutube;
    return summary;
  }

  function preview(payload: LooseJsonValue): PhoneBackupSummary | { readonly error: string } {
    const parsed = parseBackup(payload, currentYear());
    if ("error" in parsed) return parsed;
    return diff(parsed);
  }

  async function importLibrary(
    payload: LooseJsonValue,
  ): Promise<PhoneBackupResult | { readonly error: string }> {
    const parsed = parseBackup(payload, currentYear());
    if ("error" in parsed) return parsed;

    // Plan every change before mutating any store.
    const existingWatchlist = new Set(deps.listService.getWatchlist().map(listKey));
    const watchlistToAdd: BackupListEntry[] = [];
    for (const entry of parsed.watchlist) {
      if (existingWatchlist.has(listKey(entry))) continue;
      existingWatchlist.add(listKey(entry));
      watchlistToAdd.push(entry);
    }

    const existingFavorites = new Set(deps.listService.getFavorites().map(listKey));
    const favoritesToAdd: BackupListEntry[] = [];
    for (const entry of parsed.favorites) {
      if (existingFavorites.has(listKey(entry))) continue;
      existingFavorites.add(listKey(entry));
      favoritesToAdd.push(entry);
    }

    const existingQueue = new Set(deps.queueService.getUnplayed().map(queueKey));
    const upNextToAdd: BackupListEntry[] = [];
    for (const entry of parsed.upNext) {
      if (existingQueue.has(queueKey(entry))) continue;
      existingQueue.add(queueKey(entry));
      upNextToAdd.push(entry);
    }

    const existingFilters = new Set(deps.savedFilters.list().map((f) => f.id));
    const filtersToAdd: SavedFilter[] = [];
    for (const entry of parsed.savedFilters) {
      if (existingFilters.has(entry.id)) continue;
      existingFilters.add(entry.id);
      filtersToAdd.push(entry);
    }

    const currentSettings = deps.settings.read();
    const settingPatch: { [key: string]: JsonValue } = {};
    let settingPatchCount = 0;
    for (const key of SAFE_SETTINGS_KEYS) {
      const value = parsed.settings[key];
      if (value !== undefined && currentSettings[key] !== value) {
        settingPatch[key] = value;
        settingPatchCount += 1;
      }
    }

    const added: BackupSummaryDraft = {
      watchlist: 0,
      favorites: 0,
      history: 0,
      upNext: 0,
      savedFilters: 0,
      settings: 0,
    };

    const insertedWatchlistIds: string[] = [];
    const insertedFavoriteIds: string[] = [];
    const insertedHistoryKeys: string[] = [];
    const previousHistoryRows = new Map<string, HistoryProgress>();
    const insertedQueueIds: string[] = [];

    // 1. All SQLite writes run atomically in one transaction.
    runTransaction(() => {
      for (const entry of watchlistToAdd) {
        deps.listService.addToWatchlist(entry);
        insertedWatchlistIds.push(entry.titleId);
        added.watchlist += 1;
      }
      for (const entry of favoritesToAdd) {
        deps.listService.addToFavorites(entry);
        insertedFavoriteIds.push(entry.titleId);
        added.favorites += 1;
      }
      for (const entry of parsed.history) {
        const title = {
          id: entry.titleId,
          kind: entry.mediaKind,
          title: entry.title,
          externalIds: entry.externalIds,
        };
        const episode =
          entry.mediaKind === "movie"
            ? undefined
            : {
                season: entry.season,
                episode: entry.episode,
                absoluteEpisode: entry.absoluteEpisode,
              };
        const existing = deps.historyRepository.getProgress(title, episode);
        if (!existing) {
          deps.historyRepository.upsertProgress({
            title,
            episode,
            positionSeconds: entry.positionSeconds,
            durationSeconds: entry.durationSeconds,
            watchedSeconds: entry.watchedSeconds,
            completed: entry.completed,
            completedAt: entry.completedAt ?? undefined,
            lastWatchedAt: entry.lastWatchedAt ?? undefined,
            posterUrl: entry.posterUrl,
            updatedAt: entry.updatedAt,
          });
          const inserted = deps.historyRepository.getProgress(title, episode);
          if (inserted && !previousHistoryRows.has(inserted.key)) {
            insertedHistoryKeys.push(inserted.key);
          }
          added.history += 1;
          continue;
        }
        if (!shouldUpdateHistory(existing, entry)) continue;
        if (!previousHistoryRows.has(existing.key) && !insertedHistoryKeys.includes(existing.key)) {
          previousHistoryRows.set(existing.key, existing);
        }
        const merged = mergeHistoryWatchState(existing, toHistoryProgress(entry));
        deps.historyRepository.upsertProgress({
          title,
          episode,
          positionSeconds: merged.positionSeconds,
          durationSeconds: merged.durationSeconds,
          watchedSeconds: merged.watchedSeconds,
          completed: merged.completed,
          completedAt: merged.completedAt ?? undefined,
          lastWatchedAt: merged.lastWatchedAt ?? undefined,
          updatedAt: now(),
        });
        added.history += 1;
      }
      for (const entry of upNextToAdd) {
        const created = deps.queueService.enqueueMediaItem(entry, {
          placement: "end",
          source: "phone-import",
        });
        insertedQueueIds.push(created.id);
        added.upNext += 1;
      }
    });

    const rollbackSqlite = () => {
      try {
        runTransaction(() => {
          for (const titleId of insertedWatchlistIds) {
            deps.listService.removeFromWatchlist?.(titleId);
          }
          for (const titleId of insertedFavoriteIds) {
            deps.listService.removeFromFavorites?.(titleId);
          }
          for (const key of insertedHistoryKeys) {
            deps.historyRepository.deleteProgressByKey?.(key);
          }
          for (const previous of previousHistoryRows.values()) {
            deps.historyRepository.restoreProgressRow?.(previous);
          }
          for (const id of insertedQueueIds) {
            deps.queueService.remove?.(id);
          }
        });
      } catch {
        // Best-effort undo so the original failure is surfaced.
      }
    };

    // 2. Saved filters and settings run after the SQLite transaction; undo on failure.
    const previousFilters = [...deps.savedFilters.list()];
    const addedFilterIds: string[] = [];
    const rollbackFilters = async () => {
      if (addedFilterIds.length === 0 || !deps.savedFilters.remove) return;
      const present = new Set(deps.savedFilters.list().map((entry) => entry.id));
      let changed = false;
      for (const id of addedFilterIds) {
        if (present.has(id) && deps.savedFilters.remove(id)) {
          changed = true;
        }
      }
      if (deps.savedFilters.restore) {
        const remaining = new Set(deps.savedFilters.list().map((entry) => entry.id));
        for (const [index, entry] of previousFilters.entries()) {
          if (!remaining.has(entry.id)) {
            deps.savedFilters.restore(entry, index);
            changed = true;
          }
        }
      }
      if (changed) {
        await deps.savedFilters.flush().catch(() => {});
      }
    };

    try {
      for (const entry of filtersToAdd) {
        deps.savedFilters.add({
          id: entry.id,
          name: entry.name,
          query: entry.query,
          lane: entry.lane,
          createdAt: entry.createdAt,
        });
        addedFilterIds.push(entry.id);
        added.savedFilters += 1;
      }
      if (added.savedFilters > 0) await deps.savedFilters.flush();

      if (settingPatchCount > 0) {
        const updated = await deps.settings.change(settingPatch);
        if (!updated) {
          await rollbackFilters();
          rollbackSqlite();
          return { error: "Could not save settings. Nothing was changed." };
        }
        added.settings = settingPatchCount;
      }
    } catch (error) {
      await rollbackFilters();
      rollbackSqlite();
      throw error;
    }

    if (parsed.ignoredFields.length > 0) added.ignoredFields = parsed.ignoredFields;
    if (parsed.skippedSettings.length > 0) added.skippedSettings = parsed.skippedSettings;
    if (parsed.skippedFilters > 0) added.skippedFilters = parsed.skippedFilters;
    if (parsed.skippedYoutube > 0) added.skippedYoutube = parsed.skippedYoutube;
    return { added };
  }

  return { exportLibrary, preview, importLibrary };
}

export { readSettings, changeSettings };
