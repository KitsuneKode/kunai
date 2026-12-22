import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { resolveAnimeAudioIntent } from "../shared/anime-audio-intent";
import { readJsonObjectBody } from "../shared/json-body";
import { TTLCache } from "../shared/provider-cache";
import { createTimeoutSignal } from "../shared/timeout-signal";
import { searchAllManga } from "./api-client";

const ALLANIME_API_URL = "https://api.mkissa.net/api";
const ALLANIME_REFERER = "https://mkissa.to";
const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:150.0) Gecko/20100101 Firefox/150.0";
const ANILIST_GRAPHQL = "https://graphql.anilist.co";
const ANILIST_BRIDGE_TIMEOUT_MS = 12_000;
const ANILIST_BRIDGE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ANILIST_BRIDGE_CACHE_MAX_ENTRIES = 256;

const anilistBridgeCache = new TTLCache<string, string>(ANILIST_BRIDGE_CACHE_TTL_MS, {
  maxEntries: ANILIST_BRIDGE_CACHE_MAX_ENTRIES,
});

export class AllMangaBridgeTransportError extends Error {
  constructor(anilistId: string) {
    super(`AllManga title bridge could not check AniList ID ${anilistId}`);
    this.name = "AllMangaBridgeTransportError";
  }
}

export function clearAllMangaAnilistBridgeCacheForTest(): void {
  anilistBridgeCache.clear();
}

export function looksLikeAllMangaOpaqueShowId(showId: string): boolean {
  const normalized = showId.replace(/^allanime:/, "").trim();
  if (!normalized) return false;
  if (/^(?:anilist|mal|tmdb|imdb|kitsu):/i.test(normalized)) return false;
  return !/^\d+$/.test(normalized);
}

export function isCatalogIdPassedAsShowId(showId: string, anilistId?: string): boolean {
  const normalized = showId.replace(/^allanime:/, "").trim();
  if (!normalized) return false;
  if (anilistId && normalized === anilistId) return true;
  return /^\d+$/.test(normalized);
}

export async function resolveAllMangaShowId(
  input: Pick<ProviderResolveInput, "title" | "preferredAudioLanguage">,
  context: ProviderRuntimeContext,
): Promise<string | null> {
  const rawId = input.title.id.replace(/^allanime:/, "").trim();
  const anilistId = input.title.externalIds?.anilistId ?? input.title.anilistId ?? undefined;
  const providerId = context.providerId ?? "allanime";

  const storedNative = input.title.externalIds?.providerNativeIds?.[providerId];
  if (storedNative) return storedNative;

  if (rawId && looksLikeAllMangaOpaqueShowId(rawId)) {
    return rawId;
  }

  if (anilistId) {
    const durable = context.titleBridge?.get({
      providerId,
      catalogKind: "anime",
      catalogId: anilistId,
    });
    if (durable) return durable;

    const cached = anilistBridgeCache.get(`anilist:${anilistId}`);
    if (cached) return cached;
  }

  if (!anilistId) {
    return null;
  }

  const bridged = await bridgeAllMangaShowIdFromAnilist(
    anilistId,
    input.title.title,
    input.preferredAudioLanguage ?? "original",
    context,
  );
  if (bridged) {
    anilistBridgeCache.set(`anilist:${anilistId}`, bridged);
    context.titleBridge?.set({
      providerId,
      catalogKind: "anime",
      catalogId: anilistId,
      nativeId: bridged,
    });
    return bridged;
  }

  return null;
}

async function bridgeAllMangaShowIdFromAnilist(
  anilistId: string,
  displayTitle: string,
  preferredAudioLanguage: string,
  context: ProviderRuntimeContext,
): Promise<string | null> {
  const animeLang = resolveAnimeAudioIntent(preferredAudioLanguage).catalogMode;
  const queries = await buildAllMangaBridgeQueries(anilistId, displayTitle, context.signal);
  let transportFailed = false;

  for (const query of queries) {
    const matches = await searchAllManga(
      context,
      ALLANIME_API_URL,
      ALLANIME_REFERER,
      DEFAULT_UA,
      query,
      animeLang,
      context.signal,
    ).catch(() => null);

    // null is "this query could not be checked", not "this query has no match".
    // Treating the two the same made a timeout look like a confirmed miss and
    // sent the caller on to the next query -- or out of the loop -- as though
    // the catalog had answered.
    if (matches === null) {
      transportFailed = true;
      continue;
    }

    const idMatch = matches.find((result) => String(result.aniListId) === anilistId);
    if (idMatch?.id) return idMatch.id;
  }

  if (transportFailed) throw new AllMangaBridgeTransportError(anilistId);

  return null;
}

async function buildAllMangaBridgeQueries(
  anilistId: string,
  displayTitle: string,
  signal?: AbortSignal,
): Promise<readonly string[]> {
  const queries: string[] = [...uniqueNonEmpty([displayTitle])];
  try {
    const response = await fetch(ANILIST_GRAPHQL, {
      method: "POST",
      signal: createTimeoutSignal(signal, ANILIST_BRIDGE_TIMEOUT_MS),
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        query: `query ($id: Int) {
          Media(id: $id, type: ANIME) {
            title { romaji english native }
          }
        }`,
        variables: { id: Number(anilistId) },
      }),
    });
    if (!response.ok) return queries.slice(0, 5);
    const payload = await readJsonObjectBody<{
      readonly data?: {
        readonly Media?: {
          readonly title?: {
            readonly romaji?: string | null;
            readonly english?: string | null;
            readonly native?: string | null;
          } | null;
        } | null;
      };
    }>(response);
    const title = payload?.data?.Media?.title;
    if (title?.romaji) queries.push(title.romaji);
    if (title?.english) queries.push(title.english);
    if (title?.native) queries.push(title.native);
  } catch {
    return queries.slice(0, 5);
  }

  return uniqueNonEmpty(queries).slice(0, 5);
}

function uniqueNonEmpty(values: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}
