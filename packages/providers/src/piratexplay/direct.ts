/**
 * PirateXPlay, an anime source with several audio languages in one stream.
 *
 * A plain JSON search names the title, its episode page names a Ravok video,
 * and one POST to Ravok returns an HLS master with every quality and audio
 * language inside. The master is kept whole so mpv can switch audio itself.
 */
import { combineAbortSignals, createResolveTrace, type CoreProviderModule } from "@kunai/core";
import type {
  CachePolicy,
  ProviderResolveInput,
  ProviderResolveResult,
  ProviderRuntimeContext,
  ProviderSearchResult,
  ProviderSourceCandidate,
  ProviderTraceEvent,
  ProviderVariantCandidate,
  ResolveErrorCode,
  StreamCandidate,
  SubtitleCandidate,
  TitleIdentity,
} from "@kunai/types";
import { ProviderHttpError, providerHttpErrorForStatus } from "@kunai/types";

import { resolveAnimeAudioIntent } from "../shared/anime-audio-intent";
import { formatAnimeSourceDetail } from "../shared/anime-source-presentation";
import { readBoundedTextBody } from "../shared/bounded-text-body";
import { isCloudflareBlockBody } from "../shared/curl-impersonate";
import {
  detectHlsMasterDynamicRange,
  parseHlsMasterAudioRenditions,
  parseHlsMasterMaxHeight,
  readPlaybackMaster,
  type HlsAudioRendition,
} from "../shared/hls-ladder";
import { selectProviderEpisodeNumber } from "../shared/provider-episode-number";
import { mediaRefusalCode, verifyCandidateStream } from "../shared/resolve-gate";
import { createExhaustedResult, emitTraceEvent } from "../shared/resolve-helpers";
import {
  createSourceCandidateFromStream,
  createStreamId,
  createVariantCandidateFromStream,
} from "../shared/source-inventory";
import { selectReadyStream } from "../shared/startup-selection";
import { fetchGuardedStreamTarget } from "../shared/stream-reachability";
import { inferSubtitleFormat, normalizeIsoLanguageCode } from "../shared/subtitle-helpers";
import { CHROME_137_USER_AGENT } from "../shared/user-agent";
import { readPrefixBytes } from "../shared/verified-media-evidence";
import { PIRATEXPLAY_PROVIDER_ID, piratexplayManifest } from "./manifest";
import {
  buildPiratexplayCandidateUrls,
  extractRavokVideoHash,
  extractVidmolyEmbedUrl,
  isAllowedVidmolyUrl,
  parsePiratexplaySearchResults,
  parseRavokCaptionTracks,
  parseRavokVideoResponse,
  parseVidmolyMasterUrl,
  pickPiratexplayRow,
  type PiratexplaySearchRow,
} from "./site";

export { PIRATEXPLAY_PROVIDER_ID };

const SITE_ORIGIN = "https://piratexplay.cc";
const RAVOK_ORIGIN = "https://ravok.buzz";
const REQUEST_TIMEOUT_MS = 6_000;
const EMBED_TIMEOUT_MS = 3_500;
const MASTER_TIMEOUT_MS = 3_500;

const PAGE_HEADERS = {
  "User-Agent": CHROME_137_USER_AGENT,
  Accept: "text/html,application/json;q=0.9,*/*;q=0.8",
} as const;

const STREAM_HEADERS = {
  Origin: RAVOK_ORIGIN,
  Referer: `${RAVOK_ORIGIN}/`,
  "User-Agent": CHROME_137_USER_AGENT,
} as const;

function buildSearchQueries(title: TitleIdentity): string[] {
  const candidates = [title.title, ...(title.aliases ?? [])];
  const primaryBase = title.title.split(":", 1)[0]?.trim();
  if (primaryBase && primaryBase !== title.title.trim()) {
    candidates.push(primaryBase);
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of candidates) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= 3) break;
  }
  return out;
}

