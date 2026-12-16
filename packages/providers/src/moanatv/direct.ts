import type { CoreProviderModule } from "@kunai/core";
import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { resolveTmdbCatalogId } from "../shared/catalog-id";
import { expandHlsMasterInventory, isHlsDeadHostStatus } from "../shared/hls-ladder";
import { readJsonObjectBody } from "../shared/json-body";
import {
  resolveMultiSourceProvider,
  type MultiSourceEmptySourceInput,
  type MultiSourceResolvePayload,
  type MultiSourceStreamInput,
  type MultiSourceSubtitleInput,
} from "../shared/multi-source-resolver";
import { createDirectProviderResponseFetch } from "../shared/provider-json-fetch";
import { hasResolvableSeriesCoordinates } from "../shared/series-coordinates";
import { normalizeIsoLanguageCode } from "../shared/subtitle-helpers";
import { CHROME_124_USER_AGENT } from "../shared/user-agent";
import { fetchVdrkSubtitles } from "../shared/vdrk-subtitles";
import { MOANATV_PROVIDER_ID, moanatvManifest } from "./manifest";

export { MOANATV_PROVIDER_ID };

const SITE = "https://moanatv.live";
const STREAM_HEADERS: Record<string, string> = {
  "User-Agent": CHROME_124_USER_AGENT,
  Referer: `${SITE}/`,
  Origin: SITE,
};
const API_HEADERS: Record<string, string> = {
  ...STREAM_HEADERS,
  Accept: "application/json",
};

const apiFetch = createDirectProviderResponseFetch(MOANATV_PROVIDER_ID, "MoanaTV", 3_500);
const HLS_EXPAND_TIMEOUT_MS = 2_500;
const MAX_PARALLEL_SERVERS = 3;

/**
 * Curated fast servers verified live for 4K HDR10, 4K H.264, multi-audio, and
 * external subtitle coverage. Listed in speed/quality priority order.
 */
export const MOANATV_PRIORITY_SERVERS: readonly {
  readonly id: string;
  readonly key: string;
  readonly label: string;
}[] = [
  { id: "i7My6U", key: "hange-4k", label: "Hange 4K" },
  { id: "SbSj3c", key: "pieck-4k", label: "Pieck 4K" },
  { id: "KHJIBw", key: "kenny", label: "Kenny" },
  { id: "tpClz3", key: "porco", label: "Porco" },
  { id: "ufebLW", key: "historia", label: "Historia" },
  { id: "UMYmXX", key: "annie-multi", label: "Annie Multi" },
];

interface MoanaListResponse {
  readonly servers?: Record<string, string>;
  readonly down?: readonly string[];
}

interface MoanaServerSource {
  readonly url?: string;
  readonly proxyUrl?: string;
  readonly quality?: string;
  readonly type?: string;
}

interface MoanaServerSubtitle {
  readonly url?: string;
  readonly file?: string;
  readonly language?: string;
  readonly lang?: string;
  readonly label?: string;
}

interface MoanaServerResponse {
  readonly sources?: readonly MoanaServerSource[];
  readonly subtitles?: readonly MoanaServerSubtitle[];
}

interface MoanaRivestreamResponse {
  readonly data?: {
    readonly sources?: readonly {
      readonly url?: string;
      readonly quality?: string;
      readonly source?: string;
      readonly format?: string;
    }[];
    readonly captions?: readonly {
      readonly file?: string;
      readonly label?: string;
      readonly language?: string;
    }[];
  };
}

function toAbsoluteUrl(raw: string | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/")) return `${SITE}${trimmed}`;
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) return trimmed;
  return null;
}

function unwrapValhallaProxy(raw: string): string {
  try {
    const parsed = new URL(raw);
    if (parsed.hostname !== "proxy.valhallastream.com") return raw;
    return (
      parsed.searchParams.get("url") ||
      parsed.searchParams.get("url1") ||
      parsed.searchParams.get("destination") ||
      raw
    );
  } catch {
    return raw;
  }
}

function hlsExpandSignal(parent: AbortSignal | undefined): AbortSignal {
  const timeout = AbortSignal.timeout(HLS_EXPAND_TIMEOUT_MS);
  return parent ? AbortSignal.any([parent, timeout]) : timeout;
}

