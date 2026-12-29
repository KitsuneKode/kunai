import type { Container } from "@/container";
import { mergeHistoryWatchState } from "@/domain/continuation/merge-history-progress";
import type { SavedFilter } from "@/domain/search/categories";
import type { createSavedFiltersStore } from "@/services/persistence/saved-filters";
import type { HistoryProgress, HistoryRepository, ListItem } from "@kunai/storage";
import {
  isJsonNumber,
  isJsonObject,
  isJsonString,
  type JsonObject,
  type JsonValue,
  type LooseJsonValue,
  type ProviderExternalIds,
} from "@kunai/types";

import { changeSettings, readSettings } from "./phone-settings";
import type { PhoneBackupResult, PhoneBackupSummary, PhoneSettings } from "./phone-types";

type BackupListEntryDraft = { -readonly [K in keyof BackupListEntry]: BackupListEntry[K] };
type BackupHistoryEntryDraft = {
  -readonly [K in keyof BackupHistoryEntry]: BackupHistoryEntry[K];
};
type HistoryProgressDraft = { -readonly [K in keyof HistoryProgress]: HistoryProgress[K] };
type BackupSummaryDraft = { -readonly [K in keyof PhoneBackupSummary]: PhoneBackupSummary[K] };

export const BACKUP_VERSION = 1;
const MAX_BACKUP_ITEMS = 10_000;

/** Fields that must never appear in an export or take effect on import. */
const FORBIDDEN_SETTING_KEYS = new Set([
  "analytics",
  "usageAnalytics",
  "analyticsEnabled",
  "installId",
  "tmdbApiKey",
  "wyzieApiKey",
  "relayUrl",
  "relayToken",
  "token",
  "apiKey",
  "password",
  "cookies",
  "secret",
]);

const SAFE_SETTINGS_KEYS = [
  "movieSubtitles",
  "seriesSubtitles",
  "animeSubtitles",
  "movieAudio",
  "seriesAudio",
  "animeAudio",
  "movieQuality",
  "seriesQuality",
  "animeQuality",
  "animeTitlePreference",
  "autoNext",
  "skipIntro",
  "skipRecap",
  "skipCredits",
  "skipFillerEpisodes",
  "skipRecapEpisodes",
] as const satisfies readonly (keyof PhoneSettings)[];

type SafeSettingKey = (typeof SAFE_SETTINGS_KEYS)[number];
type SafeSettingsPatch = Partial<Record<SafeSettingKey, JsonValue>>;

const EXTERNAL_ID_KEYS = ["tmdbId", "imdbId", "anilistId", "malId"] as const;

type MutableExternalIds = {
  tmdbId?: string;
  imdbId?: string;
  anilistId?: string;
  malId?: string;
};

type ParsedListEntries = {
  readonly entries: BackupListEntry[];
  readonly skippedYoutube: number;
};

type ParsedHistoryEntries = {
  readonly entries: BackupHistoryEntry[];
  readonly skippedYoutube: number;
};

type BackupListEntry = {
  readonly titleId: string;
  readonly mediaKind: "movie" | "series" | "anime";
  readonly contentType?: "movie" | "series";
  readonly title: string;
  readonly season?: number;
  readonly episode?: number;
  readonly absoluteEpisode?: number;
  readonly externalIds?: ProviderExternalIds;
};

type BackupHistoryEntry = {
  readonly titleId: string;
  readonly mediaKind: "movie" | "series" | "anime";
  readonly title: string;
  readonly season?: number;
  readonly episode?: number;
  readonly absoluteEpisode?: number;
  readonly positionSeconds: number;
  readonly durationSeconds?: number;
  readonly watchedSeconds?: number;
  readonly completed: boolean;
  readonly completedAt?: string | null;
  readonly lastWatchedAt?: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly externalIds?: ProviderExternalIds;
  readonly posterUrl?: string;
};

