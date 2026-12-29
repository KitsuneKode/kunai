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
  type LooseJsonValue,
  type MediaKind,
  type ProviderExternalIds,
} from "@kunai/types";

import { changeSettings, readSettings } from "./phone-settings";
import type { PhoneBackupResult, PhoneBackupSummary, PhoneSettings } from "./phone-types";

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

const SAFE_SETTINGS_KEYS = new Set<keyof PhoneSettings>([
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
]);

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
  readonly settings: Partial<PhoneSettings>;
  readonly ignoredFields: readonly string[];
  readonly skippedYoutube: number;
};

export type PhoneBackupDeps = {
  readonly listService: {
    readonly getWatchlist: () => readonly ListItem[];
    readonly getFavorites: () => readonly ListItem[];
    readonly addToWatchlist: (item: BackupListEntry) => unknown;
    readonly addToFavorites: (item: BackupListEntry) => unknown;
  };
  readonly historyRepository: Pick<
    HistoryRepository,
    "listAllProgress" | "getProgress" | "upsertProgress"
  >;
  readonly queueService: Pick<Container["queueService"], "getUnplayed" | "enqueueMediaItem">;
  readonly savedFilters: ReturnType<typeof createSavedFiltersStore>;
  readonly settings: {
    readonly read: () => PhoneSettings;
    readonly change: (body: JsonObject) => Promise<PhoneSettings | null>;
  };
  readonly now?: () => string;
};

function sanitizeExternalIds(value: unknown): ProviderExternalIds | undefined {
  if (!isJsonObject(value)) return undefined;
  const clean: Record<string, string> = {};
  for (const key of ["tmdbId", "imdbId", "anilistId", "malId", "kitsuId", "tvdbId"] as const) {
    const entry = value[key];
    if (isJsonString(entry) && entry.length > 0 && entry.length <= 64) clean[key] = entry;
  }
  return Object.keys(clean).length > 0 ? (clean as ProviderExternalIds) : undefined;
}

function asMediaKind(value: unknown): "movie" | "series" | "anime" {
  if (value === "movie" || value === "anime") return value;
  return "series";
}

function listEntryFromItem(item: ListItem): BackupListEntry | null {
  if (item.mediaKind === "video" || item.externalIds?.youtubeId) return null;
  const mediaKind = asMediaKind(item.mediaKind);
  return {
    titleId: item.titleId,
    mediaKind,
    ...(item.contentType === "movie" || item.contentType === "series"
      ? { contentType: item.contentType }
      : {}),
    title: item.title,
    ...(typeof item.season === "number" ? { season: item.season } : {}),
    ...(typeof item.episode === "number" ? { episode: item.episode } : {}),
    ...(item.externalIds ? { externalIds: sanitizeExternalIds(item.externalIds) } : {}),
  };
}

function isYoutubeBackupItem(item: JsonObject): boolean {
  if (item.mediaKind === "video") return true;
  if (isJsonString(item.titleId) && item.titleId.startsWith("youtube:")) return true;
  return isJsonObject(item.externalIds) && isJsonString(item.externalIds.youtubeId);
}

function parseListEntries(raw: unknown): {
  readonly entries: BackupListEntry[];
  readonly skippedYoutube: number;
} {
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
    out.push({
      titleId,
      title,
      mediaKind: asMediaKind(item.mediaKind),
      ...(item.contentType === "movie" || item.contentType === "series"
        ? { contentType: item.contentType }
        : {}),
      ...(isJsonNumber(item.season) && item.season >= 0 ? { season: Math.trunc(item.season) } : {}),
      ...(isJsonNumber(item.episode) && item.episode >= 0
        ? { episode: Math.trunc(item.episode) }
        : {}),
      ...(isJsonNumber(item.absoluteEpisode) && item.absoluteEpisode >= 0
        ? { absoluteEpisode: Math.trunc(item.absoluteEpisode) }
        : {}),
      ...(externalIds ? { externalIds } : {}),
    });
  }
  return { entries: out, skippedYoutube };
}

