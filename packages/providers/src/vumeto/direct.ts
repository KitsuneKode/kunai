import type { CoreProviderModule } from "@kunai/core";
import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { resolveTmdbCatalogId } from "../shared/catalog-id";
import { parseHlsMasterMaxHeight, parseHlsMasterRenditions } from "../shared/hls-ladder";
import {
  resolveMultiSourceProvider,
  type MultiSourceResolvePayload,
  type MultiSourceSubtitleInput,
} from "../shared/multi-source-resolver";
import {
  createDirectProviderResponseFetch,
  createProviderJsonFetch,
  withPlayerNetworkFallback,
} from "../shared/provider-json-fetch";
import { normalizeIsoLanguageCode, normalizeIsoLanguageList } from "../shared/subtitle-helpers";
import { CHROME_137_USER_AGENT } from "../shared/user-agent";
import { VUMETO_PROVIDER_ID, vumetoManifest } from "./manifest";

export { VUMETO_PROVIDER_ID };

const VUMETO_SITE_ORIGIN = "https://vumeto.live";
const VUMETO_PLAYER_ORIGIN = "https://player.vumeto.live";
const DEFAULT_PROVIDER_SLOT = "stream-library";

const getEmbed = createDirectProviderResponseFetch(VUMETO_PROVIDER_ID, "Vumeto", 10_000);
const fetchVumetoJson = createProviderJsonFetch({
  providerId: VUMETO_PROVIDER_ID,
  label: "Vumeto",
  origin: VUMETO_PLAYER_ORIGIN,
  userAgent: CHROME_137_USER_AGENT,
  timeoutMs: 12_000,
});

interface VumetoSubtitleRow {
  readonly url?: string;
  readonly language?: string;
  readonly lang?: string;
  readonly label?: string;
  readonly format?: string;
}

interface VumetoSourceRow {
  readonly url?: string;
  readonly label?: string;
  readonly quality?: string;
  readonly language?: string;
  readonly type?: string;
  readonly provider?: string;
  readonly subtitles?: readonly VumetoSubtitleRow[];
}

interface VumetoResolveResponse {
  readonly sources?: readonly VumetoSourceRow[];
}

function safeHttpsUrl(raw: string | undefined, base?: string): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = base ? new URL(raw, base) : new URL(raw);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) {
      return undefined;
    }
    return parsed.href;
  } catch {
    return undefined;
  }
}

export function extractVumetoSessionToken(html: string): string | undefined {
  const match =
    /<meta\s+[^>]*name="vumeto-session"[^>]*content="([A-Za-z0-9._~+/=-]{16,256})"/i.exec(html) ??
    /<meta\s+[^>]*content="([A-Za-z0-9._~+/=-]{16,256})"[^>]*name="vumeto-session"/i.exec(html);
  return match?.[1];
}

function embedPathFor(
  input: ProviderResolveInput,
  tmdbId: number,
):
  | {
      readonly embedUrl: string;
      readonly resolveUrl: string;
    }
  | undefined {
  if (input.mediaKind === "movie") {
    const params = new URLSearchParams({
      type: "movie",
      id: String(tmdbId),
      provider: DEFAULT_PROVIDER_SLOT,
    });
    return {
      embedUrl: `${VUMETO_PLAYER_ORIGIN}/embed/movie/${tmdbId}`,
      resolveUrl: `${VUMETO_PLAYER_ORIGIN}/_player/resolve?${params}`,
    };
  }
  const season = input.episode?.season ?? 1;
  const episode = input.episode?.episode ?? 1;
  if (
    !Number.isSafeInteger(season) ||
    !Number.isSafeInteger(episode) ||
    season < 1 ||
    episode < 1
  ) {
    return undefined;
  }
  const params = new URLSearchParams({
    type: "tv",
    id: String(tmdbId),
    season: String(season),
    episode: String(episode),
    provider: DEFAULT_PROVIDER_SLOT,
  });
  return {
    embedUrl: `${VUMETO_PLAYER_ORIGIN}/embed/tv/${tmdbId}/${season}/${episode}`,
    resolveUrl: `${VUMETO_PLAYER_ORIGIN}/_player/resolve?${params}`,
  };
}

function qualityHintFrom(
  raw: string | undefined,
  maxHeight: number | undefined,
): string | undefined {
  if (maxHeight) {
    if (maxHeight >= 1600) return "2160p";
    if (maxHeight >= 780) return "1080p";
    if (maxHeight >= 520) return "720p";
    if (maxHeight >= 400) return "480p";
    return "360p";
  }
  if (!raw) return undefined;
  const lower = raw.toLowerCase();
  if (lower.includes("2160") || lower.includes("4k")) return "2160p";
  const match = /\b(\d{3,4})p\b/.exec(lower);
  if (!match) return undefined;
  const height = Number(match[1]);
  if (height >= 1600) return "2160p";
  if (height >= 780) return "1080p";
  if (height >= 520) return "720p";
  if (height >= 400) return "480p";
  return "360p";
}

