/**
 * Readers for PirateXPlay's search and pages and for the Ravok player page.
 *
 * Ravok packs its player settings into a small script. It is read here with a
 * bounded word lookup and never run.
 */

import type { TitleIdentity } from "@kunai/types";

import { isJsonObject, isJsonString } from "../shared/json-value";
import { matchProviderCatalogTitle } from "../shared/provider-title-match";

export interface PiratexplaySearchRow {
  readonly title: string;
  readonly type: "series" | "movie";
  readonly slug: string;
}

export interface RavokCaptionTrack {
  readonly url: string;
  readonly label?: string;
  readonly language?: string;
  readonly isDefault?: boolean;
}

const SAFE_SLUG = /^[a-z0-9][a-z0-9-]{1,120}$/i;
const SAFE_HASH = /^[a-f0-9]{16,64}$/i;
const VIDMOLY_HOST = /^vidmoly\.(?:net|biz|to|me)$/i;
const VIDMOLY_EMBED_PATH = /^\/embed-[a-z0-9]{6,32}\.html$/i;
const BASE62_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

function safeHttpsUrl<T>(value: T): string | undefined {
  if (!isJsonString(value)) return undefined;
  const trimmed = value.trim().replaceAll("\\/", "/");
  if (!trimmed.startsWith("https://")) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
}

export function parsePiratexplaySearchResults<T>(raw: T): PiratexplaySearchRow[] {
  if (!isJsonObject(raw) || raw.status !== "success" || !Array.isArray(raw.data)) return [];
  const rows: PiratexplaySearchRow[] = [];
  const seen = new Set<string>();
  for (const entry of raw.data) {
    if (!isJsonObject(entry) || !isJsonObject(entry.tmdb)) continue;
    const title = isJsonString(entry.tmdb.title) ? entry.tmdb.title.trim() : "";
    const slug = isJsonString(entry.tmdb.url) ? entry.tmdb.url.trim() : "";
    const rawType = isJsonString(entry.tmdb.type) ? entry.tmdb.type.trim().toLowerCase() : "";
    const type: "series" | "movie" = rawType === "movie" ? "movie" : "series";
    if (!title || !slug || !SAFE_SLUG.test(slug) || seen.has(`${type}:${slug}`)) continue;
    seen.add(`${type}:${slug}`);
    rows.push({ title, type, slug });
  }
  return rows;
}

/** Every slug ends in the title's TMDB number. */
function tmdbIdOf(row: PiratexplaySearchRow): string | undefined {
  return /-(\d+)$/.exec(row.slug)?.[1];
}

/** A film is listed as "A Silent Voice: The Movie (2016)". */
function filmNameOf(row: PiratexplaySearchRow) {
  const [, name = row.title, year] = /^(.*?)\s*\((\d{4})\)$/.exec(row.title) ?? [];
  return {
    slug: row.slug,
    title: name,
    altNames: [name.replace(/\s*:?\s*the movie$/i, "")],
    year: year ? Number(year) : undefined,
  };
}

/**
 * The one row that is this title. A series wins over a film with the same
 * name, and a film is only taken for a film, or when its year is the one asked
 * for: "Cowboy Bebop" must not play "Cowboy Bebop: The Movie".
 */
export function pickPiratexplayRow(
  rows: readonly PiratexplaySearchRow[],
  title: TitleIdentity,
): PiratexplaySearchRow | null {
  const wanted = { title: title.title, year: title.year, altNames: title.aliases };
  const series = rows.filter((row) => row.type === "series");
  const films = rows.filter((row) => row.type === "movie");

  const tmdbId = title.externalIds?.tmdbId ?? title.tmdbId;
  if (tmdbId) {
    const byId = (title.kind === "movie" ? films : series).find((row) => tmdbIdOf(row) === tmdbId);
    if (byId) return byId;
  }

  if (title.kind !== "movie") {
    const hit = matchProviderCatalogTitle(series, wanted);
    if (hit) return hit;
    if (title.year === undefined) return null;
  }
  const film = matchProviderCatalogTitle(films.map(filmNameOf), wanted);
  return films.find((row) => row.slug === film?.slug) ?? null;
}

/**
 * Build candidate PirateXPlay page URLs for a matched catalog row.
 * Search sometimes returns the latest season slug (e.g. `naruto-season-5-46260`)
 * even for season 1, so we try normalizing `-season-\d+-<id>` to `-season-<season>-<id>` first.
 */
export function buildPiratexplayCandidateUrls(input: {
  readonly baseUrl: string;
  readonly row: PiratexplaySearchRow;
  readonly season: number;
  readonly episode: number;
}): string[] {
  const base = input.baseUrl.replace(/\/+$/, "");
  if (input.row.type === "movie") {
    return [`${base}/movies/${encodeURIComponent(input.row.slug)}/`];
  }
  const slugs: string[] = [];
  const normalized = input.row.slug.replace(/-season-\d+-(\d+)$/i, `-season-${input.season}-$1`);
  if (normalized !== input.row.slug) slugs.push(normalized);
  slugs.push(input.row.slug);
  return slugs.map(
    (slug) => `${base}/episode/${encodeURIComponent(slug)}-${input.season}x${input.episode}/`,
  );
}

