import type { TitleIdentity } from "@kunai/types";

import { normalizeTitleKey } from "../shared/provider-title-match";
import type { KaaSearchResult } from "./site";
/** A title nobody lists must fail quickly, whatever the number of its other names. */
const MAX_TITLE_SEARCHES = 5;

const GENERIC_SUBTITLE_PART = /^(?:the\s+movie|movie|ova|ona|specials?|season\s+\d+|part\s+\d+)$/i;
const MOVIE_SUFFIX = /(?:\s*[:\-–—]\s*the\s+movie|\s+the\s+movie)$/i;
const TRAILING_YEAR = /\s*\((?:19|20)\d{2}\)\s*$/;

function compactTitleKey(value: string): string {
  return normalizeTitleKey(value).replace(/\s+/g, "");
}

function stripMovieQualifier(value: string): string {
  return value.trim().replace(TRAILING_YEAR, "").replace(MOVIE_SUFFIX, "").trim();
}

function parseKaaYear(value: number | string | undefined): number | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) return value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d{4}$/.test(trimmed)) return Number.parseInt(trimmed, 10);
  }
  return undefined;
}

function rowNames(row: KaaSearchResult): readonly string[] {
  return [row.title, row.englishTitle].filter((name): name is string => Boolean(name));
}

function yearMatches(rowYear: number | undefined, queryYear: number | undefined): boolean {
  return queryYear === undefined || rowYear === undefined || rowYear === queryYear;
}

export function buildKaaSearchQueries(title: TitleIdentity): string[] {
  const normalizeQuery = (name: string) => name.replace(/[\u2018\u2019`]/g, "'").trim();
  const primary = normalizeQuery(title.title);
  const candidates: string[] = [];
  const push = (value: string | undefined) => {
    const trimmed = value?.trim();
    if (trimmed) candidates.push(trimmed);
  };

  push(primary);
  for (const alias of title.aliases ?? []) push(normalizeQuery(alias));

  const colonIdx = primary.indexOf(":");
  if (colonIdx !== -1) {
    const prefix = primary.slice(0, colonIdx).trim();
    const suffix = primary.slice(colonIdx + 1).trim();
    if (prefix.length >= 3) push(prefix);
    if (suffix.length >= 3 && !GENERIC_SUBTITLE_PART.test(suffix)) push(suffix);
  }

  for (const base of [primary, ...(title.aliases ?? []).map(normalizeQuery)]) {
    if (!/[A-Za-z0-9]-[A-Za-z0-9]/.test(base)) continue;
    const collapsed = base.replace(
      /([A-Za-z0-9])-([A-Za-z0-9])/g,
      (_match, left: string, right: string) => `${left}${right.toLowerCase()}`,
    );
    if (collapsed.length >= 3 && collapsed !== base) push(collapsed);
  }

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const query of candidates) {
    const key = query.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(query);
    if (unique.length >= MAX_TITLE_SEARCHES) break;
  }
  return unique;
}

/**
 * The one search row that is this title: same romaji or English name, and the
 * same year when both sides know it. The site exposes no AniList or MAL id to
 * match on, so anything short of exactly one such row is no match — a wrong
 * show played confidently is worse than falling through to the next provider.
 */
export function matchKaaShow(
  rows: readonly KaaSearchResult[],
  title: {
    readonly title: TitleIdentity["title"];
    readonly aliases?: TitleIdentity["aliases"];
    readonly year?: number | string;
  },
): string | null {
  const wantedRaw = [title.title, ...(title.aliases ?? [])];
  const wanted = new Set(wantedRaw.map(normalizeTitleKey).filter(Boolean));
  if (wanted.size === 0) return null;
  const queryYear = parseKaaYear(title.year);

  const hits = rows.filter((row) => {
    const names = rowNames(row).map(normalizeTitleKey);
    if (!names.some((name) => wanted.has(name))) return false;
    return yearMatches(row.year, queryYear);
  });
  if (hits.length > 1) return null;
  if (hits.length === 1) return hits[0]?.slug ?? null;

  // Fallback 1: collapse punctuation/space differences (e.g. "Mushi-Shi" vs "Mushishi").
  const wantedCompact = new Set(wantedRaw.map(compactTitleKey).filter((key) => key.length >= 4));
  if (wantedCompact.size > 0) {
    const compactHits = rows.filter((row) => {
      if (!yearMatches(row.year, queryYear)) return false;
      const names = rowNames(row).map(compactTitleKey);
      return names.some((name) => name.length >= 4 && wantedCompact.has(name));
    });
    if (compactHits.length > 1) return null;
    if (compactHits.length === 1) return compactHits[0]?.slug ?? null;
  }

  // Fallback 2: paired colon-split title matching both catalog names (e.g.
  // "Demon Slayer: Kimetsu no Yaiba" matching title="Kimetsu no Yaiba",
  // englishTitle="Demon Slayer") in the exact same year.
  if (queryYear !== undefined) {
    const colonParts = wantedRaw
      .map((raw) => {
        const idx = raw.indexOf(":");
        if (idx === -1) return null;
        const left = raw.slice(0, idx).trim();
        const right = raw.slice(idx + 1).trim();
        if (
          left.length < 4 ||
          right.length < 4 ||
          GENERIC_SUBTITLE_PART.test(left) ||
          GENERIC_SUBTITLE_PART.test(right)
        ) {
          return null;
        }
        return [normalizeTitleKey(left), normalizeTitleKey(right)] as const;
      })
      .filter((pair): pair is readonly [string, string] =>
        Boolean(pair && pair[0] && pair[1] && pair[0] !== pair[1]),
      );
    if (colonParts.length > 0) {
      const pairedHits = rows.filter((row) => {
        if (row.year !== queryYear) return false;
        const nameSet = new Set(rowNames(row).map(normalizeTitleKey));
        if (nameSet.size < 2) return false;
        return colonParts.some(([left, right]) => nameSet.has(left) && nameSet.has(right));
      });
      if (pairedHits.length > 1) return null;
      if (pairedHits.length === 1) return pairedHits[0]?.slug ?? null;
    }

    // Fallback 3: movie rows appending ": The Movie" or trailing year in the same year.
    const movieHits = rows.filter((row) => {
      if (row.type?.toLowerCase() !== "movie" || row.year !== queryYear) return false;
      return rowNames(row).some((name) => {
        const stripped = stripMovieQualifier(name);
        if (stripped === name) return false;
        const normalized = normalizeTitleKey(stripped);
        const compact = normalized.replace(/\s+/g, "");
        return (
          (normalized.length >= 4 && wanted.has(normalized)) ||
          (compact.length >= 4 && wantedCompact.has(compact))
        );
      });
    });
    if (movieHits.length === 1) return movieHits[0]?.slug ?? null;
  }

  return null;
}
