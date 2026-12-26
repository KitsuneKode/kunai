// What the episode marks keep on disk: MyAnimeList's own lists, which entry a
// title is, and the marks matched to one list of episodes. All of them are in
// the shared cache table, written small: One Piece has over a thousand rows.

import type { EpisodeMark, EpisodeMarks, MarkedEpisodeRow } from "@/domain/media/episode-marks";
import type { ArmShowEntry } from "@/services/catalog/arm-client";
import {
  createDurableJsonCache,
  type DurableJsonCache,
} from "@/services/catalog/durable-json-cache";
import type { RecommendationCacheRepository } from "@kunai/storage";
import {
  isJsonNumber,
  isJsonObject,
  isJsonString,
  type JsonObject,
  type JsonValue,
} from "@kunai/types";

const DAY_MS = 24 * 60 * 60 * 1000;
/** An old list still marks the episodes it has, so it is kept well past its refresh. */
const LIST_RETENTION_MS = 180 * DAY_MS;

export type EpisodeMarksCache = {
  readonly lists: DurableJsonCache<readonly MarkedEpisodeRow[]>;
  readonly malIds: DurableJsonCache<string>;
  readonly shows: DurableJsonCache<readonly ArmShowEntry[]>;
  readonly marks: DurableJsonCache<EpisodeMarks>;
};

const LETTER = { filler: "f", recap: "r" } as const;

function letterOf(mark: EpisodeMark | undefined): string {
  return mark ? LETTER[mark] : "";
}

function text(value: JsonValue | undefined): string | undefined {
  return isJsonString(value) && value.length > 0 ? value : undefined;
}

function parseAll<T>(
  value: JsonValue | undefined,
  read: (row: JsonValue) => T | null,
): readonly T[] | null {
  if (!Array.isArray(value)) return null;
  const rows = value.map(read);
  return rows.every((row) => row !== null) ? rows : null;
}

/** `[number, letters, date]` */
function parseListRow(row: JsonValue): MarkedEpisodeRow | null {
  if (!Array.isArray(row) || !isJsonNumber(row[0]) || !isJsonString(row[1])) return null;
  const airDate = text(row[2]);
  return {
    number: row[0],
    filler: row[1].includes(LETTER.filler),
    recap: row[1].includes(LETTER.recap),
    ...(airDate ? { airDate } : null),
  };
}

/** `[season, episode, letter, date]` */
function parseMarkedRow(row: JsonValue): EpisodeMarks["episodes"][number] | null {
  if (!Array.isArray(row) || !isJsonNumber(row[0]) || !isJsonNumber(row[1])) return null;
  const mark = row[2] === LETTER.filler ? "filler" : row[2] === LETTER.recap ? "recap" : undefined;
  const airDate = text(row[3]);
  return {
    season: row[0],
    episode: row[1],
    ...(mark ? { mark } : null),
    ...(airDate ? { airDate } : null),
  };
}

function parseShowEntry(row: JsonValue): ArmShowEntry | null {
  if (!isJsonObject(row) || !isJsonString(row.malId)) return null;
  return { malId: row.malId, season: isJsonNumber(row.season) ? row.season : null };
}

function parseMarks(record: JsonObject): EpisodeMarks | null {
  const episodes = parseAll(record.episodes, parseMarkedRow);
  return episodes && { episodes, whole: record.whole === true };
}

export function createEpisodeMarksCache(
  repository: Pick<RecommendationCacheRepository, "get" | "set">,
): EpisodeMarksCache {
  return {
    lists: createDurableJsonCache(repository, {
      prefix: "episode-marks:list:",
      retentionMs: LIST_RETENTION_MS,
      parse: (record) => parseAll(record.rows, parseListRow),
      encode: (rows) => ({
        rows: rows.map((row) => [
          row.number,
          `${row.filler ? LETTER.filler : ""}${row.recap ? LETTER.recap : ""}`,
          row.airDate ?? "",
        ]),
      }),
    }),
    malIds: createDurableJsonCache(repository, {
      prefix: "episode-marks:mal-id:",
      retentionMs: LIST_RETENTION_MS,
      parse: (record) => (isJsonString(record.malId) ? record.malId : null),
      encode: (malId) => ({ malId }),
    }),
    shows: createDurableJsonCache(repository, {
      prefix: "episode-marks:show:",
      retentionMs: LIST_RETENTION_MS,
      parse: (record) => parseAll(record.entries, parseShowEntry),
      encode: (entries) => ({ entries }),
    }),
    marks: createDurableJsonCache(repository, {
      prefix: "episode-marks:marks:",
      retentionMs: LIST_RETENTION_MS,
      parse: parseMarks,
      encode: ({ episodes, whole }) => ({
        whole,
        episodes: episodes.map((row) => [
          row.season,
          row.episode,
          letterOf(row.mark),
          row.airDate ?? "",
        ]),
      }),
    }),
  };
}
