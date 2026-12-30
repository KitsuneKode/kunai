/**
 * KickAssAnime response parsers.
 *
 * The catalog is a plain JSON API; the only HTML step is the player page, and
 * even that carries its stream as serialized Astro island props rather than
 * anything encrypted. These functions are the whole extraction, kept pure so the
 * contract is pinned by fixtures (see `.docs/provider-dossiers/kickassanime.md`).
 */

import {
  isJsonNumber,
  isJsonObject,
  isJsonString,
  type AstroValue,
  type JsonObject,
  type JsonValue,
} from "../shared/json-value";
import { findTagEnd, indexOfTagName } from "../shared/markup-text";

export type KaaSearchResult = {
  readonly slug: string;
  readonly title: string;
  readonly englishTitle?: string;
  readonly type?: string;
  readonly year?: number;
  readonly episodeCount?: number;
  readonly locales: readonly string[];
  readonly posterKey?: string;
};

export type KaaEpisodePage = {
  /** Every page's episode numbers — the site lists the whole run on each page. */
  readonly pages: readonly { readonly number: number; readonly eps: readonly number[] }[];
  /** Episodes on the page that was requested, with their per-episode slugs. */
  readonly episodes: readonly KaaEpisode[];
};

export type KaaEpisode = {
  readonly slug: string;
  readonly number: number;
  readonly title?: string;
  /** `/image/thumbnail/<key>.webp` on the catalog host. */
  readonly thumbnailKey?: string;
};

export type KaaServer = { readonly name: string; readonly src: string };

export type KaaPlayerPayload = {
  readonly manifest: string;
  readonly subtitles: readonly {
    readonly language: string;
    readonly name: string;
    readonly src: string;
  }[];
};

function isRecord<T>(value: T): value is T & JsonObject {
  return isJsonObject(value);
}

function text<T>(value: T): string | undefined {
  return isJsonString(value) && value.trim() ? value.trim() : undefined;
}

function positiveInteger<T>(value: T): number | undefined {
  if (isJsonNumber(value) && Number.isInteger(value) && value > 0) return value;
  if (isJsonString(value)) {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number.parseInt(trimmed, 10);
      if (Number.isSafeInteger(parsed) && parsed > 0) return parsed;
    }
  }
  return undefined;
}

/** `POST /api/fsearch` → `{ result: [...] }`. */
/** Whether a search body has the `{ result: [...] }` shape, rows or none. */
export function isKaaSearchResponse<T>(body: T): boolean {
  return isRecord(body) && Array.isArray(body.result);
}

export function parseKaaSearchResults<T>(body: T): KaaSearchResult[] {
  if (!isRecord(body) || !Array.isArray(body.result)) return [];
  const results: KaaSearchResult[] = [];
  for (const row of body.result) {
    if (!isRecord(row)) continue;
    const slug = text(row.slug);
    const title = text(row.title) ?? text(row.title_en);
    if (!slug || !title) continue;
    // Announced shows are listed with no audio and nowhere to watch; offering
    // one would only lead to an empty episode list.
    const locales = Array.isArray(row.locales) ? row.locales.filter(isJsonString) : [];
    if (locales.length === 0 && row.watch_uri === null) continue;
    const englishTitle = text(row.title_en);
    const posterKey = isRecord(row.poster) ? text(row.poster.hq) : undefined;
    results.push({
      slug,
      title,
      ...(englishTitle && englishTitle !== title ? { englishTitle } : null),
      ...(text(row.type) ? { type: text(row.type) } : null),
      ...(positiveInteger(row.year) ? { year: positiveInteger(row.year) } : null),
      ...(positiveInteger(row.episode_count)
        ? { episodeCount: positiveInteger(row.episode_count) }
        : null),
      locales,
      ...(posterKey ? { posterKey } : null),
    });
  }
  return results;
}

