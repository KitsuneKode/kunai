/**
 * Kaizoku — independent Re:ANIME / FlixCloud anime backend (`api.kaizoku.site`).
 *
 * `itasha.live` and `kaizoku.site` share this API; only this single adapter is
 * shipped. Streams are standard AES-128 HLS proxied through
 * `oppai.raildock.dev`, keeping the master playlist whole so multi-audio
 * renditions (`jpn`/`eng`) stay selectable in mpv alongside soft subtitles and
 * `intro`/`outro` skip timings.
 *
 * `api.kaizoku.site` may be sinkholed by ISP DNS (Kunai's DoH resolves it via
 * `context.fetch`) and occasionally resets TLS connections, so API requests
 * perform short abortable retries on transient resets/timeouts/5xx.
 */
import { combineAbortSignals, createResolveTrace, type CoreProviderModule } from "@kunai/core";
import type {
  CachePolicy,
  ProviderResolveInput,
  ProviderResolveResult,
  ProviderRuntimeContext,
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
import { isCloudflareBlockBody } from "../shared/curl-impersonate";
import {
  detectHlsMasterDynamicRange,
  parseHlsMasterAudioRenditions,
  parseHlsMasterMaxHeight,
} from "../shared/hls-ladder";
import { isJsonNumber, isJsonObject, isJsonString } from "../shared/json-value";
import { selectProviderEpisodeNumber } from "../shared/provider-episode-number";
import { verifyCandidateStream } from "../shared/resolve-gate";
import { createExhaustedResult, emitTraceEvent } from "../shared/resolve-helpers";
import {
  createSourceCandidateFromStream,
  createStreamId,
  createVariantCandidateFromStream,
} from "../shared/source-inventory";
import { selectReadyStream } from "../shared/startup-selection";
import { inferSubtitleFormat, normalizeIsoLanguageCode } from "../shared/subtitle-helpers";
import { CHROME_137_USER_AGENT } from "../shared/user-agent";
import { KAIZOKU_PROVIDER_ID, kaizokuManifest } from "./manifest";

export { KAIZOKU_PROVIDER_ID };

const API_BASE = "https://api.kaizoku.site";
const SITE_ORIGIN = "https://itasha.live";
const API_TIMEOUT_MS = 7_500;
const MASTER_TIMEOUT_MS = 4_000;
const MAX_API_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 250;

const API_HEADERS = {
  "Content-Type": "application/json",
  Accept: "application/json",
  Origin: SITE_ORIGIN,
  Referer: `${SITE_ORIGIN}/`,
  "User-Agent": CHROME_137_USER_AGENT,
} as const;

const STREAM_HEADERS = {
  Origin: SITE_ORIGIN,
  Referer: `${SITE_ORIGIN}/`,
  "User-Agent": CHROME_137_USER_AGENT,
} as const;

export interface KaizokuSource {
  readonly url: string;
  readonly isM3U8: boolean;
  readonly quality?: string;
  readonly type?: string;
}

export interface KaizokuSubtitle {
  readonly url: string;
  readonly language?: string;
  readonly label?: string;
  readonly isDefault?: boolean;
}

export interface KaizokuTimingSegment {
  readonly start: number;
  readonly end: number;
}

export interface KaizokuResolvePayload {
  readonly alias?: string;
  readonly sources: readonly KaizokuSource[];
  readonly subtitles: readonly KaizokuSubtitle[];
  readonly intro?: KaizokuTimingSegment;
  readonly outro?: KaizokuTimingSegment;
  readonly hasSub: boolean | null;
  readonly hasDub: boolean | null;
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

function parseTimingSegment<T>(value: T): KaizokuTimingSegment | undefined {
  if (!isJsonObject(value)) return undefined;
  if (!isJsonNumber(value.start) || !isJsonNumber(value.end)) return undefined;
  if (value.end <= value.start) return undefined;
  return { start: value.start, end: value.end };
}

export function resolveKaizokuAnilistId(title: TitleIdentity): string | null {
  const explicit = title.externalIds?.anilistId ?? title.anilistId;
  if (explicit && /^[1-9]\d*$/.test(explicit.trim())) return explicit.trim();
  const prefixed = /^anilist:([1-9]\d*)$/.exec(title.id.trim());
  return prefixed?.[1] ?? null;
}

/**
 * Parse a `POST /api/streams/anime/sources/{anilistId}/resolve` response body.
 * Returns `null` on schema drift or malformed envelope so callers fail closed
 * as `parse-failed` rather than returning bogus candidates.
 */
export function parseKaizokuResolvePayload<T>(raw: T): KaizokuResolvePayload | null {
  if (!isJsonObject(raw) || raw.success !== true || !isJsonObject(raw.data)) return null;
  const data = raw.data;
  if (!Array.isArray(data.sources)) return null;

  const sources: KaizokuSource[] = [];
  for (const entry of data.sources) {
    if (!isJsonObject(entry)) continue;
    const url = safeHttpsUrl(entry.url);
    if (!url) continue;
    const type = isJsonString(entry.type) ? entry.type.trim().toLowerCase() : undefined;
    const isM3U8 = entry.isM3U8 === true || type === "hls" || /\.m3u8(?:[?#]|$)/i.test(url);
    sources.push({
      url,
      isM3U8,
      quality: isJsonString(entry.quality) ? entry.quality.trim() : undefined,
      type,
    });
  }

  const subtitles: KaizokuSubtitle[] = [];
  const seenSubUrls = new Set<string>();
  if (Array.isArray(data.subtitles)) {
    for (const track of data.subtitles) {
      if (!isJsonObject(track)) continue;
      const url = safeHttpsUrl(track.url);
      if (!url || seenSubUrls.has(url)) continue;
      seenSubUrls.add(url);
      const rawLang = isJsonString(track.lang) ? track.lang.trim() : undefined;
      const rawLabel = isJsonString(track.label) ? track.label.trim() : undefined;
      const normalized =
        rawLang && rawLang.toLowerCase() !== "unknown"
          ? normalizeIsoLanguageCode(rawLang)
          : undefined;
      const labelLang =
        !normalized && rawLabel && rawLabel.toLowerCase() !== "unknown"
          ? normalizeIsoLanguageCode(rawLabel)
          : undefined;
      subtitles.push({
        url,
        language: normalized ?? labelLang,
        label: rawLabel && rawLabel.toLowerCase() !== "unknown" ? rawLabel : rawLang,
        isDefault: track.isDefault === true ? true : undefined,
      });
    }
  }

  return {
    alias: isJsonString(raw.alias) ? raw.alias.trim() : undefined,
    sources,
    subtitles,
    intro: parseTimingSegment(data.intro),
    outro: parseTimingSegment(data.outro),
    hasSub: typeof data.hasSub === "boolean" ? data.hasSub : null,
    hasDub: typeof data.hasDub === "boolean" ? data.hasDub : null,
  };
}

let retrySleepImpl: (ms: number, signal?: AbortSignal) => Promise<void> = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(
        signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError"),
      );
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(
        signal?.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError"),
      );
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

export function setKaizokuRetrySleepForTest(
  fn: ((ms: number, signal?: AbortSignal) => Promise<void>) | null,
): void {
  retrySleepImpl =
    fn ??
    ((ms, signal) =>
      new Promise((resolve, reject) => {
        if (signal?.aborted) {
          reject(
            signal.reason instanceof Error
              ? signal.reason
              : new DOMException("Aborted", "AbortError"),
          );
          return;
        }
        const timer = setTimeout(() => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        }, ms);
        const onAbort = () => {
          clearTimeout(timer);
          reject(
            signal?.reason instanceof Error
              ? signal.reason
              : new DOMException("Aborted", "AbortError"),
          );
        };
        signal?.addEventListener("abort", onAbort, { once: true });
      }));
}

async function fetchKaizokuAudio(input: {
  readonly anilistId: string;
  readonly episode: number;
  readonly audio: "sub" | "dub";
  readonly context: ProviderRuntimeContext;
}): Promise<KaizokuResolvePayload | null> {
  const url = `${API_BASE}/api/streams/anime/sources/${encodeURIComponent(input.anilistId)}/resolve?sourceResponse=json`;
  const requester = input.context.fetch?.fetch.bind(input.context.fetch) ?? fetch;
  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_API_ATTEMPTS; attempt += 1) {
    if (input.context.signal?.aborted) {
      throw input.context.signal.reason instanceof Error
        ? input.context.signal.reason
        : new DOMException("Aborted", "AbortError");
    }
    const timeout = AbortSignal.timeout(API_TIMEOUT_MS);
    const signal = input.context.signal
      ? combineAbortSignals([input.context.signal, timeout])
      : timeout;
    try {
      const response = await requester(url, {
        method: "POST",
        headers: API_HEADERS,
        body: JSON.stringify({ episode: input.episode, audio: input.audio }),
        signal,
      });
      const text = await response.text();
      if (isCloudflareBlockBody(text)) {
        throw new ProviderHttpError({
          providerId: KAIZOKU_PROVIDER_ID,
          stage: "resolve",
          status: response.status || 403,
          code: "blocked",
          message: "Kaizoku API returned a Cloudflare challenge page",
          retryable: true,
        });
      }
      if (response.status === 404 || response.status === 410) return null;
      if (response.status >= 500 && attempt < MAX_API_ATTEMPTS) {
        lastError = providerHttpErrorForStatus({
          status: response.status,
          message: `Kaizoku API returned HTTP ${response.status}`,
          providerId: KAIZOKU_PROVIDER_ID,
          stage: "resolve",
        });
        await retrySleepImpl(RETRY_BASE_DELAY_MS * attempt, input.context.signal);
        continue;
      }
      if (!response.ok) {
        throw providerHttpErrorForStatus({
          status: response.status,
          message: `Kaizoku API returned HTTP ${response.status}`,
          providerId: KAIZOKU_PROVIDER_ID,
          stage: "resolve",
        });
      }
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        throw new ProviderHttpError({
          providerId: KAIZOKU_PROVIDER_ID,
          stage: "resolve",
          code: "parse-failed",
          message: "Kaizoku API returned invalid JSON",
          retryable: false,
        });
      }
      if (isJsonObject(json) && json.success === false) return null;
      const parsed = parseKaizokuResolvePayload(json);
      if (!parsed) {
        throw new ProviderHttpError({
          providerId: KAIZOKU_PROVIDER_ID,
          stage: "resolve",
          code: "parse-failed",
          message: "Kaizoku API returned an unexpected response shape",
          retryable: false,
        });
      }
      return parsed;
    } catch (error) {
      if (input.context.signal?.aborted) throw error;
      if (
        error instanceof ProviderHttpError &&
        (error.code === "blocked" ||
          error.code === "parse-failed" ||
          error.status === 400 ||
          error.status === 401 ||
          error.status === 403)
      ) {
        throw error;
      }
      lastError = error;
      if (attempt < MAX_API_ATTEMPTS) {
        await retrySleepImpl(RETRY_BASE_DELAY_MS * attempt, input.context.signal);
        continue;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Kaizoku API request failed");
}

async function fetchMasterPlaylist(
  context: ProviderRuntimeContext,
  url: string,
): Promise<string | null> {
  const requester = context.fetch?.probeFetch ?? context.fetch?.fetch;
  const bound = requester ? requester.bind(context.fetch) : fetch;
  const timeout = AbortSignal.timeout(MASTER_TIMEOUT_MS);
  const signal = context.signal ? combineAbortSignals([context.signal, timeout]) : timeout;
  try {
    const response = await bound(url, {
      headers: { ...STREAM_HEADERS, Accept: "application/vnd.apple.mpegurl,*/*" },
      signal,
    });
    if (!response.ok) return null;
    const body = await response.text();
    return body.trimStart().startsWith("#EXTM3U") ? body : null;
  } catch {
    return null;
  }
}

export const kaizokuProviderModule: CoreProviderModule = {
  providerId: KAIZOKU_PROVIDER_ID,
  manifest: kaizokuManifest,
  async resolve(input: ProviderResolveInput, context: ProviderRuntimeContext) {
    const startedAt = context.now();
    const events: ProviderTraceEvent[] = [];
    const cachePolicy: CachePolicy = kaizokuManifest.cachePolicy;

    const fail = (code: ResolveErrorCode, message: string, retryable = false) =>
      createExhaustedResult(
        input,
        context,
        KAIZOKU_PROVIDER_ID,
        { code, message, retryable },
        { cachePolicy, events, startedAt },
      );

    if (input.mediaKind !== "anime") {
      return fail("unsupported-title", "Kaizoku resolver only supports anime");
    }
    if (!input.allowedRuntimes.includes("direct-http")) {
      return fail("runtime-missing", "Kaizoku resolver requires direct-http runtime");
    }
    const anilistId = resolveKaizokuAnilistId(input.title);
    if (!anilistId) {
      return fail("unsupported-title", "Kaizoku resolver requires a numeric AniList ID");
    }

    const episodeNumber = selectProviderEpisodeNumber(input.episode);
    const requestedAudio = resolveAnimeAudioIntent(
      input.preferredAudioLanguage ?? input.preferredPresentation ?? "original",
    ).catalogMode;

    emitTraceEvent(events, context, {
      type: "provider:start",
      providerId: KAIZOKU_PROVIDER_ID,
      message: `Started Kaizoku resolution for AniList ${anilistId} ep ${episodeNumber} (${requestedAudio})`,
    });

    let payload: KaizokuResolvePayload | null;
    let resolvedAudio: "sub" | "dub" = requestedAudio;
    try {
      payload = await fetchKaizokuAudio({
        anilistId,
        episode: episodeNumber,
        audio: requestedAudio,
        context,
      });
      if ((!payload || payload.sources.length === 0) && requestedAudio === "dub") {
        resolvedAudio = "sub";
        payload = await fetchKaizokuAudio({
          anilistId,
          episode: episodeNumber,
          audio: "sub",
          context,
        });
      }
    } catch (error) {
      if (context.signal?.aborted) {
        return fail("cancelled", "Kaizoku resolution was cancelled");
      }
      if (error instanceof ProviderHttpError) {
        return fail(error.code, error.message, error.retryable);
      }
      return fail(
        "network-error",
        error instanceof Error ? error.message : "Kaizoku API request failed",
        true,
      );
    }

    if (!payload || payload.sources.length === 0) {
      return fail(
        "not-found",
        `Kaizoku has no playable stream for AniList ${anilistId} episode ${episodeNumber}`,
        false,
      );
    }

    const availableModes: ("sub" | "dub")[] = [];
    if (payload.hasSub === true || resolvedAudio === "sub") availableModes.push("sub");
    if (payload.hasDub === true || resolvedAudio === "dub") availableModes.push("dub");
    if (availableModes.length > 0) {
      emitTraceEvent(events, context, {
        type: "inventory:audio-modes",
        providerId: KAIZOKU_PROVIDER_ID,
        message: `Kaizoku exposes ${availableModes.join(" and ")} audio modes`,
        attributes: { modes: availableModes.join(",") },
      });
    }

    const primarySource = payload.sources.find((s) => s.isM3U8) ?? payload.sources[0];
    if (!primarySource) {
      return fail("not-found", "Kaizoku returned no usable stream URL");
    }

    const master = primarySource.isM3U8
      ? await fetchMasterPlaylist(context, primarySource.url)
      : null;
    if (context.signal?.aborted) {
      return fail("cancelled", "Kaizoku resolution was cancelled");
    }

    const renditions = master ? parseHlsMasterAudioRenditions(master) : [];
    const hasEnglishRendition = renditions.some((track) => /^en/i.test(track.language ?? ""));
    if (resolvedAudio === "dub" && renditions.length > 0 && !hasEnglishRendition) {
      resolvedAudio = "sub";
    }
    if (resolvedAudio !== requestedAudio) {
      emitTraceEvent(events, context, {
        type: "audio:fallback",
        providerId: KAIZOKU_PROVIDER_ID,
        message: `Requested ${requestedAudio} audio was unavailable; resolved ${resolvedAudio}`,
        attributes: { requested: requestedAudio, resolved: resolvedAudio },
      });
    }

    const sourceId = `source:${KAIZOKU_PROVIDER_ID}:${payload.alias || "re"}:${resolvedAudio}`;
    const maxHeight = master ? parseHlsMasterMaxHeight(master) : undefined;
    const dynamicRange = master ? detectHlsMasterDynamicRange(master) : undefined;
    const qualityHeight =
      maxHeight ??
      (/(\d{3,4})p/i.exec(primarySource.quality ?? "")?.[1]
        ? Number.parseInt(/(\d{3,4})p/i.exec(primarySource.quality ?? "")?.[1] ?? "0", 10)
        : undefined);
    const qualityLabel = qualityHeight ? `${qualityHeight}p` : "auto";

    const subtitles: SubtitleCandidate[] = payload.subtitles.map((track) => ({
      id: `subtitle:${KAIZOKU_PROVIDER_ID}:${Bun.hash(track.url).toString(36)}`,
      providerId: KAIZOKU_PROVIDER_ID,
      sourceId,
      url: track.url,
      language: track.language,
      label: track.label ?? track.language ?? "Subtitle",
      format: inferSubtitleFormat(track.url),
      source: "provider",
      confidence: 0.9,
      cachePolicy: { ...cachePolicy, ttlClass: "subtitle-list" },
    }));
    const subtitleLanguages = [
      ...new Set(
        subtitles.map((track) => track.language).filter((lang): lang is string => Boolean(lang)),
      ),
    ];

    const stream: StreamCandidate = {
      id: createStreamId(KAIZOKU_PROVIDER_ID, [
        anilistId,
        episodeNumber,
        resolvedAudio,
        primarySource.url,
      ]),
      providerId: KAIZOKU_PROVIDER_ID,
      sourceId,
      url: primarySource.url,
      protocol: primarySource.isM3U8 ? "hls" : "mp4",
      container: primarySource.isM3U8 ? "m3u8" : "mp4",
      headers: { ...STREAM_HEADERS },
      qualityLabel,
      qualityRank: qualityHeight ?? 0,
      dynamicRange,
      presentation: resolvedAudio,
      audioLanguages: [resolvedAudio === "dub" ? "en" : "ja"],
      flavorLabel: resolvedAudio === "dub" ? "Dub" : "Sub",
      serverName: "Kaizoku (Re:ANIME)",
      subtitleDelivery: subtitles.length > 0 ? "external" : undefined,
      subtitleLanguages: subtitleLanguages.length > 0 ? subtitleLanguages : undefined,
      confidence: 0.9,
      cachePolicy,
      metadata: {
        sourceDetail: formatAnimeSourceDetail({
          audio: resolvedAudio,
          subtitleMode: subtitles.length > 0 ? "soft" : "unknown",
        }),
        ...(payload.alias ? { alias: payload.alias } : null),
        ...(payload.intro ? { intro: payload.intro } : null),
        ...(payload.outro ? { outro: payload.outro } : null),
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
    });
    if (context.signal?.aborted) {
      return fail("cancelled", "Kaizoku resolve-gate probe was cancelled");
    }
    if (!verdict.accepted) {
      return fail("not-found", `Kaizoku selected stream is unreachable (${verdict.reason})`, true);
    }

    const sources: ProviderSourceCandidate[] = [
      createSourceCandidateFromStream({
        providerId: KAIZOKU_PROVIDER_ID,
        stream,
        label: `Kaizoku · ${formatAnimeSourceDetail({
          audio: resolvedAudio,
          subtitleMode: subtitles.length > 0 ? "soft" : "unknown",
        })}`,
        selected: true,
        cachePolicy,
      }),
    ];
    const variants: ProviderVariantCandidate[] = [
      createVariantCandidateFromStream({ providerId: KAIZOKU_PROVIDER_ID, stream, subtitles }),
    ];

    emitTraceEvent(events, context, {
      type: "provider:success",
      providerId: KAIZOKU_PROVIDER_ID,
      message: `Resolved Kaizoku stream for AniList ${anilistId} episode ${episodeNumber}`,
    });

    const resolved: ProviderResolveResult = {
      status: "resolved",
      providerId: KAIZOKU_PROVIDER_ID,
      selectedStreamId: selection.selected.id,
      selectionDecision: selection.decision,
      streamReachabilityVerified: verdict.verified ? true : undefined,
      sources,
      streams: [stream],
      variants,
      subtitles,
      failures: [],
      release: input.episode?.release,
      externalIds: { anilistId },
      cachePolicy,
      trace: createResolveTrace({
        title: input.title,
        episode: input.episode,
        providerId: KAIZOKU_PROVIDER_ID,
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
