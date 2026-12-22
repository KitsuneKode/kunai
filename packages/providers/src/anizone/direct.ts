/**
 * AniZone — an independent self-hosted anime origin (`anizone.to`).
 *
 * Serves AES-128 HLS masters from `seiryuu.vid-cdn.xyz` with multi-audio
 * renditions (Japanese, English, German, Spanish, French, Italian, Portuguese,
 * Thai on newer shows) and up to 30+ soft `.srt` subtitle tracks. Zero
 * Cloudflare challenges, zero Turnstile, zero login, zero client-side crypto.
 *
 * Parsing lives in `site.ts`; this file is the runtime contract around it.
 */
import { createResolveTrace, type CoreProviderModule } from "@kunai/core";
import type {
  CachePolicy,
  ProviderEpisodeOption,
  ProviderResolveResult,
  ProviderRuntimeContext,
  ProviderSearchResult,
  ProviderSourceCandidate,
  ProviderTraceEvent,
  ProviderVariantCandidate,
  StreamCandidate,
  SubtitleCandidate,
  TitleIdentity,
} from "@kunai/types";
import { ProviderHttpError } from "@kunai/types";

import { resolveAnimeAudioIntent } from "../shared/anime-audio-intent";
import { formatAnimeEpisodeLabel } from "../shared/anime-metadata";
import { formatAnimeSourceDetail } from "../shared/anime-source-presentation";
import { directStreamFetchSignal } from "../shared/direct-stream-source";
import {
  detectHlsMasterDynamicRange,
  parseHlsMasterAudioRenditions,
  parseHlsMasterMaxHeight,
  type HlsAudioRendition,
} from "../shared/hls-ladder";
import { selectProviderEpisodeNumber } from "../shared/provider-episode-number";
import { createDirectProviderResponseFetch } from "../shared/provider-json-fetch";
import { matchProviderCatalogTitle } from "../shared/provider-title-match";
import { verifyCandidateStream } from "../shared/resolve-gate";
import { createExhaustedResult, emitTraceEvent } from "../shared/resolve-helpers";
import {
  createSourceCandidateFromStream,
  createStreamId,
  createVariantCandidateFromStream,
} from "../shared/source-inventory";
import { selectReadyStream } from "../shared/startup-selection";
import { inferSubtitleFormat, normalizeIsoLanguageCode } from "../shared/subtitle-helpers";
import { ANIZONE_PROVIDER_ID, anizoneManifest } from "./manifest";
import {
  parseAnizoneEpisodePayload,
  parseAnizoneSearchResults,
  parseAnizoneSeriesEpisodes,
  type AnizoneSearchResult,
} from "./site";

export { ANIZONE_PROVIDER_ID };

const SITE = "https://anizone.to";
const SAFE_SLUG = /^[a-z0-9]{4,24}$/i;
const FETCH_TIMEOUT_MS = 10_000;
const STREAM_HEADERS = {
  Referer: `${SITE}/`,
  Origin: SITE,
} as const;

const fetchPage = createDirectProviderResponseFetch(
  ANIZONE_PROVIDER_ID,
  "AniZone",
  FETCH_TIMEOUT_MS,
);

function requester(context: ProviderRuntimeContext) {
  return context.fetch?.fetch.bind(context.fetch) ?? fetch;
}

export interface AnizoneAudioChoice {
  readonly presentation: "sub" | "dub";
  readonly language: string;
  readonly nativeLabel?: string;
}

export function selectAnizoneAudio(
  renditions: readonly HlsAudioRendition[],
  wanted: "sub" | "dub",
): AnizoneAudioChoice {
  const english = renditions.find((track) => /^en/i.test(track.language ?? ""));
  if (wanted === "dub" && english) {
    return {
      presentation: "dub",
      language: "en",
      nativeLabel: english.name || undefined,
    };
  }
  const japanese = renditions.find((track) => /^ja/i.test(track.language ?? ""));
  const fallback = japanese ?? renditions.find((track) => track.isDefault) ?? renditions[0];
  const language = normalizeIsoLanguageCode(fallback?.language) ?? "ja";
  return {
    presentation: "sub",
    language,
    nativeLabel: fallback?.name || undefined,
  };
}

async function searchRows(
  context: ProviderRuntimeContext,
  query: string,
): Promise<readonly AnizoneSearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const response = await fetchPage(
    context,
    `${SITE}/anime?${new URLSearchParams({ search: trimmed })}`,
    "search",
    { headers: { Accept: "text/html" } },
  );
  return parseAnizoneSearchResults(await response.text());
}