function parseHistoryEntries(raw: unknown): {
  readonly entries: BackupHistoryEntry[];
  readonly skippedYoutube: number;
} {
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
    out.push({
      titleId,
      title,
      mediaKind: asMediaKind(item.mediaKind),
      ...(isJsonNumber(item.season) && item.season >= 0 ? { season: Math.trunc(item.season) } : {}),
      ...(isJsonNumber(item.episode) && item.episode >= 0
        ? { episode: Math.trunc(item.episode) }
        : {}),
      ...(isJsonNumber(item.absoluteEpisode) && item.absoluteEpisode >= 0
        ? { absoluteEpisode: Math.trunc(item.absoluteEpisode) }
        : {}),
      positionSeconds:
        isJsonNumber(item.positionSeconds) && item.positionSeconds >= 0 ? item.positionSeconds : 0,
      ...(isJsonNumber(item.durationSeconds) && item.durationSeconds > 0
        ? { durationSeconds: item.durationSeconds }
        : {}),
      ...(isJsonNumber(item.watchedSeconds) && item.watchedSeconds >= 0
        ? { watchedSeconds: item.watchedSeconds }
        : {}),
      completed: item.completed === true,
      ...(isJsonString(item.completedAt) ? { completedAt: item.completedAt } : {}),
      ...(isJsonString(item.lastWatchedAt) ? { lastWatchedAt: item.lastWatchedAt } : {}),
      createdAt: isJsonString(item.createdAt) ? item.createdAt : nowIso,
      updatedAt: isJsonString(item.updatedAt) ? item.updatedAt : nowIso,
      ...(externalIds ? { externalIds } : {}),
      ...(isJsonString(item.posterUrl) && item.posterUrl.startsWith("https://")
        ? { posterUrl: item.posterUrl }
        : {}),
    });
  }
  return { entries: out, skippedYoutube };
}