export function extractRavokVideoHash(html: string): string | null {
  const direct = /https:\/\/ravok\.buzz\/video\/([a-f0-9]{16,64})/i.exec(html);
  if (direct?.[1] && SAFE_HASH.test(direct[1])) return direct[1];
  const proxied = /ravok\.buzz%2Fvideo%2F([a-f0-9]{16,64})/i.exec(html);
  if (proxied?.[1] && SAFE_HASH.test(proxied[1])) return proxied[1];
  return null;
}

export function isAllowedVidmolyUrl(url: string): boolean {
  const safe = safeHttpsUrl(url);
  if (!safe) return false;
  const parsed = new URL(safe);
  return (
    !parsed.port &&
    !parsed.hash &&
    VIDMOLY_HOST.test(parsed.hostname) &&
    VIDMOLY_EMBED_PATH.test(parsed.pathname)
  );
}

export function extractVidmolyEmbedUrl(html: string): string | null {
  const match = /https:\/\/(vidmoly\.(?:net|biz|to|me)\/embed-[a-z0-9]{6,32}\.html)/i.exec(html);
  if (!match?.[1]) return null;
  const candidate = `https://${match[1]}`;
  return isAllowedVidmolyUrl(candidate) ? candidate : null;
}

export function parseVidmolyMasterUrl(embedHtml: string): string | null {
  const match = /sources\s*:\s*\[\s*\{\s*file\s*:\s*['"](https:\/\/[^'"\s<>]+)['"]/i.exec(
    embedHtml,
  );
  const url = safeHttpsUrl(match?.[1]);
  if (!url) return null;
  const parsed = new URL(url);
  return !parsed.port && !parsed.hash && parsed.pathname.endsWith(".m3u8") ? url : null;
}

function encodeBase(num: number, radix: number): string {
  if (radix < 2 || radix > BASE62_ALPHABET.length) return String(num);
  if (num === 0) return "0";
  let value = Math.floor(num);
  let out = "";
  let guard = 0;
  while (value > 0 && guard < 16) {
    out = (BASE62_ALPHABET[value % radix] ?? "") + out;
    value = Math.floor(value / radix);
    guard += 1;
  }
  return out;
}

/**
 * Safely unpack a Dean Edwards packed script
 * without executing JavaScript. Returns `null` when absent or malformed.
 */
export function unpackDeanEdwardsPacker(html: string): string | null {
  const match =
    /\(function\(p,a,c,k,e,d\)\{[\s\S]{0,600}?\}\(([\s\S]+?)\.split\(['"](\|)['"]\),\s*0,\s*\{\}\)\)/.exec(
      html,
    );
  const args = match?.[1];
  if (!args || args.length > 200_000) return null;

  const splitIdx = args.lastIndexOf(",");
  if (splitIdx < 0) return null;
  const cIdx = args.lastIndexOf(",", splitIdx - 1);
  if (cIdx < 0) return null;
  const aIdx = args.lastIndexOf(",", cIdx - 1);
  if (aIdx < 0) return null;

  const radix = Number.parseInt(args.slice(aIdx + 1, cIdx).trim(), 10);
  const count = Number.parseInt(args.slice(cIdx + 1, splitIdx).trim(), 10);
  if (!Number.isInteger(radix) || radix < 2 || radix > 62) return null;
  if (!Number.isInteger(count) || count < 1 || count > 2_000) return null;

  const payloadRaw = args.slice(0, aIdx).trim();
  const dictRaw = args.slice(splitIdx + 1).trim();
  if (payloadRaw.length < 2 || dictRaw.length < 2) return null;
  const payload = payloadRaw.slice(1, -1);
  const words = dictRaw.slice(1, -1).split("|");

  const dict = new Map<string, string>();
  for (let i = 0; i < count; i += 1) {
    const key = encodeBase(i, radix);
    const word = words[i];
    dict.set(key, word && word.length > 0 ? word : key);
  }
  return payload.replace(/\b[0-9a-zA-Z]+\b/g, (token) => dict.get(token) ?? token);
}

/**
 * Extract caption tracks from Ravok's embed HTML (excluding thumbnail sprites).
 */
export function parseRavokCaptionTracks(embedHtml: string): RavokCaptionTrack[] {
  const unpacked = unpackDeanEdwardsPacker(embedHtml);
  if (!unpacked) return [];
  const tracksMatch = /"tracks"\s*:\s*(\[[\s\S]*?\])/.exec(unpacked);
  if (!tracksMatch?.[1]) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(tracksMatch[1]);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: RavokCaptionTrack[] = [];
  const seen = new Set<string>();
  for (const raw of parsed) {
    if (!isJsonObject(raw)) continue;
    if (
      isJsonString(raw.kind) &&
      raw.kind.toLowerCase() !== "captions" &&
      raw.kind.toLowerCase() !== "subtitles"
    ) {
      continue;
    }
    const url = safeHttpsUrl(isJsonString(raw.file) ? raw.file : raw.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({
      url,
      label: isJsonString(raw.label) ? raw.label.trim() : undefined,
      language: isJsonString(raw.language) ? raw.language.trim() : undefined,
      isDefault: raw.default === true ? true : undefined,
    });
  }
  return out;
}

export function parseRavokVideoResponse<T>(raw: T): string | null {
  if (!isJsonObject(raw)) return null;
  if (raw.hls !== true) return null;
  return (
    safeHttpsUrl(
      isJsonString(raw.videoSource)
        ? raw.videoSource
        : isJsonString(raw.securedLink)
          ? raw.securedLink
          : undefined,
    ) ?? null
  );
}
