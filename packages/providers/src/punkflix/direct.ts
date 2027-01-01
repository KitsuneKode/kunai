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
import { PUNKFLIX_PROVIDER_ID, punkflixManifest } from "./manifest";

export { PUNKFLIX_PROVIDER_ID };

const PUNKFLIX_API_ORIGIN = "https://punkflix.net";
const PUNKFLIX_REFERER_ORIGIN = "https://player.vidcine.net";
const PLAYBACK_HEADERS = {
  Origin: PUNKFLIX_REFERER_ORIGIN,
  Referer: `${PUNKFLIX_REFERER_ORIGIN}/`,
  "User-Agent": CHROME_137_USER_AGENT,
};

const fetchPunkflixJson = createProviderJsonFetch({
  providerId: PUNKFLIX_PROVIDER_ID,
  label: "PunkFlix",
  origin: PUNKFLIX_REFERER_ORIGIN,
  userAgent: CHROME_137_USER_AGENT,
  timeoutMs: 12_000,
});
const getText = createDirectProviderResponseFetch(PUNKFLIX_PROVIDER_ID, "PunkFlix", 8_000);

interface PunkflixAudioRow {
  readonly language?: string;
  readonly title?: string;
}

interface PunkflixSubtitleRow {
  readonly language?: string;
  readonly title?: string;
  readonly url?: string;
}

interface PunkflixResponse {
  readonly quality?: {
    readonly resolution?: string;
    readonly hdr?: string;
  };
  readonly stream?: {
    readonly hls?: string | null;
    readonly original?: string | null;
  };
  readonly audio?: readonly PunkflixAudioRow[];
  readonly subtitles?: readonly PunkflixSubtitleRow[];
}

function safeHttpsUrl(raw: string | null | undefined): string | undefined {
  if (!raw || !URL.canParse(raw)) return undefined;
  const parsed = new URL(raw);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) {
    return undefined;
  }
  return parsed.href;
}

function buildStreamUrl(input: ProviderResolveInput, tmdbId: number): string | undefined {
  if (input.mediaKind === "movie") {
    return `${PUNKFLIX_API_ORIGIN}/movie/${tmdbId}.json`;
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
  return `${PUNKFLIX_API_ORIGIN}/tv/${tmdbId}/${season}/${episode}.json`;
}

export function qualityFromPunkflixResolution(
  resolution: string | undefined,
  maxHeight: number | undefined,
): string | undefined {
  const match = /^(\d{3,5})x(\d{3,5})$/.exec(resolution?.trim() ?? "");
  const width = match ? Number(match[1]) : 0;
  const height = Math.max(match ? Number(match[2]) : 0, maxHeight ?? 0);
  if (width >= 3200 || height >= 1600) return "2160p";
  if (width >= 1600 || height >= 780) return "1080p";
  if (width >= 1000 || height >= 520) return "720p";
  if (width >= 600 || height >= 400) return "480p";
  if (width > 0 || height > 0) return "360p";
  return undefined;
}

function collectAudioLanguages(
  jsonAudio: readonly PunkflixAudioRow[] | undefined,
  masterAudio: readonly string[],
): string[] {
  const candidates: string[] = [];
  for (const lang of masterAudio) {
    if (lang.toLowerCase() !== "und") candidates.push(lang);
  }
  for (const row of jsonAudio ?? []) {
    const raw = row.language?.trim();
    if (!raw || raw.toLowerCase() === "und") continue;
    const normalized = normalizeIsoLanguageCode(raw);
    if (normalized) candidates.push(normalized);
  }
  return normalizeIsoLanguageList(candidates);
}

async function fetchPayload(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
): Promise<MultiSourceResolvePayload | null> {
  const tmdbId = resolveTmdbCatalogId(input.title);
  if (!tmdbId) return null;
  const url = buildStreamUrl(input, tmdbId);
  if (!url) return null;

  const netContext = withPlayerNetworkFallback(context);
  const data = await fetchPunkflixJson<PunkflixResponse>(netContext, url, "stream");
  if (!data) return null;
  const hlsUrl = safeHttpsUrl(data.stream?.hls ?? data.stream?.original);
  if (!hlsUrl) return null;

  let maxHeight: number | undefined;
  let masterAudio: readonly string[] = [];
  try {
    const masterText = await (
      await getText(netContext, hlsUrl, "master", {
        headers: { ...PLAYBACK_HEADERS, Accept: "application/vnd.apple.mpegurl,*/*" },
      })
    ).text();
    maxHeight = parseHlsMasterMaxHeight(masterText);
    masterAudio = parseHlsMasterRenditions(masterText, hlsUrl).audioLanguages;
  } catch {
    // Let the shared resolve gate classify reachability on the master URL itself.
  }

  const qualityHint = qualityFromPunkflixResolution(data.quality?.resolution, maxHeight);
  const audioLanguages = collectAudioLanguages(data.audio, masterAudio);

  const subtitles: MultiSourceSubtitleInput[] = [];
  for (const sub of data.subtitles ?? []) {
    const href = safeHttpsUrl(sub.url);
    if (!href) continue;
    const rawLang = sub.language?.trim();
    if (rawLang?.toLowerCase() === "und") continue;
    const lang = normalizeIsoLanguageCode(rawLang ?? sub.title);
    if (!lang) continue;
    subtitles.push({
      sourceKey: "punkflix",
      url: href,
      language: lang,
      label: sub.title?.trim() || lang,
      type: "vtt",
    });
  }

  return {
    streams: [
      {
        sourceKey: "punkflix",
        sourceLabel: "PunkFlix",
        url: hlsUrl,
        qualityHint,
        protocol: "hls",
        audioLanguages: audioLanguages.length > 0 ? audioLanguages : undefined,
        subtitleDelivery: subtitles.length > 0 ? "external" : undefined,
        headers: PLAYBACK_HEADERS,
        metadata: { server: "punkflix" },
      },
    ],
    subtitles,
    externalIds: { tmdbId: String(tmdbId) },
  };
}

export const punkflixProviderModule: CoreProviderModule = {
  providerId: PUNKFLIX_PROVIDER_ID,
  manifest: punkflixManifest,
  resolve(input, context) {
    return resolveMultiSourceProvider({
      providerId: PUNKFLIX_PROVIDER_ID,
      label: "PunkFlix",
      input,
      context,
      supportedMediaKinds: ["movie", "series"],
      unsupportedMessage: "PunkFlix only supports movie and series titles",
      requireVerifiedStream: true,
      maxGateProbes: 2,
      resolveGateTimeoutMs: 8_000,
      fetchPayload: () => fetchPayload(input, context),
    });
  },
};
