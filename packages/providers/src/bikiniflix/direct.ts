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
import { normalizeIsoLanguageCode } from "../shared/subtitle-helpers";
import { CHROME_137_USER_AGENT } from "../shared/user-agent";
import { BIKINIFLIX_PROVIDER_ID, bikiniflixManifest } from "./manifest";

export { BIKINIFLIX_PROVIDER_ID };

const BIKINIFLIX_ORIGIN = "https://bikiniflix.xyz";
const BIKINIFLIX_MEDIA_ORIGIN = "https://media.bikiniflix.xyz";
const ASSET_PATH_RE = /^\/asset\/bikini1\/[A-Za-z0-9_-]+(?:\.m3u8)?$/;
const CAPTION_PATH_RE = /^\/asset\/bikini1\/[A-Za-z0-9_-]+$/;
const PLAYBACK_HEADERS = {
  Origin: BIKINIFLIX_ORIGIN,
  Referer: `${BIKINIFLIX_ORIGIN}/`,
  "User-Agent": CHROME_137_USER_AGENT,
};

const fetchBikiniflixJson = createProviderJsonFetch({
  providerId: BIKINIFLIX_PROVIDER_ID,
  label: "BikiniFlix",
  origin: BIKINIFLIX_ORIGIN,
  userAgent: CHROME_137_USER_AGENT,
  timeoutMs: 18_000,
});
const getText = createDirectProviderResponseFetch(BIKINIFLIX_PROVIDER_ID, "BikiniFlix", 10_000);

interface BikiniflixCaptionRow {
  readonly label?: string;
  readonly language?: string;
  readonly url?: string;
}

interface BikiniflixSourceResponse {
  readonly url?: string;
  readonly encoded?: string;
  readonly quality?: string;
  readonly captions?: readonly BikiniflixCaptionRow[];
}

function buildSourceUrl(input: ProviderResolveInput, tmdbId: number): string | undefined {
  const params = new URLSearchParams();
  const title = input.title.title.trim();
  if (title) params.set("title", title);
  if (input.title.year && /^\d{4}$/.test(String(input.title.year))) {
    params.set("year", String(input.title.year));
  }
  const imdbId = (input.title.imdbId ?? input.title.externalIds?.imdbId)?.trim();
  if (imdbId && /^tt\d+$/.test(imdbId)) {
    params.set("imdb", imdbId);
  }
  const query = params.size > 0 ? `?${params}` : "";
  if (input.mediaKind === "movie") {
    return `${BIKINIFLIX_MEDIA_ORIGIN}/source1/movie/${tmdbId}${query}`;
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
  return `${BIKINIFLIX_MEDIA_ORIGIN}/source1/tv/${tmdbId}/${season}/${episode}${query}`;
}

function qualityFromResolution(
  maxHeight: number | undefined,
  rawQuality: string | undefined,
): string | undefined {
  if (maxHeight) {
    if (maxHeight >= 1600) return "2160p";
    if (maxHeight >= 780) return "1080p";
    if (maxHeight >= 520) return "720p";
    if (maxHeight >= 400) return "480p";
    return "360p";
  }
  if (!rawQuality) return undefined;
  if (/\b(?:2160p|4k|uhd)\b/i.test(rawQuality)) return "2160p";
  if (/\b1080p\b/i.test(rawQuality)) return "1080p";
  if (/\b720p\b/i.test(rawQuality)) return "720p";
  if (/\b480p\b/i.test(rawQuality)) return "480p";
  if (/\b360p\b/i.test(rawQuality)) return "360p";
  return undefined;
}

export function resolveBikiniflixAssetUrl(path: string | undefined): string | undefined {
  if (!path || !ASSET_PATH_RE.test(path)) return undefined;
  return `${BIKINIFLIX_MEDIA_ORIGIN}${path}`;
}

async function fetchPayload(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
): Promise<MultiSourceResolvePayload | null> {
  const tmdbId = resolveTmdbCatalogId(input.title);
  if (!tmdbId) return null;
  const url = buildSourceUrl(input, tmdbId);
  if (!url) return null;

  const netContext = withPlayerNetworkFallback(context);
  const data = await fetchBikiniflixJson<BikiniflixSourceResponse>(netContext, url, "source1");
  if (!data || data.encoded !== "none") return null;
  const masterUrl = resolveBikiniflixAssetUrl(data.url);
  if (!masterUrl) return null;

  let qualityHint: string | undefined = qualityFromResolution(undefined, data.quality);
  let audioLanguages: readonly string[] | undefined;
  try {
    const masterText = await (
      await getText(netContext, masterUrl, "master", {
        headers: { ...PLAYBACK_HEADERS, Accept: "application/vnd.apple.mpegurl,*/*" },
      })
    ).text();
    const maxHeight = parseHlsMasterMaxHeight(masterText);
    qualityHint = qualityFromResolution(maxHeight, data.quality);
    const renditions = parseHlsMasterRenditions(masterText, masterUrl);
    if (renditions.audioLanguages.length > 0) audioLanguages = renditions.audioLanguages;
  } catch {
    // Let the shared resolve gate classify reachability on the master URL itself.
  }

  const subtitles: MultiSourceSubtitleInput[] = [];
  for (const caption of data.captions ?? []) {
    if (!caption?.url || !CAPTION_PATH_RE.test(caption.url)) continue;
    const rawLang = caption.language?.trim();
    if (rawLang?.toLowerCase() === "und") continue;
    const lang = normalizeIsoLanguageCode(rawLang ?? caption.label);
    if (!lang) continue;
    subtitles.push({
      sourceKey: "bikini1",
      url: `${BIKINIFLIX_MEDIA_ORIGIN}${caption.url}`,
      language: lang,
      label: caption.label?.trim() || lang,
      type: "vtt",
    });
  }

  const imdbId = (input.title.imdbId ?? input.title.externalIds?.imdbId)?.trim();
  return {
    streams: [
      {
        sourceKey: "bikini1",
        sourceLabel: "BikiniFlix",
        url: masterUrl,
        qualityHint,
        protocol: "hls",
        audioLanguages,
        subtitleDelivery: subtitles.length > 0 ? "external" : undefined,
        headers: PLAYBACK_HEADERS,
        metadata: { server: "bikini1" },
      },
    ],
    subtitles,
    externalIds: {
      tmdbId: String(tmdbId),
      ...(imdbId && /^tt\d+$/.test(imdbId) ? { imdbId } : null),
    },
  };
}

export const bikiniflixProviderModule: CoreProviderModule = {
  providerId: BIKINIFLIX_PROVIDER_ID,
  manifest: bikiniflixManifest,
  resolve(input, context) {
    return resolveMultiSourceProvider({
      providerId: BIKINIFLIX_PROVIDER_ID,
      label: "BikiniFlix",
      input,
      context,
      supportedMediaKinds: ["movie", "series"],
      unsupportedMessage: "BikiniFlix only supports movie and series titles",
      requireVerifiedStream: true,
      maxGateProbes: 2,
      resolveGateTimeoutMs: 10_000,
      fetchPayload: () => fetchPayload(input, context),
    });
  },
};
