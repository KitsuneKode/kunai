import type { CoreProviderModule } from "@kunai/core";
import { isJsonObject, isJsonString } from "@kunai/types";
import type {
  ProviderEpisodeListInput,
  ProviderResolveInput,
  ProviderRuntimeContext,
  ProviderSearchInput,
  TitleIdentity,
} from "@kunai/types";

import { isAnimeDubAudioPreference } from "../shared/anime-audio-intent";
import { formatAnimeEpisodeLabel } from "../shared/anime-metadata";
import { readJsonObjectBody } from "../shared/json-body";
import {
  resolveMultiSourceProvider,
  type MultiSourceResolvePayload,
  type MultiSourceSubtitleInput,
} from "../shared/multi-source-resolver";
import { selectProviderEpisodeNumber } from "../shared/provider-episode-number";
import { createDirectProviderResponseFetch } from "../shared/provider-json-fetch";
import { matchProviderCatalogTitle } from "../shared/provider-title-match";
import { CHROME_124_USER_AGENT } from "../shared/user-agent";
import { ANIMEONSEN_PROVIDER_ID, animeonsenManifest } from "./manifest";

export { ANIMEONSEN_PROVIDER_ID };

const SITE = "https://www.animeonsen.xyz";
const API = "https://api.animeonsen.xyz";
const SAFE_ID = /^[A-Za-z0-9_-]{4,64}$/;
const SESSION_TTL_MS = 15 * 60_000;

const apiFetch = createDirectProviderResponseFetch(ANIMEONSEN_PROVIDER_ID, "AnimeOnsen", 6_000);
const sessionCacheByContext = new WeakMap<
  ProviderRuntimeContext,
  { readonly bearer: string; readonly cachedAt: number }
>();

interface AnimeOnsenSearchItem {
  readonly content_id?: string;
  readonly content_title?: string;
  readonly content_title_en?: string;
  readonly mal_id?: number;
  readonly is_movie?: boolean;
}

interface AnimeOnsenSearchResponse {
  readonly status?: number;
  readonly result?: readonly AnimeOnsenSearchItem[];
}

interface AnimeOnsenVideoResponse {
  readonly metadata?: {
    readonly content_id?: string;
    readonly content_title?: string;
    readonly content_title_en?: string;
    readonly total_episodes?: number;
    readonly mal_id?: number;
    readonly subtitle_support?: boolean;
    readonly episode?: readonly unknown[];
  };
  readonly uri?: {
    readonly stream?: string;
    readonly subtitles?: Record<string, string>;
  };
}

/**
 * Decode AnimeOnsen's guest `ao.session` cookie into the API Bearer token
 * (base64 decode followed by +1 charCode shift, matching `watch.js`).
 */
export function decodeAnimeOnsenSessionCookie(rawCookieValue: string): string | undefined {
  const trimmed = rawCookieValue.trim();
  if (!trimmed) return undefined;
  try {
    const decoded = Buffer.from(decodeURIComponent(trimmed), "base64").toString("utf-8");
    if (!decoded) return undefined;
    let bearer = "";
    for (let i = 0; i < decoded.length; i += 1) {
      bearer += String.fromCharCode(decoded.charCodeAt(i) + 1);
    }
    return bearer.length >= 16 ? bearer : undefined;
  } catch {
    return undefined;
  }
}

function extractSessionCookie(response: Response): string | undefined {
  const setCookies =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [response.headers.get("set-cookie") ?? ""];
  for (const header of setCookies) {
    const match = /(?:^|;\s*)ao\.session=([^;]+)/.exec(header);
    if (match?.[1]) return match[1];
  }
  return undefined;
}

function authHeaders(bearer: string): Record<string, string> {
  return {
    "User-Agent": CHROME_124_USER_AGENT,
    Authorization: `Bearer ${bearer}`,
    Origin: SITE,
    Referer: `${SITE}/`,
  };
}

async function fetchSessionBearer(
  contentId: string,
  context: ProviderRuntimeContext,
  forceRefresh = false,
): Promise<string | undefined> {
  const nowMs = Date.parse(context.now()) || Date.now();
  if (!forceRefresh) {
    const cached = sessionCacheByContext.get(context);
    if (cached && nowMs - cached.cachedAt < SESSION_TTL_MS) {
      return cached.bearer;
    }
  }
  const response = await apiFetch(
    context,
    `${SITE}/watch/${encodeURIComponent(contentId)}`,
    "session",
    {
      headers: { "User-Agent": CHROME_124_USER_AGENT },
    },
  );
  if (!response.ok) return undefined;
  const rawCookie = extractSessionCookie(response);
  if (!rawCookie) return undefined;
  const bearer = decodeAnimeOnsenSessionCookie(rawCookie);
  if (!bearer) return undefined;
  sessionCacheByContext.set(context, { bearer, cachedAt: nowMs });
  return bearer;
}