type ParsedBackup = {
  readonly watchlist: readonly BackupListEntry[];
  readonly favorites: readonly BackupListEntry[];
  readonly history: readonly BackupHistoryEntry[];
  readonly upNext: readonly BackupListEntry[];
  readonly savedFilters: readonly SavedFilter[];
  readonly settings: SafeSettingsPatch;
  readonly ignoredFields: readonly string[];
  readonly skippedYoutube: number;
};

export type PhoneBackupDeps = {
  readonly listService: {
    readonly getWatchlist: () => readonly ListItem[];
    readonly getFavorites: () => readonly ListItem[];
    readonly addToWatchlist: (item: BackupListEntry) => void;
    readonly addToFavorites: (item: BackupListEntry) => void;
  };
  readonly historyRepository: Pick<
    HistoryRepository,
    "listAllProgress" | "getProgress" | "upsertProgress"
  >;
  readonly queueService: Pick<Container["queueService"], "getUnplayed" | "enqueueMediaItem">;
  readonly savedFilters: Pick<ReturnType<typeof createSavedFiltersStore>, "list" | "add" | "flush">;
  readonly settings: {
    readonly read: () => PhoneSettings;
    readonly change: (body: JsonObject) => Promise<PhoneSettings | null>;
  };
  readonly now?: () => string;
};

function sanitizeExternalIds(
  value: LooseJsonValue | ProviderExternalIds,
): ProviderExternalIds | undefined {
  if (!isJsonObject(value)) return undefined;
  const clean: MutableExternalIds = {};
  let count = 0;
  for (const key of EXTERNAL_ID_KEYS) {
    const entry = value[key];
    if (isJsonString(entry) && entry.length > 0 && entry.length <= 64) {
      clean[key] = entry;
      count += 1;
    }
  }
  return count > 0 ? clean : undefined;
}

function asMediaKind(value: LooseJsonValue): "movie" | "series" | "anime" {
  if (value === "movie" || value === "anime") return value;
  return "series";
}

function listEntryFromItem(item: ListItem): BackupListEntry | null {
  if (item.mediaKind === "video" || item.externalIds?.youtubeId) return null;
  const entry: BackupListEntryDraft = {
    titleId: item.titleId,
    mediaKind: asMediaKind(item.mediaKind),
    title: item.title,
  };
  if (item.contentType === "movie" || item.contentType === "series") {
    entry.contentType = item.contentType;
  }
  if (isJsonNumber(item.season)) entry.season = item.season;
  if (isJsonNumber(item.episode)) entry.episode = item.episode;
  if (item.externalIds) {
    const externalIds = sanitizeExternalIds(item.externalIds);
    if (externalIds) entry.externalIds = externalIds;
  }
  return entry;
}

function isYoutubeBackupItem(item: JsonObject): boolean {
  if (item.mediaKind === "video") return true;
  if (isJsonString(item.titleId) && item.titleId.startsWith("youtube:")) return true;
  return isJsonObject(item.externalIds) && isJsonString(item.externalIds.youtubeId);
}

function parseListEntries(raw: LooseJsonValue): ParsedListEntries {
  if (!Array.isArray(raw)) return { entries: [], skippedYoutube: 0 };
  const out: BackupListEntry[] = [];
  let skippedYoutube = 0;
  for (const item of raw.slice(0, MAX_BACKUP_ITEMS)) {
    if (!isJsonObject(item)) continue;
    if (isYoutubeBackupItem(item)) {
      skippedYoutube += 1;
      continue;
    }
    if (!isJsonString(item.titleId) || !isJsonString(item.title)) continue;
    const titleId = item.titleId.trim();
    const title = item.title.trim();
    if (!titleId || !title) continue;
    const externalIds = sanitizeExternalIds(item.externalIds);
    const entry: BackupListEntryDraft = {
      titleId,
      title,
      mediaKind: asMediaKind(item.mediaKind),
    };
    if (item.contentType === "movie" || item.contentType === "series") {
      entry.contentType = item.contentType;
    }
    if (isJsonNumber(item.season) && item.season >= 0) entry.season = Math.trunc(item.season);
    if (isJsonNumber(item.episode) && item.episode >= 0) entry.episode = Math.trunc(item.episode);
    if (isJsonNumber(item.absoluteEpisode) && item.absoluteEpisode >= 0) {
      entry.absoluteEpisode = Math.trunc(item.absoluteEpisode);
    }
    if (externalIds) entry.externalIds = externalIds;
    out.push(entry);
  }
  return { entries: out, skippedYoutube };
}