async function expandServerSources(input: {
  readonly sourceKey: string;
  readonly sourceLabel: string;
  readonly sources: readonly MoanaServerSource[];
  readonly subtitles: readonly MoanaServerSubtitle[];
  readonly context: ProviderRuntimeContext;
}): Promise<{
  readonly streams: MultiSourceStreamInput[];
  readonly subtitles: MultiSourceSubtitleInput[];
}> {
  const streams: MultiSourceStreamInput[] = [];
  const subtitles: MultiSourceSubtitleInput[] = [];

  for (const sub of input.subtitles) {
    const url = toAbsoluteUrl(sub.url ?? sub.file);
    if (!url) continue;
    subtitles.push({
      sourceKey: input.sourceKey,
      url,
      language: sub.lang ?? sub.language,
      label: sub.language ?? sub.label,
    });
  }

  const fetchImpl = input.context.fetch?.fetch.bind(input.context.fetch) ?? fetch;
  for (const src of input.sources.slice(0, 4)) {
    const url = toAbsoluteUrl(src.url ?? src.proxyUrl);
    if (!url) continue;
    const isHlsCandidate = src.type === "hls" || url.includes(".m3u8") || url.includes("/api/v/p/");
    if (isHlsCandidate) {
      const inventory = await expandHlsMasterInventory({
        fetch: fetchImpl,
        resolvesLocally: input.context.fetch?.resolvesLocally,
        masterUrl: url,
        headers: STREAM_HEADERS,
        signal: hlsExpandSignal(input.context.signal),
      });
      if (isHlsDeadHostStatus(inventory.probe.httpStatus)) continue;
      if (inventory.isHls && inventory.variants.length > 0) {
        for (const track of inventory.subtitleTracks) {
          subtitles.push({
            sourceKey: input.sourceKey,
            url: track.url,
            language: track.language,
            label: track.label,
          });
        }
        const audioLanguages = inventory.audioLanguages.length
          ? inventory.audioLanguages
          : undefined;
        for (const variant of inventory.variants) {
          const qualityHint =
            variant.qualityLabel !== "auto"
              ? variant.qualityLabel
              : variant.qualityRank > 0
                ? `${variant.qualityRank}p`
                : undefined;
          streams.push({
            sourceKey: input.sourceKey,
            sourceLabel: input.sourceLabel,
            url: variant.url,
            protocol: "hls",
            qualityHint,
            audioLanguages,
            headers: STREAM_HEADERS,
            subtitleDelivery:
              subtitles.length > 0 || inventory.subtitleTracks.length > 0 ? "external" : undefined,
          });
        }
        continue;
      }
    }
    streams.push({
      sourceKey: input.sourceKey,
      sourceLabel: input.sourceLabel,
      url,
      protocol: src.type === "mp4" ? "mp4" : "hls",
      qualityHint: src.quality && src.quality !== "auto" ? src.quality : undefined,
      headers: STREAM_HEADERS,
      subtitleDelivery: subtitles.length > 0 ? "external" : undefined,
    });
  }

  return { streams, subtitles };
}

async function fetchCitadelFallback(input: {
  readonly mediaKind: "movie" | "series";
  readonly tmdbId: string;
  readonly season?: number;
  readonly episode?: number;
  readonly context: ProviderRuntimeContext;
}): Promise<{
  readonly streams: MultiSourceStreamInput[];
  readonly subtitles: MultiSourceSubtitleInput[];
}> {
  const params = new URLSearchParams({ id: input.tmdbId });
  if (input.mediaKind === "series") {
    params.set("season", String(input.season ?? 1));
    params.set("episode", String(input.episode ?? 1));
  }
  const response = await apiFetch(
    input.context,
    `${SITE}/api/rivestream?${params}`,
    "citadel fallback",
    { headers: API_HEADERS },
  );
  if (!response.ok) return { streams: [], subtitles: [] };
  const body = await readJsonObjectBody<MoanaRivestreamResponse>(response);
  const rawSources = body?.data?.sources;
  if (!Array.isArray(rawSources) || rawSources.length === 0) {
    return { streams: [], subtitles: [] };
  }
  const subtitles: MultiSourceSubtitleInput[] = [];
  for (const cap of body?.data?.captions ?? []) {
    const rawUrl = toAbsoluteUrl(cap?.file);
    if (!rawUrl) continue;
    subtitles.push({
      sourceKey: "citadel",
      url: unwrapValhallaProxy(rawUrl),
      language: cap.language,
      label: cap.label ?? cap.language,
    });
  }
  const streams: MultiSourceStreamInput[] = [];
  for (const src of rawSources) {
    const rawUrl = toAbsoluteUrl(src?.url);
    if (!rawUrl) continue;
    const url = unwrapValhallaProxy(rawUrl);
    const qualityParts =
      typeof src.quality === "string"
        ? src.quality.split("|").map((part: string) => part.trim())
        : [];
    const parsedLang = qualityParts[1] ? normalizeIsoLanguageCode(qualityParts[1]) : undefined;
    streams.push({
      sourceKey: "citadel",
      sourceLabel: src.source?.trim() || "Citadel",
      url,
      protocol: src.format === "mp4" ? "mp4" : "hls",
      qualityHint: qualityParts[0] || undefined,
      audioLanguages: parsedLang ? [parsedLang] : undefined,
      headers: STREAM_HEADERS,
      subtitleDelivery: subtitles.length > 0 ? "external" : undefined,
    });
  }
  return { streams, subtitles };
}