function directAnizoneSlug(title: TitleIdentity): string | null {
  const native = title.externalIds?.providerNativeIds?.[ANIZONE_PROVIDER_ID]?.trim();
  if (native && SAFE_SLUG.test(native)) return native;
  if (title.id.startsWith(`${ANIZONE_PROVIDER_ID}:`)) {
    const stripped = title.id.slice(ANIZONE_PROVIDER_ID.length + 1).trim();
    if (SAFE_SLUG.test(stripped)) return stripped;
  }
  return null;
}

async function locateAnizoneShow(
  title: TitleIdentity,
  context: ProviderRuntimeContext,
  events?: ProviderTraceEvent[],
): Promise<{ readonly slug: string; readonly episodeCount?: number } | null> {
  const direct = directAnizoneSlug(title);
  if (direct) return { slug: direct };

  const anilistId = title.externalIds?.anilistId ?? title.anilistId;
  const bridgeKey = anilistId
    ? { providerId: ANIZONE_PROVIDER_ID, catalogKind: "anime" as const, catalogId: anilistId }
    : undefined;
  const remembered = bridgeKey ? context.titleBridge?.get(bridgeKey) : undefined;
  if (remembered && SAFE_SLUG.test(remembered)) return { slug: remembered };

  const primary = title.title.trim();
  const colonPrefix = primary.includes(":") ? primary.split(":")[0]?.trim() : undefined;
  const queries = [
    ...new Set(
      [
        primary,
        ...(title.aliases ?? []),
        ...(colonPrefix && colonPrefix.length >= 3 ? [colonPrefix] : []),
      ]
        .map((q) => q.trim())
        .filter(Boolean),
    ),
  ].slice(0, 3);
  if (queries.length === 0) return null;

  let match: { readonly slug: string; readonly row: AnizoneSearchResult } | null = null;
  for (const query of queries) {
    const rows = await searchRows(context, query);
    if (rows.length === 0) continue;
    match = matchProviderCatalogTitle(
      rows.map((row) => ({
        slug: row.slug,
        row,
        title: row.title,
        englishTitle: row.englishTitle,
        altNames: row.altNames,
        year: row.year,
      })),
      { title: title.title.trim(), year: title.year, altNames: title.aliases },
    );
    if (match) break;
  }
  if (!match) return null;
  if (bridgeKey) context.titleBridge?.set({ ...bridgeKey, nativeId: match.slug });
  if (events) {
    emitTraceEvent(events, context, {
      type: "source:success",
      providerId: ANIZONE_PROVIDER_ID,
      sourceId: `source:${ANIZONE_PROVIDER_ID}:title-match`,
      message: `Matched "${title.title}" to AniZone ${match.slug} by title`,
      attributes: { slug: match.slug },
    });
  }
  return { slug: match.slug, episodeCount: match.row.episodeCount };
}