function parseHistoryEntries(raw: LooseJsonValue): ParsedHistoryEntries {
  if (!Array.isArray(raw)) return { entries: [], skippedYoutube: 0 };
  const out: BackupHistoryEntry[] = [];
  let skippedYoutube = 0;
  for (const item of raw.slice(0, MAX_BACKUP_ITEMS)) {
    if (!isJsonObject(item)) continue;
    if (isYoutubeBackupItem(item)) {
      skippedYoutube += 1;
      continue;
    }
    if (!isJsonString(item.titleId) || !isJsonString(item.title)) continue;
    const titleId = item.titleId.trim();
    const title = item.title.trim();
    if (!titleId || !title) continue;
    const nowIso = new Date().toISOString();
    const externalIds = sanitizeExternalIds(item.externalIds);
    const entry: BackupHistoryEntryDraft = {
      titleId,
      title,
      mediaKind: asMediaKind(item.mediaKind),
      positionSeconds:
        isJsonNumber(item.positionSeconds) && item.positionSeconds >= 0 ? item.positionSeconds : 0,
      completed: item.completed === true,
      createdAt: isJsonString(item.createdAt) ? item.createdAt : nowIso,
      updatedAt: isJsonString(item.updatedAt) ? item.updatedAt : nowIso,
    };
    if (isJsonNumber(item.season) && item.season >= 0) entry.season = Math.trunc(item.season);
    if (isJsonNumber(item.episode) && item.episode >= 0) entry.episode = Math.trunc(item.episode);
    if (isJsonNumber(item.absoluteEpisode) && item.absoluteEpisode >= 0) {
      entry.absoluteEpisode = Math.trunc(item.absoluteEpisode);
    }
    if (isJsonNumber(item.durationSeconds) && item.durationSeconds > 0) {
      entry.durationSeconds = item.durationSeconds;
    }
    if (isJsonNumber(item.watchedSeconds) && item.watchedSeconds >= 0) {
      entry.watchedSeconds = item.watchedSeconds;
    }
    if (isJsonString(item.completedAt)) entry.completedAt = item.completedAt;
    if (isJsonString(item.lastWatchedAt)) entry.lastWatchedAt = item.lastWatchedAt;
    if (externalIds) entry.externalIds = externalIds;
    if (isJsonString(item.posterUrl) && item.posterUrl.startsWith("https://")) {
      entry.posterUrl = item.posterUrl;
    }
    out.push(entry);
  }
  return { entries: out, skippedYoutube };
}

function parseSavedFilterEntries(raw: LooseJsonValue): SavedFilter[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedFilter[] = [];
  for (const item of raw.slice(0, 100)) {
    if (!isJsonObject(item)) continue;
    if (
      !isJsonString(item.id) ||
      !isJsonString(item.name) ||
      !isJsonString(item.query) ||
      (item.lane !== "screen" && item.lane !== "anime")
    )
      continue;
    out.push({
      id: item.id,
      name: item.name.trim(),
      query: item.query.trim(),
      lane: item.lane,
      createdAt: isJsonString(item.createdAt) ? item.createdAt : new Date().toISOString(),
    });
  }
  return out;
}

function scanIgnoredKeys(raw: JsonObject, ignored: Set<string>): void {
  for (const key of Object.keys(raw)) {
    if (
      FORBIDDEN_SETTING_KEYS.has(key) ||
      /token|secret|apikey|api_key|password|installid|install_id|analytics/i.test(key)
    ) {
      ignored.add(key);
    }
  }
}