async function fetchPayload(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
): Promise<MultiSourceResolvePayload | null> {
  if (input.mediaKind !== "movie" && input.mediaKind !== "series") return null;
  if (input.mediaKind === "series" && !hasResolvableSeriesCoordinates(input.episode)) return null;
  const tmdbId = resolveTmdbCatalogId(input.title);
  if (!tmdbId) return null;
  const tmdbIdStr = String(tmdbId);
  const season = input.mediaKind === "series" ? (input.episode?.season ?? 1) : 1;
  const episode = input.mediaKind === "series" ? (input.episode?.episode ?? 1) : 1;

  const params = new URLSearchParams({
    t: input.mediaKind === "series" ? "tv" : "movie",
    i: tmdbIdStr,
    se: String(season),
    ep: String(episode),
    ti: input.title.title || "",
  });

  const streams: MultiSourceStreamInput[] = [];
  const subtitles: MultiSourceSubtitleInput[] = [];
  const emptySources: MultiSourceEmptySourceInput[] = [];

  let listBody: MoanaListResponse | undefined;
  try {
    const listResponse = await apiFetch(context, `${SITE}/api/v/l?${params}`, "server list", {
      headers: API_HEADERS,
    });
    if (listResponse.ok) {
      listBody = (await readJsonObjectBody<MoanaListResponse>(listResponse)) ?? undefined;
    }
  } catch (error) {
    if (context.signal?.aborted) throw error;
  }

  const downSet = new Set(listBody?.down ?? []);
  const serversMap = listBody?.servers ?? {};
  const preferredKey = input.preferredSourceId?.startsWith(`source:${MOANATV_PROVIDER_ID}:`)
    ? input.preferredSourceId.slice(`source:${MOANATV_PROVIDER_ID}:`.length)
    : undefined;

  const orderedServers = [...MOANATV_PRIORITY_SERVERS].sort((a, b) => {
    if (preferredKey && a.key === preferredKey) return -1;
    if (preferredKey && b.key === preferredKey) return 1;
    return 0;
  });
  const selectedServers = orderedServers
    .filter((entry) => Boolean(serversMap[entry.id]) && !downSet.has(entry.id))
    .slice(0, MAX_PARALLEL_SERVERS);

  if (selectedServers.length > 0) {
    const results = await Promise.all(
      selectedServers.map(async (server) => {
        const token = serversMap[server.id];
        if (!token)
          return {
            server,
            streams: [] as MultiSourceStreamInput[],
            subtitles: [] as MultiSourceSubtitleInput[],
          };
        try {
          const response = await apiFetch(
            context,
            `${SITE}/api/v/${encodeURIComponent(token)}`,
            `server ${server.key}`,
            { headers: API_HEADERS },
          );
          if (!response.ok) {
            return {
              server,
              streams: [] as MultiSourceStreamInput[],
              subtitles: [] as MultiSourceSubtitleInput[],
            };
          }
          const payload = await readJsonObjectBody<MoanaServerResponse>(response);
          if (!payload?.sources?.length) {
            return {
              server,
              streams: [] as MultiSourceStreamInput[],
              subtitles: [] as MultiSourceSubtitleInput[],
            };
          }
          const expanded = await expandServerSources({
            sourceKey: server.key,
            sourceLabel: server.label,
            sources: payload.sources,
            subtitles: payload.subtitles ?? [],
            context,
          });
          return { server, ...expanded };
        } catch (error) {
          if (context.signal?.aborted) throw error;
          return {
            server,
            streams: [] as MultiSourceStreamInput[],
            subtitles: [] as MultiSourceSubtitleInput[],
          };
        }
      }),
    );

    for (const row of results) {
      if (row.streams.length > 0) {
        streams.push(...row.streams);
        subtitles.push(...row.subtitles);
      } else {
        emptySources.push({
          sourceKey: row.server.key,
          label: row.server.label,
          host: "moanatv.live",
        });
      }
    }
  }

  // Independent fallback when /api/v/l is rate-limited or all primary servers missed.
  if (streams.length === 0) {
    try {
      const citadel = await fetchCitadelFallback({
        mediaKind: input.mediaKind,
        tmdbId: tmdbIdStr,
        season,
        episode,
        context,
      });
      streams.push(...citadel.streams);
      subtitles.push(...citadel.subtitles);
    } catch (error) {
      if (context.signal?.aborted) throw error;
    }
  }

  if (streams.length === 0) return null;

  if (subtitles.length === 0) {
    const vdrk = await fetchVdrkSubtitles({
      mediaKind: input.mediaKind,
      tmdbId: tmdbIdStr,
      season,
      episode,
      context,
      timeoutMs: 1_000,
    });
    const fallbackSourceKey = streams[0]?.sourceKey ?? "moanatv";
    for (const track of vdrk) {
      subtitles.push({
        sourceKey: fallbackSourceKey,
        url: track.url,
        language: track.language,
        label: track.label,
      });
    }
  }

  return {
    streams,
    subtitles,
    emptySources,
    externalIds: { tmdbId: tmdbIdStr },
  };
}

export const moanatvProviderModule: CoreProviderModule = {
  providerId: MOANATV_PROVIDER_ID,
  manifest: moanatvManifest,
  resolve: (input, context) =>
    resolveMultiSourceProvider({
      providerId: MOANATV_PROVIDER_ID,
      label: "MoanaTV",
      input,
      context,
      supportedMediaKinds: ["movie", "series"],
      unsupportedMessage: "MoanaTV only supports movies and series",
      requireVerifiedStream: true,
      maxGateProbes: 4,
      fetchPayload: () => fetchPayload(input, context),
    }),
};
