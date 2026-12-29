import type { SavedFilter } from "@/domain/search/categories";
import type { ListItem } from "@kunai/storage";
import {
  isJsonNumber,
  isJsonObject,
  isJsonString,
  type JsonObject,
  type JsonValue,
  type LooseJsonValue,
  type ProviderExternalIds,
} from "@kunai/types";

import { sanitizeSavedFilterName, validateSavedFilterQuery } from "./phone-filters";
import { isValidPhoneSettingValue } from "./phone-settings";
import type { PhoneSettings } from "./phone-types";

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
  "stremioAddons",
]);

export const SAFE_SETTINGS_KEYS = [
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
  "subtitleAddon",
  "autoNext",
  "skipIntro",
  "skipRecap",
  "skipCredits",
  "skipFillerEpisodes",
  "skipRecapEpisodes",
] as const satisfies readonly (keyof PhoneSettings)[];

export type SafeSettingKey = (typeof SAFE_SETTINGS_KEYS)[number];
export type SafeSettingsPatch = Partial<Record<SafeSettingKey, JsonValue>>;

const EXTERNAL_ID_KEYS = ["tmdbId", "imdbId", "anilistId", "malId"] as const;

type MutableExternalIds = {
  tmdbId?: string;
  imdbId?: string;
  anilistId?: string;
  malId?: string;
};

export type BackupListEntry = {
  readonly titleId: string;
  readonly mediaKind: "movie" | "series" | "anime";
  readonly contentType?: "movie" | "series";
  readonly title: string;
  readonly season?: number;
  readonly episode?: number;
  readonly absoluteEpisode?: number;
  readonly externalIds?: ProviderExternalIds;
};

export type BackupHistoryEntry = {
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

export type ParsedBackup = {
  readonly watchlist: readonly BackupListEntry[];
  readonly favorites: readonly BackupListEntry[];
  readonly history: readonly BackupHistoryEntry[];
  readonly upNext: readonly BackupListEntry[];
  readonly savedFilters: readonly SavedFilter[];
  readonly settings: SafeSettingsPatch;
  readonly ignoredFields: readonly string[];
  readonly skippedSettings: readonly string[];
  readonly skippedFilters: number;
  readonly skippedYoutube: number;
};

type BackupListEntryDraft = { -readonly [K in keyof BackupListEntry]: BackupListEntry[K] };
type BackupHistoryEntryDraft = {
  -readonly [K in keyof BackupHistoryEntry]: BackupHistoryEntry[K];
};

export function sanitizeExternalIds(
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

export function asMediaKind(value: LooseJsonValue): "movie" | "series" | "anime" {
  if (value === "movie" || value === "anime") return value;
  return "series";
}

export function listEntryFromItem(item: ListItem): BackupListEntry | null {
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

type ParsedListEntries = {
  readonly entries: BackupListEntry[];
  readonly skippedYoutube: number;
};

type ParsedHistoryEntries = {
  readonly entries: BackupHistoryEntry[];
  readonly skippedYoutube: number;
};

type ParsedSavedFilterEntries = {
  readonly entries: SavedFilter[];
  readonly skipped: number;
};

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

function parseSavedFilterEntries(raw: LooseJsonValue, year: number): ParsedSavedFilterEntries {
  if (!Array.isArray(raw)) return { entries: [], skipped: 0 };
  const out: SavedFilter[] = [];
  let skipped = 0;
  for (const item of raw.slice(0, 100)) {
    if (!isJsonObject(item)) {
      skipped += 1;
      continue;
    }
    const id = isJsonString(item.id) ? item.id.trim() : "";
    const lane = item.lane === "screen" || item.lane === "anime" ? item.lane : null;
    const name = sanitizeSavedFilterName(item.name);
    const query = lane ? validateSavedFilterQuery(item.query, lane, year) : null;
    if (!id || id.length > 80 || !lane || !name || !query) {
      skipped += 1;
      continue;
    }
    out.push({
      id,
      name,
      query,
      lane,
      createdAt: isJsonString(item.createdAt) ? item.createdAt : new Date().toISOString(),
    });
  }
  return { entries: out, skipped };
}

const BACKUP_ARRAY_SECTIONS = [
  "watchlist",
  "favorites",
  "history",
  "upNext",
  "savedFilters",
] as const;
const BACKUP_SECTION_KEYS = [...BACKUP_ARRAY_SECTIONS, "settings", "exportedAt"] as const;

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

export function parseBackup(
  payload: LooseJsonValue,
  year: number = new Date().getUTCFullYear(),
): ParsedBackup | { readonly error: string } {
  if (!isJsonObject(payload)) return { error: "That file is not a Kunai library backup." };
  if (!isJsonNumber(payload.version)) {
    return { error: "That file is not a Kunai library backup." };
  }
  if (payload.version !== BACKUP_VERSION) {
    return { error: "This backup format version is not supported." };
  }
  const hasSection = BACKUP_SECTION_KEYS.some((key) => payload[key] !== undefined);
  if (!hasSection) {
    return { error: "That file is not a Kunai library backup." };
  }
  for (const key of BACKUP_ARRAY_SECTIONS) {
    if (payload[key] !== undefined && !Array.isArray(payload[key])) {
      return { error: "That file is not a Kunai library backup." };
    }
  }
  if (payload.settings !== undefined && !isJsonObject(payload.settings)) {
    return { error: "That file is not a Kunai library backup." };
  }
  const ignored = new Set<string>();
  const skippedSettings: string[] = [];
  scanIgnoredKeys(payload, ignored);
  const settings: SafeSettingsPatch = {};
  if (isJsonObject(payload.settings)) {
    scanIgnoredKeys(payload.settings, ignored);
    for (const key of Object.keys(payload.settings)) {
      const safeKey = SAFE_SETTINGS_KEYS.find((candidate) => candidate === key);
      if (safeKey) {
        const value = payload.settings[key];
        if (value !== undefined && isValidPhoneSettingValue(safeKey, value)) {
          settings[safeKey] = value;
        } else if (value !== undefined) {
          skippedSettings.push(safeKey);
        }
      } else if (key !== "analytics" && !ignored.has(key)) {
        ignored.add(key);
      }
    }
  }
  const watchlist = parseListEntries(payload.watchlist);
  const favorites = parseListEntries(payload.favorites);
  const history = parseHistoryEntries(payload.history);
  const upNext = parseListEntries(payload.upNext);
  const savedFilters = parseSavedFilterEntries(payload.savedFilters, year);
  return {
    watchlist: watchlist.entries,
    favorites: favorites.entries,
    history: history.entries,
    upNext: upNext.entries,
    savedFilters: savedFilters.entries,
    settings,
    ignoredFields: [...ignored],
    skippedSettings,
    skippedFilters: savedFilters.skipped,
    skippedYoutube:
      watchlist.skippedYoutube +
      favorites.skippedYoutube +
      history.skippedYoutube +
      upNext.skippedYoutube,
  };
}