function nonNegativeInteger<T>(value: T): number | undefined {
  if (isJsonNumber(value) && Number.isInteger(value) && value >= 0) return value;
  if (isJsonString(value) && /^\d+$/.test(value.trim())) {
    const parsed = Number.parseInt(value.trim(), 10);
    return Number.isSafeInteger(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** `GET /api/show/<slug>/episodes?ep=<page>&lang=<locale>`. */
export function parseKaaEpisodePage<T>(body: T): KaaEpisodePage {
  if (!isRecord(body)) return { pages: [], episodes: [] };
  const pages: { number: number; eps: number[] }[] = [];
  for (const page of Array.isArray(body.pages) ? body.pages : []) {
    if (!isRecord(page)) continue;
    const number = positiveInteger(page.number);
    if (!number) continue;
    const eps = (Array.isArray(page.eps) ? page.eps : [])
      .map((ep: JsonValue) => nonNegativeInteger(ep))
      .filter((ep: number | undefined): ep is number => ep !== undefined);
    pages.push({ number, eps });
  }
  const episodes: KaaEpisode[] = [];
  for (const row of Array.isArray(body.result) ? body.result : []) {
    if (!isRecord(row)) continue;
    const slug = text(row.slug);
    // Fractional specials (13.5) are not addressable as a Kunai episode number.
    const number = nonNegativeInteger(row.episode_number);
    if (!slug || number === undefined) continue;
    const title = text(row.title);
    const thumbnailKey = isRecord(row.thumbnail) ? text(row.thumbnail.hq) : undefined;
    episodes.push({
      slug,
      number,
      ...(title ? { title } : null),
      ...(thumbnailKey ? { thumbnailKey } : null),
    });
  }
  return { pages, episodes };
}

/** Every episode number the show lists, ascending and de-duplicated. */
export function kaaEpisodeNumbers(page: KaaEpisodePage): number[] {
  const fromPages = page.pages.flatMap((p) => p.eps);
  const source = fromPages.length > 0 ? fromPages : page.episodes.map((ep) => ep.number);
  return [...new Set(source)].sort((a, b) => a - b);
}

/** Which listing page holds an episode, so its slug can be fetched. */
export function kaaPageForEpisode(page: KaaEpisodePage, episode: number): number | undefined {
  return page.pages.find((p) => p.eps.includes(episode))?.number;
}

/** `GET /api/show/<slug>/episode/ep-<n>-<epSlug>` → `{ servers: [{name, src}] }`. */
export function parseKaaServers<T>(body: T): KaaServer[] {
  if (!isRecord(body) || !Array.isArray(body.servers)) return [];
  const servers: KaaServer[] = [];
  for (const row of body.servers) {
    if (!isRecord(row)) continue;
    const name = text(row.name);
    const src = text(row.src);
    if (name && src && /^https:\/\//i.test(src)) servers.push({ name, src });
  }
  return servers;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/**
 * Astro serializes island props as tagged tuples: `[0, value]` for a value
 * (objects nested inside carry tagged fields of their own) and `[1, [...]]` for
 * an array of tagged items. Only those two tags appear in the player props; any
 * other tag is a type this parser does not claim to read.
 */
export function decodeAstroProp<T>(value: T): AstroValue {
  if (!Array.isArray(value) || value.length !== 2 || !Number.isFinite(value[0])) {
    // SAFETY: callers pass JSON.parse output; non-tuple values are already JSON.
    return value as AstroValue;
  }
  const [tag, payload] = value;
  if (tag === 1) return Array.isArray(payload) ? payload.map(decodeAstroProp) : [];
  if (tag !== 0) return undefined;
  if (isRecord(payload)) {
    return Object.fromEntries(Object.entries(payload).map(([k, v]) => [k, decodeAstroProp(v)]));
  }
  // SAFETY: tag 0 wraps the plain JSON payload; the return type is the boundary
  // contract rather than the erased input type.
  return payload as AstroValue;
}

/**
 * The cat-player page's `<astro-island props="...">`: the stream manifest and
 * its subtitle tracks, in the clear. The manifest arrives with a doubled slash
 * after the scheme on some servers (`https:////bl.krussdomi.com/...`), so it is
 * normalized through the URL parser rather than used as written.
 */
export function parseKaaPlayerPage(html: string): KaaPlayerPayload | null {
  // Scanned, not patterned: interleaved `[^>]*`/`[^"]*` runs backtrack
  // quadratically on a page dense with astro islands, and a bare `[^<>]*`
  // would reject a valid island whose props carry a literal bracket —
  // quoted attribute values may hold `<` and `>`.
  let pos = 0;
  while ((pos = indexOfTagName(html, "astro-island", pos)) !== -1) {
    const end = findTagEnd(html, pos);
    if (end === -1) break;
    const tagHtml = html.slice(pos, end + 1);
    pos = end + 1;
    const value = /\sprops="([^"]*)"/i.exec(tagHtml)?.[1];
    if (!value?.includes("manifest")) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(decodeEntities(value));
    } catch {
      continue;
    }
    if (!isRecord(raw)) continue;
    const props = Object.fromEntries(
      Object.entries(raw).map(([key, tagged]) => [key, decodeAstroProp(tagged)]),
    );

    const manifest = normalizeHttpsUrl(text(props.manifest));
    if (!manifest) continue;

    const subtitles: { language: string; name: string; src: string }[] = [];
    for (const row of Array.isArray(props.subtitles) ? props.subtitles : []) {
      if (!isRecord(row)) continue;
      const src = normalizeHttpsUrl(text(row.src));
      const language = text(row.language);
      if (!src || !language) continue;
      subtitles.push({ language, name: text(row.name) ?? language, src });
    }
    return { manifest, subtitles };
  }
  return null;
}

function normalizeHttpsUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  // cat-player now ships the manifest protocol-relative (`//bl.krussdomi.com/…`)
  // rather than with the doubled slash it used to; a bare `//` has no scheme
  // for the URL parser, so pin it to https before handing it over.
  const candidate = value.startsWith("//") ? `https:${value}` : value;
  try {
    const url = new URL(candidate);
    return url.protocol === "https:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}