async function searchRows(
  context: ProviderRuntimeContext,
  query: string,
): Promise<readonly AnimeOnsenSearchItem[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const response = await apiFetch(
    context,
    `${API}/v4/search/${encodeURIComponent(trimmed)}`,
    "search",
    { headers: { "User-Agent": CHROME_124_USER_AGENT, Accept: "application/json" } },
  );
  if (!response.ok) return [];
  const body = await readJsonObjectBody<AnimeOnsenSearchResponse>(response);
  return Array.isArray(body?.result) ? body.result : [];
}

async function fetchVideoPayload(
  contentId: string,
  episodeNumber: number,
  context: ProviderRuntimeContext,
): Promise<{ readonly data: AnimeOnsenVideoResponse; readonly bearer: string } | undefined> {
  const hadCached = sessionCacheByContext.has(context);
  let bearer = await fetchSessionBearer(contentId, context);
  if (!bearer) return undefined;

  const url = `${API}/v4/content/${encodeURIComponent(contentId)}/video/${episodeNumber}`;
  let response = await apiFetch(context, url, "video", { headers: authHeaders(bearer) });
  if (response.status === 401 && hadCached) {
    sessionCacheByContext.delete(context);
    bearer = await fetchSessionBearer(contentId, context, true);
    if (!bearer) return undefined;
    response = await apiFetch(context, url, "video retry", { headers: authHeaders(bearer) });
  }
  if (!response.ok) return undefined;
  const data = await readJsonObjectBody<AnimeOnsenVideoResponse>(response);
  return data ? { data, bearer } : undefined;
}

async function resolveNativeId(
  title: TitleIdentity,
  context: ProviderRuntimeContext,
): Promise<string | undefined> {
  const direct =
    title.externalIds?.providerNativeIds?.[ANIMEONSEN_PROVIDER_ID] ??
    (title.id.startsWith("animeonsen:") ? title.id.slice("animeonsen:".length) : undefined);
  if (direct && SAFE_ID.test(direct)) return direct;

  const malId = title.malId ?? title.externalIds?.malId;
  const anilistId = title.anilistId ?? title.externalIds?.anilistId;
  const catalogId = malId ? `mal:${malId}` : anilistId ? `anilist:${anilistId}` : undefined;
  const bridge = catalogId
    ? { providerId: ANIMEONSEN_PROVIDER_ID, catalogKind: "anime" as const, catalogId }
    : undefined;
  const cached = bridge && context.titleBridge?.get(bridge);
  if (cached && SAFE_ID.test(cached)) return cached;

  const rows = await searchRows(context, title.title);
  if (rows.length === 0) return undefined;

  if (malId) {
    const exactMal = rows.find(
      (row) => row.content_id && SAFE_ID.test(row.content_id) && String(row.mal_id) === malId,
    );
    if (exactMal?.content_id) {
      if (bridge) context.titleBridge?.set({ ...bridge, nativeId: exactMal.content_id });
      return exactMal.content_id;
    }
  }

  const match = matchProviderCatalogTitle(
    rows.flatMap((row) =>
      !row.content_id || !SAFE_ID.test(row.content_id) || !row.content_title
        ? []
        : [
            {
              slug: row.content_id,
              title: row.content_title,
              englishTitle: row.content_title_en,
            },
          ],
    ),
    { title: title.title, year: title.year, altNames: title.aliases },
  );
  if (!match) return undefined;
  if (bridge && !malId) context.titleBridge?.set({ ...bridge, nativeId: match.slug });
  return match.slug;
}

function parseMaxMpdHeight(mpdXml: string): number | undefined {
  let maxHeight = 0;
  for (const match of mpdXml.matchAll(/height="(\d{3,4})"/g)) {
    const value = Number(match[1]);
    if (Number.isFinite(value) && value > maxHeight) maxHeight = value;
  }
  return maxHeight > 0 ? maxHeight : undefined;
}

function parseSubtitles(
  subtitlesMap: Record<string, string> | undefined,
): MultiSourceSubtitleInput[] {
  if (!subtitlesMap || typeof subtitlesMap !== "object") return [];
  const rows: MultiSourceSubtitleInput[] = [];
  for (const [locale, url] of Object.entries(subtitlesMap)) {
    if (!isJsonString(url) || !url.startsWith("https://")) continue;
    const lang = locale.split("-")[0]?.toLowerCase();
    rows.push({
      sourceKey: "animeonsen",
      url,
      language: lang || locale,
      label: locale,
      type: "text/x-ass",
    });
  }
  rows.sort((a, b) => (a.language === "en" ? 0 : 1) - (b.language === "en" ? 0 : 1));
  return rows;
}

