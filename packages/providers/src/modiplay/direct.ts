import type { CoreProviderModule } from "@kunai/core";
import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { resolveTmdbCatalogId } from "../shared/catalog-id";
import { parseHlsMasterMaxHeight, parseHlsMasterRenditions } from "../shared/hls-ladder";
import {
  resolveMultiSourceProvider,
  type MultiSourceResolvePayload,
} from "../shared/multi-source-resolver";
import { createDirectProviderResponseFetch } from "../shared/provider-json-fetch";
import { CHROME_137_USER_AGENT } from "../shared/user-agent";
import { MODIPLAY_PROVIDER_ID, modiplayManifest } from "./manifest";

export { MODIPLAY_PROVIDER_ID };

const MODIPLAY_ORIGIN = "https://rozgarlelo.modiplay.xyz";
const VSEMBED_ORIGIN = "https://vsembed.com";
const get = createDirectProviderResponseFetch(MODIPLAY_PROVIDER_ID, "ModiPlay", 10_000);

function safeHttpsUrl(raw: string | undefined): URL | undefined {
  if (!raw || !URL.canParse(raw)) return undefined;
  const parsed = new URL(raw);
  return parsed.protocol === "https:" && !parsed.username && !parsed.password && !parsed.port
    ? parsed
    : undefined;
}

function embedUrlFor(input: ProviderResolveInput, tmdbId: number): string | undefined {
  if (input.mediaKind === "movie") {
    return `${MODIPLAY_ORIGIN}/embed/tmdb/movie?id=${tmdbId}`;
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
  return `${MODIPLAY_ORIGIN}/embed/tmdb/tv?id=${tmdbId}&s=${season}&e=${episode}`;
}

export function extractVsembedCode(html: string): string | undefined {
  const match =
    /\/proxy\.php\?p=vsembed&amp;c=([A-Za-z0-9_-]{2,64})/.exec(html) ??
    /\/proxy\.php\?p=vsembed&c=([A-Za-z0-9_-]{2,64})/.exec(html);
  return match?.[1];
}

export function extractModiplayMaster(
  html: string,
): { readonly masterUrl: string; readonly referer: string } | undefined {
  const unescaped = html.replace(/\\\//g, "/");
  const masterMatch = /https?:\/\/[^"'`\s<>\\]+master\.txt[^"'`\s<>\\]*/.exec(unescaped);
  const master = safeHttpsUrl(masterMatch?.[0]);
  if (!master) return undefined;
  const segRefMatch = /var\s+SEG_REF\s*=\s*"([^"]+)"/.exec(unescaped);
  const segRef = safeHttpsUrl(segRefMatch?.[1]);
  const referer = segRef && segRef.origin === VSEMBED_ORIGIN ? segRef.href : `${VSEMBED_ORIGIN}/`;
  return { masterUrl: master.href, referer };
}

async function fetchPayload(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
): Promise<MultiSourceResolvePayload | null> {
  const tmdbId = resolveTmdbCatalogId(input.title);
  if (!tmdbId) return null;
  const embedUrl = embedUrlFor(input, tmdbId);
  if (!embedUrl) return null;

  const embedHtml = await (
    await get(context, embedUrl, "embed", {
      headers: { Accept: "text/html", "User-Agent": CHROME_137_USER_AGENT },
    })
  ).text();
  const code = extractVsembedCode(embedHtml);
  if (!code) return null;

  const proxyUrl = `${MODIPLAY_ORIGIN}/proxy.php?p=vsembed&c=${encodeURIComponent(code)}&noredirect=1`;
  const proxyHtml = await (
    await get(context, proxyUrl, "proxy", {
      headers: {
        Accept: "text/html",
        Referer: embedUrl,
        "User-Agent": CHROME_137_USER_AGENT,
      },
    })
  ).text();
  const extracted = extractModiplayMaster(proxyHtml);
  if (!extracted) return null;

  const headers = {
    Referer: extracted.referer,
    "User-Agent": CHROME_137_USER_AGENT,
  };
  let qualityHint: string | undefined;
  let audioLanguages: readonly string[] | undefined;
  try {
    const masterText = await (
      await get(context, extracted.masterUrl, "master", {
        headers: { ...headers, Accept: "application/vnd.apple.mpegurl,*/*" },
      })
    ).text();
    const maxHeight = parseHlsMasterMaxHeight(masterText);
    if (maxHeight) qualityHint = `${maxHeight}p`;
    const renditions = parseHlsMasterRenditions(masterText, extracted.masterUrl);
    if (renditions.audioLanguages.length > 0) audioLanguages = renditions.audioLanguages;
  } catch {
    // Let the shared resolve gate classify reachability on the master URL itself.
  }

  return {
    streams: [
      {
        sourceKey: "vsembed",
        sourceLabel: "VSEmbed",
        url: extracted.masterUrl,
        qualityHint,
        protocol: "hls",
        audioLanguages,
        headers,
        metadata: { server: "vsembed" },
      },
    ],
    externalIds: { tmdbId: String(tmdbId) },
  };
}

export const modiplayProviderModule: CoreProviderModule = {
  providerId: MODIPLAY_PROVIDER_ID,
  manifest: modiplayManifest,
  resolve(input, context) {
    return resolveMultiSourceProvider({
      providerId: MODIPLAY_PROVIDER_ID,
      label: "ModiPlay",
      input,
      context,
      supportedMediaKinds: ["movie", "series"],
      unsupportedMessage: "ModiPlay only supports movie and series titles",
      requireVerifiedStream: true,
      maxGateProbes: 2,
      resolveGateTimeoutMs: 8_000,
      fetchPayload: () => fetchPayload(input, context),
    });
  },
};