function parseSavedFilterEntries(raw: unknown): SavedFilter[] {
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

export function parseBackup(payload: unknown): ParsedBackup | { readonly error: string } {
  if (!isJsonObject(payload)) return { error: "That file is not a Kunai library backup." };
  if (payload.version !== undefined && payload.version !== BACKUP_VERSION) {
    return { error: "This backup format version is not supported." };
  }
  const ignored = new Set<string>();
  scanIgnoredKeys(payload, ignored);
  const settings: Record<string, unknown> = {};
  if (isJsonObject(payload.settings)) {
    scanIgnoredKeys(payload.settings, ignored);
    for (const [key, value] of Object.entries(payload.settings)) {
      if (SAFE_SETTINGS_KEYS.has(key as keyof PhoneSettings)) {
        settings[key] = value;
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
    settings: settings as Partial<PhoneSettings>,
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
  return {
    key: queueKey(entry),
    titleId: entry.titleId,
    mediaKind: entry.mediaKind as MediaKind,
    title: entry.title,
    season: entry.season,
    episode: entry.episode,
    absoluteEpisode: entry.absoluteEpisode,
    positionSeconds: entry.positionSeconds,
    durationSeconds: entry.durationSeconds,
    watchedSeconds: entry.watchedSeconds ?? 0,
    completed: entry.completed,
    ...(entry.completedAt ? { completedAt: entry.completedAt } : {}),
    ...(entry.lastWatchedAt ? { lastWatchedAt: entry.lastWatchedAt } : {}),
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    externalIds: entry.externalIds,
    posterUrl: entry.posterUrl,
  };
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
      .map((row) => ({
        titleId: row.titleId,
        mediaKind: asMediaKind(row.mediaKind),
        title: row.title,
        ...(typeof row.season === "number" ? { season: row.season } : {}),
        ...(typeof row.episode === "number" ? { episode: row.episode } : {}),
        ...(typeof row.absoluteEpisode === "number"
          ? { absoluteEpisode: row.absoluteEpisode }
          : {}),
        positionSeconds: row.positionSeconds,
        ...(typeof row.durationSeconds === "number"
          ? { durationSeconds: row.durationSeconds }
          : {}),
        ...(typeof row.watchedSeconds === "number" ? { watchedSeconds: row.watchedSeconds } : {}),
        completed: row.completed,
        ...(row.completedAt ? { completedAt: row.completedAt } : {}),
        ...(row.lastWatchedAt ? { lastWatchedAt: row.lastWatchedAt } : {}),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        ...(row.externalIds ? { externalIds: sanitizeExternalIds(row.externalIds) } : {}),
        ...(row.posterUrl && row.posterUrl.startsWith("https://")
          ? { posterUrl: row.posterUrl }
          : {}),
      }));
    const upNext: BackupListEntry[] = deps.queueService
      .getUnplayed()
      .filter((entry) => entry.mediaKind !== "video" && !entry.externalIds?.youtubeId)
      .map((entry) => ({
        titleId: entry.titleId,
        mediaKind: asMediaKind(entry.mediaKind),
        ...(entry.contentType === "movie" || entry.contentType === "series"
          ? { contentType: entry.contentType }
          : {}),
        title: entry.title,
        ...(typeof entry.season === "number" ? { season: entry.season } : {}),
        ...(typeof entry.episode === "number" ? { episode: entry.episode } : {}),
        ...(typeof entry.absoluteEpisode === "number"
          ? { absoluteEpisode: entry.absoluteEpisode }
          : {}),
        ...(entry.externalIds ? { externalIds: sanitizeExternalIds(entry.externalIds) } : {}),
      }));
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
    for (const [key, value] of Object.entries(parsed.settings)) {
      if (value !== undefined && currentSettings[key as keyof PhoneSettings] !== value) {
        settings += 1;
      }
    }
    return {
      watchlist,
      favorites,
      history,
      upNext,
      savedFilters,
      settings,
      ...(parsed.ignoredFields.length > 0 ? { ignoredFields: parsed.ignoredFields } : {}),
      ...(parsed.skippedYoutube > 0 ? { skippedYoutube: parsed.skippedYoutube } : {}),
    };
  }

  function preview(payload: unknown): PhoneBackupSummary | { readonly error: string } {
    const parsed = parseBackup(payload);
    if ("error" in parsed) return parsed;
    return diff(parsed);
  }

  async function importLibrary(
    payload: unknown,
  ): Promise<PhoneBackupResult | { readonly error: string }> {
    const parsed = parseBackup(payload);
    if ("error" in parsed) return parsed;
    const added: {
      watchlist: number;
      favorites: number;
      history: number;
      upNext: number;
      savedFilters: number;
      settings: number;
    } = { watchlist: 0, favorites: 0, history: 0, upNext: 0, savedFilters: 0, settings: 0 };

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
        kind: entry.mediaKind as MediaKind,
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
    const settingPatch: Record<string, LooseJsonValue> = {};
    for (const [key, value] of Object.entries(parsed.settings)) {
      if (
        SAFE_SETTINGS_KEYS.has(key as keyof PhoneSettings) &&
        value !== undefined &&
        currentSettings[key as keyof PhoneSettings] !== value
      ) {
        settingPatch[key] = value;
      }
    }
    if (Object.keys(settingPatch).length > 0) {
      const updated = await deps.settings.change(settingPatch as JsonObject);
      if (updated) added.settings = Object.keys(settingPatch).length;
    }

    return {
      added: {
        ...added,
        ...(parsed.ignoredFields.length > 0 ? { ignoredFields: parsed.ignoredFields } : {}),
        ...(parsed.skippedYoutube > 0 ? { skippedYoutube: parsed.skippedYoutube } : {}),
      },
    };
  }

  return { exportLibrary, preview, importLibrary };
}

export { readSettings, changeSettings };