async function fetchText(
  context: ProviderRuntimeContext,
  url: string,
  init: RequestInit & { readonly timeoutMs?: number },
  providerId: string = PIRATEXPLAY_PROVIDER_ID,
): Promise<{ readonly status: number; readonly text: string; readonly ok: boolean }> {
  const requester =
    (context.fetch?.probeFetch ?? context.fetch?.fetch)?.bind(context.fetch) ?? fetch;
  const timeout = AbortSignal.timeout(init.timeoutMs ?? REQUEST_TIMEOUT_MS);
  const signal = context.signal ? combineAbortSignals([context.signal, timeout]) : timeout;
  const response = await requester(url, { ...init, signal });
  const text = await response.text();
  if (isCloudflareBlockBody(text)) {
    throw new ProviderHttpError({
      providerId,
      stage: "fetch",
      status: response.status || 403,
      code: "blocked",
      message: "Upstream returned a Cloudflare challenge page",
      retryable: true,
    });
  }
  return { status: response.status, text, ok: response.ok };
}

async function searchRows(
  context: ProviderRuntimeContext,
  query: string,
): Promise<PiratexplaySearchRow[]> {
  const res = await fetchText(
    context,
    `${SITE_ORIGIN}/api/search.php/?keyword=${encodeURIComponent(query)}&page=1`,
    { headers: { ...PAGE_HEADERS, Accept: "application/json" } },
  );
  if (!res.ok) {
    throw providerHttpErrorForStatus({
      status: res.status,
      message: `PirateXPlay search returned HTTP ${res.status}`,
      providerId: PIRATEXPLAY_PROVIDER_ID,
      stage: "search",
    });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    throw new ProviderHttpError({
      providerId: PIRATEXPLAY_PROVIDER_ID,
      stage: "search",
      code: "parse-failed",
      message: "PirateXPlay search returned invalid JSON",
      retryable: false,
    });
  }
  return parsePiratexplaySearchResults(parsed);
}

async function findMatchingRow(
  context: ProviderRuntimeContext,
  title: TitleIdentity,
): Promise<PiratexplaySearchRow | null> {
  const queries = buildSearchQueries(title);
  let lastError: unknown;
  let anySucceeded = false;

  for (const query of queries) {
    try {
      const rows = await searchRows(context, query);
      anySucceeded = true;
      if (rows.length === 0) continue;
      const match = pickPiratexplayRow(rows, title);
      if (match) return match;
    } catch (error) {
      if (context.signal?.aborted) throw error;
      if (
        error instanceof ProviderHttpError &&
        (error.code === "blocked" || error.code === "parse-failed")
      ) {
        throw error;
      }
      lastError = error;
    }
  }

  if (!anySucceeded && lastError !== undefined) throw lastError;
  return null;
}

async function sniffCaptionFormat(
  context: ProviderRuntimeContext,
  url: string,
): Promise<"vtt" | "srt" | "unknown"> {
  const inferred = inferSubtitleFormat(url);
  if (inferred === "vtt" || inferred === "srt") return inferred;
  const requester = context.fetch?.probeFetch ?? context.fetch?.fetch;
  const bound = requester ? requester.bind(context.fetch) : fetch;
  const timeout = AbortSignal.timeout(2_000);
  const signal = context.signal ? combineAbortSignals([context.signal, timeout]) : timeout;
  try {
    const outcome = await fetchGuardedStreamTarget({
      url,
      fetchImpl: bound,
      resolvesLocally: context.fetch?.resolvesLocally,
      init: { headers: { ...STREAM_HEADERS, Range: "bytes=0-63" } },
      signal,
    });
    if (outcome.kind !== "response") return "unknown";
    const { response } = outcome;
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return "unknown";
    }
    const head = new TextDecoder().decode(await readPrefixBytes(response.body, 64)).trimStart();
    if (head.startsWith("WEBVTT")) return "vtt";
    if (/^\d+\r?\n\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->/.test(head)) return "srt";
    return "unknown";
  } catch {
    return "unknown";
  }
}