async function fetchPayload(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
): Promise<MultiSourceResolvePayload | null> {
  const tmdbId = resolveTmdbCatalogId(input.title);
  if (!tmdbId) return null;
  const paths = embedPathFor(input, tmdbId);
  if (!paths) return null;

  const netContext = withPlayerNetworkFallback(context);
  const embedHtml = await (
    await getEmbed(netContext, paths.embedUrl, "embed", {
      headers: {
        Accept: "text/html",
        Referer: `${VUMETO_SITE_ORIGIN}/`,
        "User-Agent": CHROME_137_USER_AGENT,
      },
    })
  ).text();
  const sessionToken = extractVumetoSessionToken(embedHtml);
  if (!sessionToken) return null;

  const data = await fetchVumetoJson<VumetoResolveResponse>(
    netContext,
    paths.resolveUrl,
    "resolve",
    {
      headers: {
        Referer: paths.embedUrl,
        "X-Vumeto-Session": sessionToken,
      },
    },
  );
  const source = data?.sources?.[0];
  const streamUrl = safeHttpsUrl(source?.url, VUMETO_PLAYER_ORIGIN);
  if (!source || !streamUrl) return null;

  const headers = {
    Origin: VUMETO_PLAYER_ORIGIN,
    Referer: paths.embedUrl,
    "User-Agent": CHROME_137_USER_AGENT,
  };

  let maxHeight: number | undefined;
  let masterAudio: readonly string[] = [];
  let masterSubLanguages: readonly string[] = [];
  try {
    const masterText = await (
      await getEmbed(netContext, streamUrl, "master", {
        headers: { ...headers, Accept: "application/vnd.apple.mpegurl,*/*" },
      })
    ).text();
    maxHeight = parseHlsMasterMaxHeight(masterText);
    const renditions = parseHlsMasterRenditions(masterText, streamUrl);
    masterAudio = renditions.audioLanguages;
    masterSubLanguages = normalizeIsoLanguageList(
      renditions.subtitleTracks.flatMap((track) => (track.language ? [track.language] : [])),
    );
  } catch {
    // Let the shared resolve gate classify reachability on the master URL itself.
  }

  const audioCandidates = [...masterAudio];
  const rawLang = source.language?.trim();
  if (rawLang && rawLang.toLowerCase() !== "original" && rawLang.toLowerCase() !== "und") {
    const normalized = normalizeIsoLanguageCode(rawLang);
    if (normalized) audioCandidates.push(normalized);
  }
  const audioLanguages = normalizeIsoLanguageList(audioCandidates);

  const subtitles: MultiSourceSubtitleInput[] = [];
  for (const sub of source.subtitles ?? []) {
    const href = safeHttpsUrl(sub.url, VUMETO_PLAYER_ORIGIN);
    if (!href) continue;
    const rawSubLang = (sub.language ?? sub.lang ?? sub.label)?.trim();
    if (rawSubLang?.toLowerCase() === "und") continue;
    const lang = normalizeIsoLanguageCode(rawSubLang);
    if (!lang) continue;
    subtitles.push({
      sourceKey: DEFAULT_PROVIDER_SLOT,
      url: href,
      language: lang,
      label: sub.label?.trim() || lang,
      type: sub.format ?? href,
    });
  }

  return {
    streams: [
      {
        sourceKey: DEFAULT_PROVIDER_SLOT,
        sourceLabel: source.label?.trim() || "Astra",
        url: streamUrl,
        qualityHint: qualityHintFrom(source.quality, maxHeight),
        protocol: "hls",
        audioLanguages: audioLanguages.length > 0 ? audioLanguages : undefined,
        subtitleDelivery:
          subtitles.length > 0
            ? "external"
            : masterSubLanguages.length > 0
              ? "embedded"
              : undefined,
        subtitleLanguages: masterSubLanguages.length > 0 ? masterSubLanguages : undefined,
        headers,
        metadata: { server: DEFAULT_PROVIDER_SLOT },
      },
    ],
    subtitles,
    externalIds: { tmdbId: String(tmdbId) },
  };
}

export const vumetoProviderModule: CoreProviderModule = {
  providerId: VUMETO_PROVIDER_ID,
  manifest: vumetoManifest,
  resolve(input, context) {
    return resolveMultiSourceProvider({
      providerId: VUMETO_PROVIDER_ID,
      label: "Vumeto",
      input,
      context,
      supportedMediaKinds: ["movie", "series"],
      unsupportedMessage: "Vumeto only supports movie and series titles",
      requireVerifiedStream: true,
      maxGateProbes: 2,
      resolveGateTimeoutMs: 8_000,
      fetchPayload: () => fetchPayload(input, context),
    });
  },
};