export function parseBackup(payload: LooseJsonValue): ParsedBackup | { readonly error: string } {
  if (!isJsonObject(payload)) return { error: "That file is not a Kunai library backup." };
  if (payload.version !== undefined && payload.version !== BACKUP_VERSION) {
    return { error: "This backup format version is not supported." };
  }
  const ignored = new Set<string>();
  scanIgnoredKeys(payload, ignored);
  const settings: SafeSettingsPatch = {};
  if (isJsonObject(payload.settings)) {
    scanIgnoredKeys(payload.settings, ignored);
    for (const key of Object.keys(payload.settings)) {
      const safeKey = SAFE_SETTINGS_KEYS.find((candidate) => candidate === key);
      if (safeKey) {
        settings[safeKey] = payload.settings[key];
      } else if (key !== "analytics" && !ignored.has(key)) {
        ignored.add(key);
      }
    }
  }
  const watchlist = parseListEntries(payload.watchlist);
  const favorites = parseListEntries(payload.favorites);
  const history = parseHistoryEntries(payload.history);
  const upNext = parseListEntries(payload.upNext);
  const savedFilters = parseSavedFilterEntries(payload.savedFilters);
  return {
    watchlist: watchlist.entries,
    favorites: favorites.entries,
    history: history.entries,
    upNext: upNext.entries,
    savedFilters,
    settings,
    ignoredFields: [...ignored],
    skippedYoutube:
      watchlist.skippedYoutube +
      favorites.skippedYoutube +
      history.skippedYoutube +
      upNext.skippedYoutube,
  };
}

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
    if (parsed.skippedYoutube > 0) summary.skippedYoutube = parsed.skippedYoutube;
    return summary;
  }

  function preview(payload: LooseJsonValue): PhoneBackupSummary | { readonly error: string } {
    const parsed = parseBackup(payload);
    if ("error" in parsed) return parsed;
    return diff(parsed);
  }

  async function importLibrary(
    payload: LooseJsonValue,
  ): Promise<PhoneBackupResult | { readonly error: string }> {
    const parsed = parseBackup(payload);
    if ("error" in parsed) return parsed;
    const added: BackupSummaryDraft = {
      watchlist: 0,
      favorites: 0,
      history: 0,
      upNext: 0,
      savedFilters: 0,
      settings: 0,
    };

    const existingWatchlist = new Set(deps.listService.getWatchlist().map(listKey));
    for (const entry of parsed.watchlist) {
      if (existingWatchlist.has(listKey(entry))) continue;
      deps.listService.addToWatchlist(entry);
      existingWatchlist.add(listKey(entry));
      added.watchlist += 1;
    }

    const existingFavorites = new Set(deps.listService.getFavorites().map(listKey));
    for (const entry of parsed.favorites) {
      if (existingFavorites.has(listKey(entry))) continue;
      deps.listService.addToFavorites(entry);
      existingFavorites.add(listKey(entry));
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
        added.history += 1;
        continue;
      }
      if (!shouldUpdateHistory(existing, entry)) continue;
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

    const existingQueue = new Set(deps.queueService.getUnplayed().map(queueKey));
    for (const entry of parsed.upNext) {
      if (existingQueue.has(queueKey(entry))) continue;
      deps.queueService.enqueueMediaItem(entry, { placement: "end", source: "phone-import" });
      existingQueue.add(queueKey(entry));
      added.upNext += 1;
    }

    const existingFilters = new Set(deps.savedFilters.list().map((f) => f.id));
    for (const entry of parsed.savedFilters) {
      if (existingFilters.has(entry.id)) continue;
      deps.savedFilters.add({
        id: entry.id,
        name: entry.name,
        query: entry.query,
        lane: entry.lane,
        createdAt: entry.createdAt,
      });
      existingFilters.add(entry.id);
      added.savedFilters += 1;
    }
    if (added.savedFilters > 0) await deps.savedFilters.flush();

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
    if (settingPatchCount > 0) {
      const updated = await deps.settings.change(settingPatch);
      if (updated) added.settings = settingPatchCount;
    }

    if (parsed.ignoredFields.length > 0) added.ignoredFields = parsed.ignoredFields;
    if (parsed.skippedYoutube > 0) added.skippedYoutube = parsed.skippedYoutube;
    return { added };
  }

  return { exportLibrary, preview, importLibrary };
}

export { readSettings, changeSettings };