async function readVidmolyMedia(
  context: ProviderRuntimeContext,
  embedUrl: string,
): Promise<{
  readonly manifestUrl: string;
  readonly rawTracks: readonly never[];
  readonly master: Awaited<ReturnType<typeof readPlaybackMaster>>;
  readonly firstFormat: "unknown";
  readonly headers: Record<string, string>;
  readonly serverName: "VidMoly";
  readonly serverKey: "vidmoly";
  readonly streamKey: string;
}> {
  const requester =
    (context.fetch?.probeFetch ?? context.fetch?.fetch)?.bind(context.fetch) ?? fetch;
  let currentUrl = embedUrl;
  let html = "";
  let ok = false;
  let status = 0;

  const timeout = AbortSignal.timeout(EMBED_TIMEOUT_MS);
  const signal = context.signal ? combineAbortSignals([context.signal, timeout]) : timeout;
  const expectedPath = new URL(embedUrl).pathname;
  for (let hop = 0; hop < 3; hop += 1) {
    if (!isAllowedVidmolyUrl(currentUrl) || new URL(currentUrl).pathname !== expectedPath) {
      throw new ProviderHttpError({
        providerId: PIRATEXPLAY_PROVIDER_ID,
        stage: "video",
        code: "blocked",
        message: "VidMoly redirected away from the requested embed",
        retryable: false,
      });
    }
    const response = await requester(currentUrl, {
      headers: { ...PAGE_HEADERS, Referer: `${SITE_ORIGIN}/` },
      redirect: "manual",
      signal,
    });
    status = response.status;
    if (status >= 300 && status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => undefined);
      if (!location) break;
      currentUrl = new URL(location, currentUrl).href;
      continue;
    }
    html = (await readBoundedTextBody(response.body, undefined, signal)) ?? "";
    ok = response.ok;
    if (isCloudflareBlockBody(html)) {
      throw new ProviderHttpError({
        providerId: PIRATEXPLAY_PROVIDER_ID,
        stage: "fetch",
        status: status || 403,
        code: "blocked",
        message: "Upstream returned a Cloudflare challenge page",
        retryable: true,
      });
    }
    break;
  }

  if (!ok) {
    throw providerHttpErrorForStatus({
      status: status || 502,
      message: `VidMoly embed returned HTTP ${status}`,
      providerId: PIRATEXPLAY_PROVIDER_ID,
      stage: "video",
    });
  }
  const manifestUrl = parseVidmolyMasterUrl(html);
  if (!manifestUrl) {
    throw new ProviderHttpError({
      providerId: PIRATEXPLAY_PROVIDER_ID,
      stage: "video",
      code: "parse-failed",
      message: "VidMoly embed returned no playable HLS manifest",
      retryable: false,
    });
  }
  const embedOrigin = new URL(currentUrl).origin;
  const headers = {
    Origin: embedOrigin,
    Referer: `${embedOrigin}/`,
    "User-Agent": CHROME_137_USER_AGENT,
  };
  const master = await readPlaybackMaster(context, manifestUrl, headers, MASTER_TIMEOUT_MS);
  return {
    manifestUrl,
    rawTracks: [],
    master,
    firstFormat: "unknown",
    headers,
    serverName: "VidMoly",
    serverKey: "vidmoly",
    streamKey: new URL(currentUrl).pathname,
  };
}

/** The catalogs use different episode identities but the same multi-audio player. */
export async function readRavokMedia(
  context: ProviderRuntimeContext,
  ravokHash: string,
  origin: string,
  providerId: string,
) {
  const request = (
    ctx: ProviderRuntimeContext,
    url: string,
    init: RequestInit & { readonly timeoutMs?: number },
  ) => fetchText(ctx, url, init, providerId);
  let embedHtml = "";
  let videoJson: unknown;
  const [embedOutcome, postOutcome] = await Promise.all([
    request(context, `${RAVOK_ORIGIN}/video/${ravokHash}`, {
      headers: { ...PAGE_HEADERS, Referer: `${origin}/` },
      timeoutMs: EMBED_TIMEOUT_MS,
    }).catch(() => null),
    request(context, `${RAVOK_ORIGIN}/player/index.php?data=${ravokHash}&do=getVideo`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Requested-With": "XMLHttpRequest",
        Referer: `${RAVOK_ORIGIN}/video/${ravokHash}`,
        "User-Agent": CHROME_137_USER_AGENT,
      },
      body: `hash=${encodeURIComponent(ravokHash)}&r=${encodeURIComponent(`${origin}/`)}`,
    }),
  ]);
  if (embedOutcome?.ok) embedHtml = embedOutcome.text;
  if (!postOutcome.ok) {
    throw providerHttpErrorForStatus({
      status: postOutcome.status,
      message: `Ravok video API returned HTTP ${postOutcome.status}`,
      providerId,
      stage: "video",
    });
  }
  try {
    videoJson = JSON.parse(postOutcome.text);
  } catch {
    throw new ProviderHttpError({
      providerId,
      stage: "video",
      code: "parse-failed",
      message: "Ravok video API returned invalid JSON",
      retryable: false,
    });
  }
  const manifestUrl = parseRavokVideoResponse(videoJson);
  if (!manifestUrl) {
    throw new ProviderHttpError({
      providerId,
      stage: "video",
      code: "parse-failed",
      message: "Ravok video API returned no playable HLS manifest",
      retryable: false,
    });
  }

  const rawTracks = embedHtml ? parseRavokCaptionTracks(embedHtml) : [];
  const [master, firstFormat] = await Promise.all([
    readPlaybackMaster(context, manifestUrl, STREAM_HEADERS, MASTER_TIMEOUT_MS),
    rawTracks[0]
      ? sniffCaptionFormat(context, rawTracks[0].url)
      : Promise.resolve("unknown" as const),
  ]);
  return { manifestUrl, rawTracks, master, firstFormat, headers: STREAM_HEADERS };
}

