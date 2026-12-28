import type { CoreProviderModule } from "@kunai/core";
import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";
import { z } from "zod";

import { resolveTmdbCatalogId } from "../shared/catalog-id";
import {
  resolveMultiSourceProvider,
  type MultiSourceResolvePayload,
  type MultiSourceStreamInput,
} from "../shared/multi-source-resolver";
import { createProviderJsonFetch } from "../shared/provider-json-fetch";
import { normalizeIsoLanguageCode } from "../shared/subtitle-helpers";
import { CHROME_137_USER_AGENT } from "../shared/user-agent";
import { CYNEVA_PROVIDER_ID, cynevaManifest } from "./manifest";

const site = "https://cyneva.space";
const api = "https://api.cyneva.space";
const headers = { Origin: site, Referer: site + "/", "User-Agent": CHROME_137_USER_AGENT };
const json = createProviderJsonFetch({
  providerId: CYNEVA_PROVIDER_ID,
  label: "Cyneva",
  origin: site,
  userAgent: CHROME_137_USER_AGENT,
  timeoutMs: 7500,
});
const response = z.object({
  media: z.object({
    type: z.string(),
    tmdbId: z.coerce.number(),
    season: z.coerce.number().optional(),
    episode: z.coerce.number().optional(),
  }),
  sources: z.array(z.unknown()),
  subtitles: z.array(z.unknown()).nullish(),
});
const source = z.object({
  providerId: z.string().regex(/^[a-z0-9_-]{1,48}$/i),
  kind: z.literal("hls"),
  url: z.string(),
  quality: z.string().nullish(),
  languages: z.array(z.string()).nullish(),
});
const caption = z.object({
  lang: z.string(),
  url: z.string(),
  format: z.enum(["srt", "vtt", "ass"]),
});

// Only the signed same-origin paths returned by this service are eligible.
// Never attach its request headers to an arbitrary third-party URL.
function proxyPath(value: string, type: "hls" | "subtitle") {
  if (!value.startsWith("/") || value.startsWith("//") || !URL.canParse(value, api)) return;
  const url = new URL(value, api);
  if (
    url.origin !== api ||
    url.username ||
    url.password ||
    url.hash ||
    !url.searchParams.get("token")
  )
    return;
  if (
    type === "hls"
      ? !/^\/api\/v1\/proxy\/hls\/[a-zA-Z0-9_-]+$/.test(url.pathname)
      : url.pathname !== "/api/v1/proxy/subtitle"
  )
    return;
  return url.href;
}
async function payload(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
): Promise<MultiSourceResolvePayload | null> {
  const id = resolveTmdbCatalogId(input.title);
  if (!id) return null;
  const tv = input.mediaKind === "series";
  const season = input.episode?.season ?? 1;
  const episode = input.episode?.episode;
  if (
    tv &&
    (!Number.isSafeInteger(season) ||
      season < 1 ||
      !episode ||
      !Number.isSafeInteger(episode) ||
      episode < 1)
  )
    return null;
  const path = tv ? "tv/" + id + "?season=" + season + "&episode=" + episode : "movie/" + id;
  const answer = response.safeParse(
    await json<unknown>(context, api + "/api/v1/streams/" + path, "streams"),
  );
  if (!answer.success) return null;
  const { media, sources, subtitles } = answer.data;
  if (
    media.tmdbId !== id ||
    media.type !== (tv ? "tv" : "movie") ||
    (tv && (media.season !== season || media.episode !== episode))
  )
    return null;
  const streams: MultiSourceStreamInput[] = [];
  for (const item of sources.slice(0, 32)) {
    const row = source.safeParse(item);
    if (!row.success) continue;
    const { providerId, url, quality, languages } = row.data;
    const href = proxyPath(url, "hls");
    // The existing intake recorded HTTP 400 from CineJoy Ultra and empty
    // segments from Peachify even when their master playlists loaded.
    if (!href || providerId === "cinejoy_ultra" || providerId === "peachify") continue;
    streams.push({
      url: href,
      sourceKey: providerId,
      sourceLabel: "Cyneva · " + providerId,
      protocol: "hls",
      headers,
      qualityHint: quality ?? undefined,
      audioLanguages: languages ?? undefined,
    });
  }
  // Try distinct upstreams before another rendition of a service already in Kunai.
  streams.sort((a, b) => Number(a.sourceKey === "vidrock") - Number(b.sourceKey === "vidrock"));
  if (!streams.length) return null;
  const tracks = (subtitles ?? []).slice(0, 120).flatMap((item) => {
    const row = caption.safeParse(item);
    if (!row.success) return [];
    const url = proxyPath(row.data.url, "subtitle");
    return url
      ? [
          {
            url,
            language: normalizeIsoLanguageCode(row.data.lang),
            type: row.data.format,
          },
        ]
      : [];
  });
  return { streams, subtitles: tracks, externalIds: { tmdbId: String(id) } };
}
export const cynevaProviderModule: CoreProviderModule = {
  providerId: CYNEVA_PROVIDER_ID,
  manifest: cynevaManifest,
  resolve(input, context) {
    return resolveMultiSourceProvider({
      providerId: CYNEVA_PROVIDER_ID,
      label: "Cyneva",
      input,
      context,
      supportedMediaKinds: ["movie", "series"],
      unsupportedMessage: "Cyneva requires a film or series",
      requireVerifiedStream: true,
      maxGateProbes: 4,
      resolveGateTimeoutMs: 3500,
      fetchPayload: () => payload(input, context),
    });
  },
};