async function fetchMasterPlaylist(
  context: ProviderRuntimeContext,
  url: string,
): Promise<string | null> {
  try {
    const response = await requester(context)(url, {
      headers: { ...STREAM_HEADERS },
      signal: directStreamFetchSignal(context.signal, FETCH_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const body = await response.text();
    return body.trimStart().startsWith("#EXTM3U") ? body : null;
  } catch (error) {
    if (context.signal?.aborted) throw error;
    return null;
  }
}

export const anizoneProviderModule: CoreProviderModule = {
  providerId: ANIZONE_PROVIDER_ID,
  manifest: anizoneManifest,

  async search(input, context) {
    const query = input.query.trim();
    if (!query) return null;
    try {
      const rows = await searchRows(context, query);
      return rows.map((row): ProviderSearchResult => ({
        id: row.slug,
        type: row.type?.toLowerCase() === "movie" ? "movie" : "series",
        title: row.title,
        englishTitle: row.englishTitle,
        altNames: row.altNames.length > 0 ? row.altNames : undefined,
        year: row.year ? String(row.year) : undefined,
        episodeCount: row.episodeCount,
        metadataSource: "AniZone",
        posterPath: row.coverUrl ?? null,
        subtitleAvailability: "softsub",
        artwork: row.coverUrl ? { posterUrl: row.coverUrl, thumbnailUrl: row.coverUrl } : undefined,
        externalIds: { providerNativeIds: { [ANIZONE_PROVIDER_ID]: row.slug } },
      }));
    } catch {
      return null;
    }
  },

  async listEpisodes(input, context) {
    try {
      const located = await locateAnizoneShow(input.title, context);
      if (!located) return null;
      const response = await fetchPage(context, `${SITE}/anime/${located.slug}`, "episode list", {
        headers: { Accept: "text/html" },
      });
      const embedded = parseAnizoneSeriesEpisodes(await response.text());
      const byNumber = new Map(embedded.map((ep) => [ep.number, ep]));
      const total = Math.max(
        located.episodeCount ?? 0,
        embedded.reduce((max, ep) => Math.max(max, ep.number), 0),
      );
      if (total === 0) return null;
      const options: ProviderEpisodeOption[] = [];
      for (let index = 1; index <= total; index += 1) {
        const entry = byNumber.get(index);
        options.push({
          index,
          label: formatAnimeEpisodeLabel(index, entry?.title),
          name: entry?.title,
          totalEpisodeCount: total,
          providerEpisodeIdentity: {
            providerId: ANIZONE_PROVIDER_ID,
            value: String(index),
          },
          externalIds: { providerNativeIds: { [ANIZONE_PROVIDER_ID]: located.slug } },
        });
      }
      return options;
    } catch {
      return null;
    }
  },

  async resolve(input, context) {
    const startedAt = context.now();
    const events: ProviderTraceEvent[] = [];
    const cachePolicy: CachePolicy = anizoneManifest.cachePolicy;

    const fail = (
      code: Parameters<typeof createExhaustedResult>[3]["code"],
      message: string,
      retryable = false,
    ) =>
      createExhaustedResult(
        input,
        context,
        ANIZONE_PROVIDER_ID,
        { code, message, retryable },
        { cachePolicy, events, startedAt },
      );

    const failRequest = <E>(error: E, stage: string) => {
      if (context.signal?.aborted) return fail("cancelled", "AniZone resolve cancelled");
      if (error instanceof ProviderHttpError) {
        return fail(error.code, `AniZone ${stage} failed: ${error.message}`, error.retryable);
      }
      if (error instanceof Error && error.name === "TimeoutError") {
        return fail("timeout", `AniZone ${stage} timed out`, true);
      }
      return fail(
        "network-error",
        `AniZone ${stage} failed: ${error instanceof Error ? error.message : String(error)}`,
        true,
      );
    };

    if (context.signal?.aborted) return fail("cancelled", "AniZone resolve cancelled");
    if (input.mediaKind !== "anime") {
      return fail("unsupported-title", "AniZone only supports anime");
    }

    let located: { readonly slug: string; readonly episodeCount?: number } | null;
    try {
      located = await locateAnizoneShow(input.title, context, events);
    } catch (error) {
      return failRequest(error, "search");
    }
    if (!located) {
      return fail("not-found", `AniZone has no show that clearly matches "${input.title.title}"`);
    }

    const explicitEp = input.episode?.providerEpisodeIdentity;
    const episodeNumber =
      explicitEp?.providerId === ANIZONE_PROVIDER_ID && /^[1-9]\d*$/.test(explicitEp.value)
        ? Number(explicitEp.value)
        : selectProviderEpisodeNumber(input.episode);

    let payload: ReturnType<typeof parseAnizoneEpisodePayload>;
    try {
      const response = await fetchPage(
        context,
        `${SITE}/anime/${located.slug}/${episodeNumber}`,
        "episode page",
        { headers: { Accept: "text/html" } },
      );
      payload = parseAnizoneEpisodePayload(await response.text());
    } catch (error) {
      return failRequest(error, "episode page");
    }
    if (!payload) {
      return fail(
        "parse-failed",
        `AniZone episode page for ${located.slug}/${episodeNumber} exposed no readable stream payload`,
      );
    }

    const master = await fetchMasterPlaylist(context, payload.manifestUrl);
    if (context.signal?.aborted) return fail("cancelled", "AniZone resolve cancelled");

    const audioIntent = resolveAnimeAudioIntent(
      input.preferredAudioLanguage ?? input.preferredPresentation ?? "original",
    );
    const renditions = master ? parseHlsMasterAudioRenditions(master) : [];
    const selected = selectAnizoneAudio(renditions, audioIntent.catalogMode);

    const availableModes: ("sub" | "dub")[] = ["sub"];
    if (renditions.some((track) => /^en/i.test(track.language ?? ""))) {
      availableModes.push("dub");
    }
    emitTraceEvent(events, context, {
      type: "inventory:audio-modes",
      providerId: ANIZONE_PROVIDER_ID,
      message: `AniZone episode exposes ${availableModes.join(" and ")} audio modes`,
      attributes: { modes: availableModes.join(",") },
    });
    if (selected.presentation !== audioIntent.catalogMode) {
      emitTraceEvent(events, context, {
        type: "audio:fallback",
        providerId: ANIZONE_PROVIDER_ID,
        message: `AniZone has no ${audioIntent.catalogMode} for episode ${episodeNumber}; playing ${selected.presentation}`,
      });
    }

    const sourceId = `source:${ANIZONE_PROVIDER_ID}:seiryuu:${selected.presentation}`;
    const maxHeight = master ? parseHlsMasterMaxHeight(master) : undefined;
    const dynamicRange = master ? detectHlsMasterDynamicRange(master) : undefined;
    const subtitles: SubtitleCandidate[] = payload.subtitles.map((track) => ({
      id: `subtitle:${ANIZONE_PROVIDER_ID}:${Bun.hash(track.url).toString(36)}`,
      providerId: ANIZONE_PROVIDER_ID,
      sourceId,
      url: track.url,
      language: normalizeIsoLanguageCode(track.language ?? track.title) ?? track.language,
      label: track.title ?? track.language ?? "Subtitle",
      format: inferSubtitleFormat(track.url, track.format),
      source: "provider",
      confidence: 0.9,
      cachePolicy: { ...cachePolicy, ttlClass: "subtitle-list" },
    }));

    const subtitleLanguages = [
      ...new Set(
        subtitles.map((track) => track.language).filter((lang): lang is string => Boolean(lang)),
      ),
    ];
    const artwork =
      payload.snapshotUrl || payload.storyboardUrl
        ? { thumbnailUrl: payload.snapshotUrl, seekBarVttUrl: payload.storyboardUrl }
        : input.episode?.artwork;

    const stream: StreamCandidate = {
      id: createStreamId(ANIZONE_PROVIDER_ID, [
        located.slug,
        episodeNumber,
        selected.presentation,
        payload.manifestUrl,
      ]),
      providerId: ANIZONE_PROVIDER_ID,
      sourceId,
      url: payload.manifestUrl,
      protocol: "hls",
      container: "m3u8",
      headers: { ...STREAM_HEADERS },
      qualityLabel: maxHeight ? `${maxHeight}p` : "auto",
      qualityRank: maxHeight ?? 0,
      dynamicRange,
      presentation: selected.presentation,
      audioLanguages: [selected.language],
      languageEvidence: selected.nativeLabel
        ? [
            {
              role: "audio",
              normalizedLanguage: selected.language,
              nativeLabel: selected.nativeLabel,
            },
          ]
        : undefined,
      flavorLabel: selected.presentation === "dub" ? "Dub" : "Sub",
      serverName: "AniZone",
      subtitleDelivery: subtitles.length > 0 ? "external" : undefined,
      subtitleLanguages: subtitles.length > 0 ? subtitleLanguages : undefined,
      artwork,
      confidence: 0.92,
      cachePolicy,
    };

    const selection = selectReadyStream([stream], {
      startupPriority: input.startupPriority,
      qualityPreference: input.qualityPreference,
      preferredStreamId: input.preferredStreamId,
      preferredSourceId: input.preferredSourceId,
      favoriteSourceNames: input.favoriteSourceNames,
    });

    const verdict = await verifyCandidateStream({
      stream: selection.selected,
      context,
      signal: context.signal,
    });
    if (context.signal?.aborted) {
      return fail("cancelled", "AniZone resolve-gate probe was cancelled");
    }
    if (!verdict.accepted) {
      return fail("not-found", `AniZone selected stream is unreachable (${verdict.reason})`, true);
    }

    const sources: ProviderSourceCandidate[] = [
      createSourceCandidateFromStream({
        providerId: ANIZONE_PROVIDER_ID,
        stream,
        label: `AniZone · ${formatAnimeSourceDetail({
          audio: selected.presentation,
          subtitleMode: subtitles.length > 0 ? "soft" : "unknown",
        })}`,
        selected: true,
        cachePolicy,
      }),
    ];
    const variants: ProviderVariantCandidate[] = [
      createVariantCandidateFromStream({ providerId: ANIZONE_PROVIDER_ID, stream, subtitles }),
    ];

    const resolved: ProviderResolveResult = {
      status: "resolved",
      providerId: ANIZONE_PROVIDER_ID,
      selectedStreamId: selection.selected.id,
      selectionDecision: selection.decision,
      streamReachabilityVerified: verdict.verified ? true : undefined,
      sources,
      streams: [stream],
      variants,
      subtitles,
      failures: [],
      release: input.episode?.release,
      artwork,
      externalIds: {
        anilistId: input.title.externalIds?.anilistId ?? input.title.anilistId,
        providerNativeIds: { [ANIZONE_PROVIDER_ID]: located.slug },
      },
      cachePolicy,
      trace: createResolveTrace({
        title: input.title,
        episode: input.episode,
        providerId: ANIZONE_PROVIDER_ID,
        streamId: selection.selected.id,
        cacheHit: false,
        runtime: "direct-http",
        startedAt,
        endedAt: context.now(),
        events,
      }),
    };
    return resolved;
  },
};