type AudioChoice = {
  readonly presentation: "sub" | "dub";
  readonly language: string;
  readonly nativeLabel?: string;
};

function selectAudioPresentation(
  renditions: readonly HlsAudioRendition[],
  requested: "sub" | "dub",
): AudioChoice {
  if (renditions.length === 0) {
    return { presentation: requested, language: requested === "dub" ? "en" : "ja" };
  }
  const hasJa = renditions.find((r) => /^(ja|jpn)\b/i.test(r.language ?? ""));
  const hasEn = renditions.find((r) => /^(en|eng)\b/i.test(r.language ?? ""));
  if (requested === "dub") {
    if (hasEn) return { presentation: "dub", language: "en", nativeLabel: hasEn.name };
    return { presentation: "sub", language: "ja", nativeLabel: hasJa?.name };
  }
  if (hasJa) return { presentation: "sub", language: "ja", nativeLabel: hasJa.name };
  if (hasEn) return { presentation: "dub", language: "en", nativeLabel: hasEn.name };
  return {
    presentation: requested,
    language: renditions[0]?.language ?? "ja",
    nativeLabel: renditions[0]?.name,
  };
}

export const piratexplayProviderModule: CoreProviderModule = {
  providerId: PIRATEXPLAY_PROVIDER_ID,
  manifest: piratexplayManifest,
  async search(input, context) {
    const query = input.query.trim();
    if (!query) return null;
    try {
      const rows = await searchRows(context, query);
      return rows.map((row): ProviderSearchResult => ({
        id: row.slug,
        type: row.type,
        title: row.title,
        metadataSource: "PirateXPlay",
        externalIds: { providerNativeIds: { [PIRATEXPLAY_PROVIDER_ID]: row.slug } },
      }));
    } catch {
      return null;
    }
  },
  async resolve(input: ProviderResolveInput, context: ProviderRuntimeContext) {
    const startedAt = context.now();
    const events: ProviderTraceEvent[] = [];
    const cachePolicy: CachePolicy = piratexplayManifest.cachePolicy;

    const fail = (code: ResolveErrorCode, message: string, retryable = false) =>
      createExhaustedResult(
        input,
        context,
        PIRATEXPLAY_PROVIDER_ID,
        { code, message, retryable },
        { cachePolicy, events, startedAt },
      );

    if (input.mediaKind !== "anime") {
      return fail("unsupported-title", "PirateXPlay resolver only supports anime");
    }
    if (!input.allowedRuntimes.includes("direct-http")) {
      return fail("runtime-missing", "PirateXPlay resolver requires direct-http runtime");
    }

    emitTraceEvent(events, context, {
      type: "provider:start",
      providerId: PIRATEXPLAY_PROVIDER_ID,
      message: `Started PirateXPlay resolution for "${input.title.title}"`,
    });

    let row: PiratexplaySearchRow | null;
    try {
      row = await findMatchingRow(context, input.title);
    } catch (error) {
      if (context.signal?.aborted) return fail("cancelled", "PirateXPlay search cancelled");
      if (error instanceof ProviderHttpError) {
        return fail(error.code, error.message, error.retryable);
      }
      return fail(
        "network-error",
        error instanceof Error ? error.message : "PirateXPlay search failed",
        true,
      );
    }
    if (!row) {
      return fail("not-found", `PirateXPlay has no match for "${input.title.title}"`);
    }

    const season = input.episode?.season && input.episode.season > 0 ? input.episode.season : 1;
    const episodeNumber = selectProviderEpisodeNumber(input.episode);
    const candidateUrls = buildPiratexplayCandidateUrls({
      baseUrl: SITE_ORIGIN,
      row,
      season,
      episode: episodeNumber,
    });

    let ravokHash: string | null = null;
    let vidmolyEmbedUrl: string | null = null;
    let lastPageError: unknown;
    for (const pageUrl of candidateUrls) {
      try {
        const res = await fetchText(context, pageUrl, { headers: PAGE_HEADERS });
        if (!res.ok) continue;
        const hash = extractRavokVideoHash(res.text);
        if (hash) {
          ravokHash = hash;
          break;
        }
        const vidmoly = extractVidmolyEmbedUrl(res.text);
        if (vidmoly) {
          vidmolyEmbedUrl = vidmoly;
          break;
        }
        // Page loaded with HTTP 200 but carries no supported embed; skip extra slug fallback.
        break;
      } catch (error) {
        if (context.signal?.aborted) return fail("cancelled", "PirateXPlay fetch cancelled");
        if (error instanceof ProviderHttpError && error.code === "blocked") {
          return fail(error.code, error.message, error.retryable);
        }
        lastPageError = error;
      }
    }

    if (!ravokHash && !vidmolyEmbedUrl) {
      if (lastPageError) {
        return fail(
          "network-error",
          lastPageError instanceof Error
            ? lastPageError.message
            : "PirateXPlay episode fetch failed",
          true,
        );
      }
      return fail(
        "not-found",
        `PirateXPlay has no supported stream for ${row.slug} (${season}x${episodeNumber})`,
      );
    }

    let media;
    try {
      if (ravokHash) {
        media = {
          ...(await readRavokMedia(context, ravokHash, SITE_ORIGIN, PIRATEXPLAY_PROVIDER_ID)),
          headers: { ...STREAM_HEADERS },
          serverName: "Ravok",
          serverKey: "ravok",
          streamKey: ravokHash,
        };
      } else if (vidmolyEmbedUrl) {
        media = await readVidmolyMedia(context, vidmolyEmbedUrl);
      } else {
        return fail(
          "not-found",
          `PirateXPlay has no supported stream for ${row.slug} (${season}x${episodeNumber})`,
        );
      }
    } catch (error) {
      if (context.signal?.aborted) return fail("cancelled", "PirateXPlay resolve cancelled");
      if (error instanceof ProviderHttpError) {
        return fail(error.code, error.message, error.retryable);
      }
      return fail(
        "network-error",
        error instanceof Error ? error.message : "Player request failed",
        true,
      );
    }

    const {
      manifestUrl,
      rawTracks,
      master,
      firstFormat,
      headers,
      serverName,
      serverKey,
      streamKey,
    } = media;
    if (context.signal?.aborted) return fail("cancelled", "PirateXPlay resolve cancelled");

    const requestedAudio = resolveAnimeAudioIntent(
      input.preferredAudioLanguage ?? input.preferredPresentation ?? "original",
    ).catalogMode;
    const renditions = master ? parseHlsMasterAudioRenditions(master) : [];
    const audio = selectAudioPresentation(renditions, requestedAudio);
    const availableModes: ("sub" | "dub")[] = [];
    if (renditions.some((r) => /^(ja|jpn)\b/i.test(r.language ?? ""))) availableModes.push("sub");
    if (renditions.some((r) => /^(en|eng)\b/i.test(r.language ?? ""))) availableModes.push("dub");
    if (availableModes.length > 0) {
      emitTraceEvent(events, context, {
        type: "inventory:audio-modes",
        providerId: PIRATEXPLAY_PROVIDER_ID,
        message: `${serverName} master exposes ${availableModes.join(" and ")} audio modes`,
        attributes: { modes: availableModes.join(",") },
      });
    }
    if (audio.presentation !== requestedAudio) {
      emitTraceEvent(events, context, {
        type: "audio:fallback",
        providerId: PIRATEXPLAY_PROVIDER_ID,
        message: `Requested ${requestedAudio} audio was unavailable; resolved ${audio.presentation}`,
        attributes: { requested: requestedAudio, resolved: audio.presentation },
      });
    }

    const audioLanguages = [
      ...new Set(
        renditions
          .map((r) => normalizeIsoLanguageCode(r.language ?? r.name))
          .filter((lang): lang is string => Boolean(lang)),
      ),
    ];
    const sourceId = `source:${PIRATEXPLAY_PROVIDER_ID}:${serverKey}:${audio.presentation}`;
    const subtitles: SubtitleCandidate[] = rawTracks.map((track) => ({
      id: `subtitle:${PIRATEXPLAY_PROVIDER_ID}:${Bun.hash(track.url).toString(36)}`,
      providerId: PIRATEXPLAY_PROVIDER_ID,
      sourceId,
      url: track.url,
      language:
        normalizeIsoLanguageCode(track.label ?? track.language) ??
        normalizeIsoLanguageCode(track.language),
      label: track.label ?? track.language ?? "Subtitle",
      format: firstFormat !== "unknown" ? firstFormat : inferSubtitleFormat(track.url),
      source: "provider",
      confidence: 0.9,
      cachePolicy: { ...cachePolicy, ttlClass: "subtitle-list" },
    }));
    const subtitleLanguages = [
      ...new Set(
        subtitles.map((track) => track.language).filter((lang): lang is string => Boolean(lang)),
      ),
    ];

    const maxHeight = master ? parseHlsMasterMaxHeight(master) : undefined;
    const dynamicRange = master ? detectHlsMasterDynamicRange(master) : undefined;
    const stream: StreamCandidate = {
      id: createStreamId(PIRATEXPLAY_PROVIDER_ID, [
        row.slug,
        season,
        episodeNumber,
        audio.presentation,
        streamKey,
      ]),
      providerId: PIRATEXPLAY_PROVIDER_ID,
      sourceId,
      url: manifestUrl,
      protocol: "hls",
      container: "m3u8",
      headers,
      qualityLabel: maxHeight ? `${maxHeight}p` : "auto",
      qualityRank: maxHeight ?? 0,
      dynamicRange,
      presentation: audio.presentation,
      audioLanguages: audioLanguages.length > 0 ? audioLanguages : [audio.language],
      languageEvidence: audio.nativeLabel
        ? [
            {
              role: "audio",
              normalizedLanguage: audio.language,
              nativeLabel: audio.nativeLabel,
            },
          ]
        : undefined,
      flavorLabel: audio.presentation === "dub" ? "Dub" : "Sub",
      serverName,
      subtitleDelivery: subtitles.length > 0 ? "external" : undefined,
      subtitleLanguages: subtitleLanguages.length > 0 ? subtitleLanguages : undefined,
      confidence: 0.9,
      cachePolicy,
      metadata: {
        sourceDetail: formatAnimeSourceDetail({
          audio: audio.presentation,
          subtitleMode: subtitles.length > 0 ? "soft" : "unknown",
        }),
      },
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
      minimumVodSeconds: 30,
    });
    if (context.signal?.aborted) return fail("cancelled", "PirateXPlay probe cancelled");
    if (verdict.accepted && !verdict.verified)
      return fail("network-error", "PirateXPlay could not verify the video", true);
    if (!verdict.accepted) {
      return fail(
        mediaRefusalCode(verdict.probe),
        `PirateXPlay selected stream is unreachable (${verdict.reason})`,
        true,
      );
    }

    const sources: ProviderSourceCandidate[] = [
      createSourceCandidateFromStream({
        providerId: PIRATEXPLAY_PROVIDER_ID,
        stream,
        label: "PirateXPlay",
        selected: true,
        cachePolicy,
      }),
    ];
    const variants: ProviderVariantCandidate[] = [
      createVariantCandidateFromStream({ providerId: PIRATEXPLAY_PROVIDER_ID, stream, subtitles }),
    ];

    emitTraceEvent(events, context, {
      type: "provider:success",
      providerId: PIRATEXPLAY_PROVIDER_ID,
      message: `Resolved PirateXPlay (${serverName}) stream for ${row.slug} (${season}x${episodeNumber})`,
    });

    const resolved: ProviderResolveResult = {
      status: "resolved",
      providerId: PIRATEXPLAY_PROVIDER_ID,
      selectedStreamId: selection.selected.id,
      selectionDecision: selection.decision,
      streamReachabilityVerified: verdict.verified ? true : undefined,
      sources,
      streams: [stream],
      variants,
      subtitles,
      failures: [],
      release: input.episode?.release,
      externalIds: {
        anilistId: input.title.externalIds?.anilistId ?? input.title.anilistId,
        providerNativeIds: { [PIRATEXPLAY_PROVIDER_ID]: row.slug },
      },
      cachePolicy,
      trace: createResolveTrace({
        title: input.title,
        episode: input.episode,
        providerId: PIRATEXPLAY_PROVIDER_ID,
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
