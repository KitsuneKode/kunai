import { createHash } from "node:crypto";

import type { SearchResult } from "@/domain/types";
import { setBoundedMapEntry } from "@kunai/core";
import { parseYoutubeCatalogId } from "@kunai/providers/youtube";
import { isJsonNumber, isJsonObject, isJsonString, type JsonValue } from "@kunai/types";

const DEARROW_API_BASE = "https://sponsor.ajay.app/api/branding";
const DEARROW_TIMEOUT_MS = 2_500;
const DEARROW_CACHE_TTL_MS = 30 * 60 * 1000;
const DEARROW_CACHE_MAX_ENTRIES = 256;
const MAX_LOOKUPS_PER_SEARCH = 8;

type DeArrowCacheEntry = {
  readonly expiresAt: number;
  readonly title: string | null;
};

const dearrowCache = new Map<string, DeArrowCacheEntry>();

export function clearDeArrowCache(): void {
  dearrowCache.clear();
}

export function dearrowHashPrefix(videoId: string): string {
  return createHash("sha256").update(videoId).digest("hex").slice(0, 4);
}

/** Remove DeArrow's `>` word-case escape marker while preserving readable text. */
export function cleanDeArrowTitle(raw: string): string {
  return raw
    .replace(/(^|\s)>(\S)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

function pickDeArrowTitleFromPayload(payload: JsonValue, videoId: string): string | null {
  if (!isJsonObject(payload)) return null;
  const entry = payload[videoId];
  if (!isJsonObject(entry) || !Array.isArray(entry.titles)) return null;
  for (const candidate of entry.titles) {
    if (!isJsonObject(candidate)) continue;
    const votes = isJsonNumber(candidate.votes) ? candidate.votes : 0;
    const locked = candidate.locked === true;
    if (!locked && votes < 0) continue;
    if (candidate.original === true) return null;
    if (!isJsonString(candidate.title)) continue;
    const cleaned = cleanDeArrowTitle(candidate.title);
    if (cleaned) return cleaned;
  }
  return null;
}

export type DeArrowLookupOptions = {
  readonly signal?: AbortSignal;
  readonly fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
  readonly now?: () => number;
  readonly timeoutMs?: number;
};

/**
 * Fetch a single video's DeArrow title via k-anonymous 4-char SHA-256 prefix.
 * Returns null on absence, refusal, timeout, or when the community kept the original.
 */
export async function lookupDeArrowTitle(
  videoId: string,
  options: DeArrowLookupOptions = {},
): Promise<string | null> {
  if (!/^[\w-]{11}$/.test(videoId)) return null;
  const now = options.now ?? Date.now;
  const cached = dearrowCache.get(videoId);
  if (cached && cached.expiresAt > now()) return cached.title;

  const prefix = dearrowHashPrefix(videoId);
  const timeoutMs = options.timeoutMs ?? DEARROW_TIMEOUT_MS;
  const signal = options.signal
    ? AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs);

  try {
    const response = await (options.fetchImpl ?? fetch)(`${DEARROW_API_BASE}/${prefix}`, {
      signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 404) {
        setBoundedMapEntry(
          dearrowCache,
          videoId,
          { expiresAt: now() + DEARROW_CACHE_TTL_MS, title: null },
          DEARROW_CACHE_MAX_ENTRIES,
        );
      }
      return null;
    }
    const payload: JsonValue = JSON.parse(await response.text());
    const title = pickDeArrowTitleFromPayload(payload, videoId);
    setBoundedMapEntry(
      dearrowCache,
      videoId,
      { expiresAt: now() + DEARROW_CACHE_TTL_MS, title },
      DEARROW_CACHE_MAX_ENTRIES,
    );
    return title;
  } catch {
    return null;
  }
}

function videoIdForResult(result: SearchResult): string | null {
  if (result.resultKind === "playlist" || result.resultKind === "channel") return null;
  const external = result.externalIds?.youtubeId?.trim();
  if (external && /^[\w-]{11}$/.test(external)) return external;
  const parsed = parseYoutubeCatalogId(result.id);
  return parsed.kind === "video" && /^[\w-]{11}$/.test(parsed.nativeId) ? parsed.nativeId : null;
}

/**
 * Apply opt-in DeArrow titles to YouTube video results, keeping canonical video
 * identity untouched and falling back to creator titles on absence or error.
 */
export async function applyDeArrowTitles(
  results: readonly SearchResult[],
  options: DeArrowLookupOptions = {},
): Promise<SearchResult[]> {
  if (results.length === 0) return [];
  const targets: { readonly index: number; readonly videoId: string }[] = [];
  for (let i = 0; i < results.length && targets.length < MAX_LOOKUPS_PER_SEARCH; i++) {
    const item = results[i];
    if (!item) continue;
    const videoId = videoIdForResult(item);
    if (videoId) targets.push({ index: i, videoId });
  }
  if (targets.length === 0) return [...results];

  const titles = await Promise.all(
    targets.map(({ videoId }) => lookupDeArrowTitle(videoId, options)),
  );
  const out = [...results];
  for (let i = 0; i < targets.length; i++) {
    const target = targets[i];
    const replacement = titles[i];
    const current = target ? out[target.index] : undefined;
    if (!target || !replacement || !current) continue;
    out[target.index] = {
      ...current,
      title: replacement,
      metadataSource: "DeArrow",
    };
  }
  return out;
}
