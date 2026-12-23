/**
 * AniZone response parsers.
 *
 * AniZone serves Laravel + Alpine pages with JSON embedded inside
 * `JSON.parse('...')` literals — no JS execution or client-side decryption
 * required. These functions stay pure so fixture tests pin every shape.
 */

import { isJsonNumber, isJsonObject, isJsonString, type JsonObject } from "../shared/json-value";

interface AnizoneTitleList {
  readonly english?: string;
  readonly altNames: readonly string[];
}

export interface AnizoneSearchResult {
  readonly slug: string;
  readonly title: string;
  readonly englishTitle?: string;
  readonly altNames: readonly string[];
  readonly type?: string;
  readonly year?: number;
  readonly episodeCount?: number;
  readonly coverUrl?: string;
}

export interface AnizoneSeriesEpisode {
  readonly number: number;
  readonly slug: string;
  readonly title?: string;
}

export interface AnizoneSubtitleTrack {
  readonly url: string;
  readonly language?: string;
  readonly title?: string;
  readonly format?: string;
  readonly isDefault?: boolean;
}

export interface AnizoneEpisodePayload {
  readonly manifestUrl: string;
  readonly subtitles: readonly AnizoneSubtitleTrack[];
  readonly snapshotUrl?: string;
  readonly storyboardUrl?: string;
  readonly chapterUrl?: string;
}

const SAFE_SLUG = /^[a-z0-9]{4,24}$/i;

/**
 * Unescape a JavaScript single-quoted string literal (`JSON.parse('...')`).
 * Handles `\uXXXX` and common backslash escapes without evaluating code.
 */
export function decodeJsSingleQuotedString(raw: string): string {
  return raw.replace(/\\u([0-9a-fA-F]{4})|\\(.)/g, (_all, hex: string | undefined, ch?: string) => {
    if (hex) return String.fromCharCode(Number.parseInt(hex, 16));
    if (ch === "n") return "\n";
    if (ch === "r") return "\r";
    if (ch === "t") return "\t";
    return ch ?? "";
  });
}

function extractEmbeddedJsonBlocks(html: string): unknown[] {
  const results: unknown[] = [];
  const pattern = /JSON\.parse\('((?:\\.|[^'\\])*)'\)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html)) !== null) {
    const raw = match[1];
    if (!raw) continue;
    try {
      results.push(JSON.parse(decodeJsSingleQuotedString(raw)));
    } catch {
      continue;
    }
  }
  return results;
}

function safeHttpsUrl<T>(value: T): string | undefined {
  if (!isJsonString(value)) return undefined;
  const trimmed = value.trim();
  if (!trimmed.startsWith("https://")) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
}

function normalizeAnizoneApostrophes(value: string): string {
  // AniZone stores apostrophes as ASCII backticks (e.g. "Journey`s End").
  return value.replace(/([A-Za-z])`([A-Za-z])/g, "$1'$2");
}

function extractTitleList<T>(raw: T): AnizoneTitleList {
  if (!isJsonObject(raw)) return { altNames: [] };
  const altNames: string[] = [];
  const seen = new Set<string>();
  let english: string | undefined;
  for (const [key, value] of Object.entries(raw)) {
    if (!isJsonString(value)) continue;
    const trimmed = normalizeAnizoneApostrophes(value.trim());
    if (!trimmed) continue;
    if (key === "1" && !english) english = trimmed;
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      altNames.push(trimmed);
    }
  }
  return { english, altNames };
}

function trimmedText<T>(value: T): string | undefined {
  return isJsonString(value) ? value.trim() : undefined;
}

function positiveInt<T>(value: T): number | undefined {
  return isJsonNumber(value) && Number.isInteger(value) && value > 0 ? value : undefined;
}

/**
 * Parse `GET /anime?search=...` HTML into catalog rows from `items: JSON.parse('...')`.
 */
export function parseAnizoneSearchResults(html: string): AnizoneSearchResult[] {
  const match = /items:\s*JSON\.parse\('((?:\\.|[^'\\])*)'\)/.exec(html);
  if (!match?.[1]) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeJsSingleQuotedString(match[1]));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const rows: AnizoneSearchResult[] = [];
  const seen = new Set<string>();
  for (const entry of parsed) {
    if (!isJsonObject(entry)) continue;
    const slug = isJsonString(entry.slug) ? entry.slug.trim() : "";
    const title = isJsonString(entry.main_title)
      ? normalizeAnizoneApostrophes(entry.main_title.trim())
      : "";
    if (!slug || !SAFE_SLUG.test(slug) || !title || seen.has(slug)) continue;
    seen.add(slug);
    const { english, altNames } = extractTitleList(entry.title_list);
    const year = positiveInt(entry.start_year);
    const episodeCount = positiveInt(entry.episode_count);
    const coverUrl = safeHttpsUrl(entry.cover);
    const type = isJsonString(entry.type) ? entry.type.trim() : undefined;
    rows.push({
      slug,
      title,
      englishTitle: english === title ? undefined : english,
      altNames,
      type: type || undefined,
      year,
      episodeCount,
      coverUrl,
    });
  }
  return rows;
}

/**
 * Parse the series page `GET /anime/<slug>` for its embedded episode list.
 * Note: AniZone paginates long series (first 24 rows embedded); callers can
 * extend the range up to the catalog `episode_count`.
 */
export function parseAnizoneSeriesEpisodes(html: string): AnizoneSeriesEpisode[] {
  for (const block of extractEmbeddedJsonBlocks(html)) {
    if (!Array.isArray(block) || block.length === 0) continue;
    const first = block[0];
    if (!isJsonObject(first) || !isJsonString(first.slug) || !("title_list" in first)) continue;
    const episodes: AnizoneSeriesEpisode[] = [];
    for (const row of block) {
      if (!isJsonObject(row)) continue;
      const slug = isJsonString(row.slug) ? row.slug.trim() : "";
      if (!/^[1-9]\d*$/.test(slug)) continue;
      const number = Number.parseInt(slug, 10);
      if (!Number.isSafeInteger(number) || number <= 0) continue;
      const { english, altNames } = extractTitleList(row.title_list);
      const title = english ?? altNames[0];
      episodes.push({ number, slug, title });
    }
    if (episodes.length > 0) return episodes;
  }
  return [];
}

function isMediaPayloadObject<T>(value: T): value is T & JsonObject {
  return isJsonObject(value) && isJsonString(value.src) && value.src.includes(".m3u8");
}

/**
 * Parse an episode page `GET /anime/<slug>/<ep>` for the player JSON payload.
 */
export function parseAnizoneEpisodePayload(html: string): AnizoneEpisodePayload | null {
  for (const block of extractEmbeddedJsonBlocks(html)) {
    if (!isMediaPayloadObject(block)) continue;
    const manifestUrl = safeHttpsUrl(block.src);
    if (!manifestUrl) continue;
    const subtitles: AnizoneSubtitleTrack[] = [];
    if (Array.isArray(block.subtitles)) {
      for (const track of block.subtitles) {
        if (!isJsonObject(track)) continue;
        const url = safeHttpsUrl(track.file);
        if (!url) continue;
        subtitles.push({
          url,
          language: trimmedText(track.language),
          title: trimmedText(track.title),
          format: trimmedText(track.format),
          isDefault: track.default === true ? true : undefined,
        });
      }
    }
    return {
      manifestUrl,
      subtitles,
      snapshotUrl: safeHttpsUrl(block.snapshot),
      storyboardUrl: safeHttpsUrl(block.storyboard),
      chapterUrl: safeHttpsUrl(block.chapter),
    };
  }
  return null;
}
