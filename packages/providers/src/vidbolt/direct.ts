import type { CoreProviderModule } from "@kunai/core";
import {
  httpStatusIsRetryable,
  httpStatusToResolveErrorCode,
  ProviderHttpError,
  type ProviderResolveInput,
  type ProviderRuntimeContext,
} from "@kunai/types";

import { providerFetch } from "../runtime/fetch";
import { resolveTmdbCatalogId } from "../shared/catalog-id";
import { directStreamFetchSignal } from "../shared/direct-stream-source";
import {
  masterVariantsNeedSeparateAudio,
  parseHlsMasterMaxHeight,
  parseHlsMasterRenditions,
  parseHlsMasterVariants,
} from "../shared/hls-ladder";
import { readJsonObjectBody } from "../shared/json-body";
import {
  resolveMultiSourceProvider,
  type MultiSourceEmptySourceInput,
  type MultiSourceResolvePayload,
  type MultiSourceStreamInput,
  type MultiSourceSubtitleInput,
} from "../shared/multi-source-resolver";
import { normalizeIsoLanguageCode } from "../shared/subtitle-helpers";
import { CHROME_137_USER_AGENT } from "../shared/user-agent";
import { VIDBOLT_PROVIDER_ID, vidboltManifest } from "./manifest";

export { VIDBOLT_PROVIDER_ID };

const VIDBOLT_API_BASE = "https://vidbolt.pro/api";
const VIDBOLT_ORIGIN = "https://vidbolt.pro";
const USER_AGENT = CHROME_137_USER_AGENT;
const FETCH_TIMEOUT_MS = 20_000;
const EMBED_TOKEN_TIMEOUT_MS = 6_000;
const MAX_SERVER_STEPS = 8;
const MAX_PLAYABLE_SERVERS = 2;

type VidboltStreamHeaders = NonNullable<MultiSourceStreamInput["headers"]>;