async function fetchPayload(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
): Promise<MultiSourceResolvePayload | null> {
  if (
    isAnimeDubAudioPreference(
      input.preferredAudioLanguage ?? input.preferredPresentation ?? "original",
    )
  ) {
    return null;
  }

  const id = await resolveNativeId(input.title, context);
  if (!id) return null;

  const selected = input.episode?.providerEpisodeIdentity;
  const episodeNumber =
    selected?.providerId === ANIMEONSEN_PROVIDER_ID && /^[1-9]\d*$/.test(selected.value)
      ? Number(selected.value)
      : selectProviderEpisodeNumber(input.episode);

  const resolved = await fetchVideoPayload(id, episodeNumber, context);
  if (!resolved) return null;
  const { data, bearer } = resolved;

  const expectedMalId = input.title.malId ?? input.title.externalIds?.malId;
  if (
    expectedMalId &&
    data.metadata?.mal_id !== undefined &&
    String(data.metadata.mal_id) !== expectedMalId
  ) {
    return null;
  }

  if (expectedMalId && data.metadata?.mal_id !== undefined) {
    context.titleBridge?.set({
      providerId: ANIMEONSEN_PROVIDER_ID,
      catalogKind: "anime",
      catalogId: `mal:${expectedMalId}`,
      nativeId: id,
    });
  }

  const streamUrl = data.uri?.stream;
  if (!isJsonString(streamUrl) || !streamUrl.startsWith("https://")) return null;

  const headers = authHeaders(bearer);
  let qualityHint: string | undefined;
  try {
    const mpdRes = await apiFetch(context, streamUrl, "manifest", { headers });
    if (!mpdRes.ok) return null;
    const xml = await mpdRes.text();
    if (!xml.includes("<MPD")) return null;
    const height = parseMaxMpdHeight(xml);
    if (height) qualityHint = `${height}p`;
  } catch (error) {
    if (context.signal?.aborted) throw error;
    return null;
  }

  const subtitles = parseSubtitles(data.uri?.subtitles);
  return {
    streams: [
      {
        sourceKey: "animeonsen",
        sourceLabel: "AnimeOnsen",
        url: streamUrl,
        qualityHint,
        protocol: "dash",
        presentation: "sub",
        audioLanguages: ["ja"],
        headers,
        subtitleDelivery: subtitles.length > 0 ? "external" : undefined,
      },
    ],
    subtitles,
    externalIds: {
      providerNativeIds: { [ANIMEONSEN_PROVIDER_ID]: id },
      ...(data.metadata?.mal_id ? { malId: String(data.metadata.mal_id) } : null),
    },
  };
}

export const animeonsenProviderModule: CoreProviderModule = {
  providerId: ANIMEONSEN_PROVIDER_ID,
  manifest: animeonsenManifest,

  async search(input: ProviderSearchInput, context: ProviderRuntimeContext) {
    try {
      return (await searchRows(context, input.query)).flatMap((row) =>
        !row?.content_id || !SAFE_ID.test(row.content_id) || !row.content_title
          ? []
          : [
              {
                id: row.content_id,
                type: row.is_movie ? ("movie" as const) : ("series" as const),
                title: row.content_title,
                englishTitle: row.content_title_en,
                metadataSource: "animeonsen",
                externalIds: {
                  providerNativeIds: { [ANIMEONSEN_PROVIDER_ID]: row.content_id },
                  ...(row.mal_id ? { malId: String(row.mal_id) } : null),
                },
              },
            ],
      );
    } catch {
      return null;
    }
  },

  async listEpisodes(input: ProviderEpisodeListInput, context: ProviderRuntimeContext) {
    try {
      const id = await resolveNativeId(input.title, context);
      if (!id) return null;
      const resolved = await fetchVideoPayload(id, 1, context);
      if (!resolved) return null;
      const total = resolved.data.metadata?.total_episodes ?? 0;
      const titleMap = isJsonObject(resolved.data.metadata?.episode?.[2])
        ? resolved.data.metadata?.episode?.[2]
        : undefined;
      const episodes = [];
      for (let index = 1; index <= total; index += 1) {
        const entry = titleMap ? titleMap[String(index)] : undefined;
        const name =
          isJsonObject(entry) && isJsonString(entry.contentTitle_episode_en)
            ? entry.contentTitle_episode_en
            : undefined;
        episodes.push({
          index,
          name,
          label: formatAnimeEpisodeLabel(index, name),
          providerEpisodeIdentity: {
            providerId: ANIMEONSEN_PROVIDER_ID,
            value: String(index),
          },
        });
      }
      return episodes.length > 0 ? episodes : null;
    } catch {
      return null;
    }
  },

  resolve: (input, context) =>
    resolveMultiSourceProvider({
      providerId: ANIMEONSEN_PROVIDER_ID,
      label: "AnimeOnsen",
      input,
      context,
      supportedMediaKinds: ["anime"],
      unsupportedMessage: "AnimeOnsen only supports anime",
      requireVerifiedStream: true,
      fetchPayload: () => fetchPayload(input, context),
    }),
};