async function fetchVidboltEmbedToken(
  referer: string,
  context: ProviderRuntimeContext,
): Promise<string | undefined> {
  try {
    const response = await providerFetch(context, referer, {
      headers: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "User-Agent": USER_AGENT,
      },
      signal: directStreamFetchSignal(context.signal, EMBED_TOKEN_TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return undefined;
    }
    const html = await response.text();
    const match = /\bwindow\.__vbTok\s*=\s*["']([^"']{8,256})["']/.exec(html);
    return match?.[1] || undefined;
  } catch {
    return undefined;
  }
}

async function fetchVidboltResolveStep(
  context: ProviderRuntimeContext,
  url: string,
  referer: string,
  token: string | undefined,
): Promise<VidboltResolveResponse | null> {
  const response = await providerFetch(context, url, {
    headers: {
      Accept: "application/json",
      Referer: referer,
      "Sec-Fetch-Dest": "empty",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Site": "same-origin",
      "User-Agent": USER_AGENT,
      ...(token ? { "x-vb-token": token } : null),
    },
    signal: directStreamFetchSignal(context.signal, FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    const status = response.status;
    await response.body?.cancel().catch(() => undefined);
    throw new ProviderHttpError({
      providerId: VIDBOLT_PROVIDER_ID,
      stage: "api",
      status,
      message: `VidBolt API returned HTTP ${status}`,
      code: status === 410 ? "not-found" : httpStatusToResolveErrorCode(status),
      retryable: httpStatusIsRetryable(status),
    });
  }
  return readJsonObjectBody<VidboltResolveResponse>(response);
}

interface VidboltSourceEntry {
  readonly url?: string;
  readonly kind?: string;
  readonly quality?: string;
  readonly language?: string;
  readonly master?: string;
}

interface VidboltSubtitleEntry {
  readonly url?: string;
  readonly label?: string;
  readonly lang?: string;
}

interface VidboltResolveResponse {
  readonly stream?: {
    readonly server?: string;
    readonly sources?: readonly VidboltSourceEntry[];
    readonly subtitles?: readonly VidboltSubtitleEntry[];
    readonly thumbnails?: string;
  } | null;
}

export const vidboltProviderModule: CoreProviderModule = {
  providerId: VIDBOLT_PROVIDER_ID,
  manifest: vidboltManifest,
  resolve: resolveVidboltDirect,
};

export function resolveVidboltDirect(input: ProviderResolveInput, context: ProviderRuntimeContext) {
  return resolveMultiSourceProvider({
    providerId: VIDBOLT_PROVIDER_ID,
    label: "VidBolt",
    input,
    context,
    supportedMediaKinds: ["movie", "series"],
    unsupportedMessage: "VidBolt only supports movie and series content",
    traceMessage: "Resolved VidBolt multi-server direct stream",
    fetchPayload: () => fetchVidboltPayload(input, context),
  });
}

function vidboltApiUrl(
  input: ProviderResolveInput,
  tmdbId: number,
  excluded: readonly string[],
): string {
  const params = new URLSearchParams();
  if (input.mediaKind === "movie") {
    params.set("type", "movie");
    params.set("id", String(tmdbId));
  } else {
    params.set("type", "tv");
    params.set("id", String(tmdbId));
    params.set("season", String(input.episode?.season ?? 1));
    params.set("episode", String(input.episode?.episode ?? 1));
  }
  if (excluded.length > 0) params.set("exclude", excluded.join(","));
  return `${VIDBOLT_API_BASE}/resolve?${params.toString()}`;
}

function streamHeaders(): VidboltStreamHeaders {
  return {
    Accept: "*/*",
    Origin: VIDBOLT_ORIGIN,
    Referer: `${VIDBOLT_ORIGIN}/`,
    "User-Agent": USER_AGENT,
  };
}

async function fetchVidboltPayload(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
): Promise<MultiSourceResolvePayload | null> {
  const tmdbId = resolveTmdbCatalogId(input.title);
  if (tmdbId === null) return null;
  const streams: MultiSourceStreamInput[] = [];
  const subtitles: MultiSourceSubtitleInput[] = [];
  const emptySources: MultiSourceEmptySourceInput[] = [];
  const excluded: string[] = [];
  const headers = streamHeaders();
  const referer = refererFor(input, tmdbId);
  const token = await fetchVidboltEmbedToken(referer, context);
  let playableServers = 0;

  for (let step = 0; step < MAX_SERVER_STEPS; step += 1) {
    if (context.signal?.aborted) break;
    const body = await fetchVidboltResolveStep(
      context,
      vidboltApiUrl(input, tmdbId, excluded),
      referer,
      token,
    );
    const stream = body?.stream;
    const server = stream?.server?.trim();
    if (!stream || !server) break;
    if (excluded.includes(server)) break;
    excluded.push(server);

    const before = streams.length;
    for (const source of stream.sources ?? []) {
      collectVidboltSource(server, source, headers, streams, subtitles);
    }
    for (const subtitle of stream.subtitles ?? []) {
      if (!subtitle.url) continue;
      subtitles.push({
        sourceKey: server,
        url: subtitle.url,
        language: normalizeIsoLanguageCode(subtitle.lang ?? subtitle.label) ?? subtitle.lang,
        label: subtitle.label ?? subtitle.lang,
        type: subtitle.url,
      });
    }
    if (streams.length === before) {
      emptySources.push({
        sourceKey: server,
        label: server,
        host: hostOf(stream.sources?.[0]?.url),
      });
    } else {
      playableServers += 1;
      if (playableServers >= MAX_PLAYABLE_SERVERS) break;
    }
  }

  return streams.length > 0 || emptySources.length > 0
    ? { streams, subtitles, emptySources }
    : null;
}

function refererFor(input: ProviderResolveInput, tmdbId: number): string {
  if (input.mediaKind === "movie") return `${VIDBOLT_ORIGIN}/embed/movie/${tmdbId}`;
  return `${VIDBOLT_ORIGIN}/embed/tv/${tmdbId}/${input.episode?.season ?? 1}/${input.episode?.episode ?? 1}`;
}

function collectVidboltSource(
  server: string,
  source: VidboltSourceEntry,
  headers: VidboltStreamHeaders,
  streams: MultiSourceStreamInput[],
  subtitles: MultiSourceSubtitleInput[],
): void {
  if (!source.url) return;
  const declaredLanguage = normalizeIsoLanguageCode(source.language) ?? undefined;
  const master = source.master?.trim();
  const renditions = master ? parseHlsMasterRenditions(master, source.url) : undefined;
  const audioLanguages = [
    ...new Set([
      ...(declaredLanguage ? [declaredLanguage] : []),
      ...(renditions?.audioLanguages ?? []),
    ]),
  ];
  if (master) {
    for (const track of renditions?.subtitleTracks ?? []) {
      subtitles.push({
        sourceKey: server,
        url: track.url,
        language: track.language,
        label: track.label,
        type: "vtt",
      });
    }
  }

  const push = (
    url: string,
    qualityHint?: string,
    protocol?: MultiSourceStreamInput["protocol"],
  ) => {
    streams.push({
      sourceKey: server,
      sourceLabel: server,
      url,
      qualityHint: qualityHint ?? source.quality,
      protocol: protocol ?? (source.kind === "hls" ? "hls" : undefined),
      audioLanguages: audioLanguages.length > 0 ? audioLanguages : undefined,
      headers,
      subtitleDelivery: "external",
      metadata: { server },
    });
  };

  if (master && source.kind === "hls") {
    if (masterVariantsNeedSeparateAudio(master)) {
      // These variants are video-only: shipping one loses the audio rendition.
      // The master stays the playable row, ranked by the declared ceiling.
      const maxHeight = parseHlsMasterMaxHeight(master);
      push(source.url, maxHeight ? `${maxHeight}p` : source.quality, "hls");
      return;
    }
    const variants = parseHlsMasterVariants(master, source.url);
    if (variants.length > 0) {
      for (const variant of variants) push(variant.url, variant.qualityLabel, "hls");
      return;
    }
  }
  push(source.url, source.quality);
}

function hostOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
}
