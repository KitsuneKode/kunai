import type { CoreProviderModule } from "@kunai/core";
import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";
import { z } from "zod";

import { readBoundedTextBody } from "../shared/bounded-text-body";
import { resolveTmdbCatalogId } from "../shared/catalog-id";
import {
  isHlsMasterPlaylist,
  parseFirstHlsVariantPath,
  resolveHlsPlaylistUrl,
} from "../shared/hls-manifest";
import {
  resolveMultiSourceProvider,
  type MultiSourceResolvePayload,
  type MultiSourceStreamInput,
} from "../shared/multi-source-resolver";
import { keepPlaylist } from "../shared/playlists-just-read";
import { createProviderJsonFetch } from "../shared/provider-json-fetch";
import {
  blockedLiteralTargetReason,
  fetchGuardedStreamTarget,
} from "../shared/stream-reachability";
import { normalizeIsoLanguageCode } from "../shared/subtitle-helpers";
import { createTimeoutSignal } from "../shared/timeout-signal";
import { CHROME_137_USER_AGENT } from "../shared/user-agent";
import {
  headersForTargetOrigin,
  looksLikeHlsPlaylistText,
  originOfUrl,
} from "../shared/verified-media-evidence";
import { CYNEVA_PROVIDER_ID, cynevaManifest } from "./manifest";

const site = "https://cyneva.space";
const api = "https://api.cyneva.space";
const proxyHeaders = { Origin: site, Referer: site + "/", "User-Agent": CHROME_137_USER_AGENT };
const directHeaders = { "User-Agent": CHROME_137_USER_AGENT };
const MIN_COMPLETE_PLAYLIST_SECONDS = 30;
const PLACEHOLDER_CHECK_LIMIT = 8;
const PLACEHOLDER_CHECK_TIMEOUT_MS = 3_500;

const json = createProviderJsonFetch({
  providerId: CYNEVA_PROVIDER_ID,
  label: "Cyneva",
  origin: site,
  userAgent: CHROME_137_USER_AGENT,
  timeoutMs: 12_000,
});
const response = z.object({
  media: z.object({
    type: z.string(),
    tmdbId: z.coerce.number(),
    season: z.coerce.number().optional(),
    episode: z.coerce.number().optional(),
    originalLanguage: z.string().nullish(),
    preferredLanguage: z.string().nullish(),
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

// Only the signed same-origin paths returned by this service may carry Cyneva's
// site headers. Never attach them to a third-party URL.
function proxyPath(value: string, type: "hls" | "subtitle"): string | undefined {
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

function directHlsUrl(value: string): string | undefined {
  if (!value.startsWith("https://") || !URL.canParse(value)) return;
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.hash ||
    blockedLiteralTargetReason(url.href)
  ) {
    return;
  }
  return url.href;
}

function resolveHlsTarget(
  value: string,
): { readonly url: string; readonly headers: Record<string, string> } | undefined {
  const proxied = proxyPath(value, "hls");
  if (proxied) return { url: proxied, headers: proxyHeaders };
  const direct = directHlsUrl(value);
  if (direct) return { url: direct, headers: directHeaders };
  return undefined;
}

export function isShortCompletePlaceholderPlaylist(playlistText: string): boolean {
  if (!looksLikeHlsPlaylistText(playlistText)) return false;
  if (!/^\s*#EXT-X-ENDLIST\s*$/m.test(playlistText)) return false;
  let totalSeconds = 0;
  for (const line of playlistText.split(/\r?\n/)) {
    const match = /^\s*#EXTINF:\s*([0-9]+(?:\.[0-9]+)?)/.exec(line);
    if (!match) continue;
    const duration = Number.parseFloat(match[1] ?? "");
    if (Number.isFinite(duration) && duration > 0) {
      totalSeconds += duration;
      if (totalSeconds >= MIN_COMPLETE_PLAYLIST_SECONDS) return false;
    }
  }
  return true;
}

async function isPlaceholderHlsCandidate(
  context: ProviderRuntimeContext,
  url: string,
  headers: Record<string, string>,
): Promise<boolean> {
  const port = context.fetch;
  const fetchImpl = (port?.probeFetch ?? port?.fetch)?.bind(port) ?? fetch;
  const deadline = createTimeoutSignal(context.signal, PLACEHOLDER_CHECK_TIMEOUT_MS);
  try {
    const outcome = await fetchGuardedStreamTarget({
      fetchImpl,
      resolvesLocally: port?.resolvesLocally,
      url,
      init: { headers },
      signal: deadline,
    });
    if (outcome.kind !== "response") return false;
    if (!outcome.response.ok) {
      await outcome.response.body?.cancel().catch(() => undefined);
      return false;
    }
    const text = await readBoundedTextBody(outcome.response.body, undefined, deadline);
    if (text === null || !looksLikeHlsPlaylistText(text)) return false;

    if (!isHlsMasterPlaylist(text)) {
      if (isShortCompletePlaceholderPlaylist(text)) return true;
      keepPlaylist(context, url, headers, { text, finalUrl: outcome.finalUrl });
      return false;
    }

    const variantPath = parseFirstHlsVariantPath(text);
    if (!variantPath) return false;
    const variantUrl = resolveHlsPlaylistUrl(outcome.finalUrl, variantPath);
    const variantOutcome = await fetchGuardedStreamTarget({
      fetchImpl,
      resolvesLocally: port?.resolvesLocally,
      url: variantUrl,
      init: { headers: headersForTargetOrigin(variantUrl, originOfUrl(url), headers) },
      signal: deadline,
    });
    if (variantOutcome.kind === "response") {
      if (variantOutcome.response.ok) {
        const variantText = await readBoundedTextBody(
          variantOutcome.response.body,
          undefined,
          deadline,
        );
        if (variantText !== null && isShortCompletePlaceholderPlaylist(variantText)) {
          return true;
        }
      } else {
        await variantOutcome.response.body?.cancel().catch(() => undefined);
      }
    }
    keepPlaylist(context, url, headers, { text, finalUrl: outcome.finalUrl });
    return false;
  } catch {
    return false;
  }
}

function matchesPreferredLanguage(
  languages: readonly string[] | undefined,
  preferred: ReadonlySet<string>,
): boolean {
  if (!languages || languages.length === 0 || preferred.size === 0) return true;
  return languages.some((lang) => {
    const code = normalizeIsoLanguageCode(lang);
    return Boolean(code && preferred.has(code));
  });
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

  const preferredLanguages = new Set<string>();
  for (const raw of [media.preferredLanguage, media.originalLanguage]) {
    const normalized = normalizeIsoLanguageCode(raw ?? undefined);
    if (normalized) preferredLanguages.add(normalized);
  }
  if (preferredLanguages.size > 0) preferredLanguages.add("en");

  const candidates: Array<{
    readonly stream: MultiSourceStreamInput;
    readonly providerId: string;
    readonly languageMatch: boolean;
  }> = [];
  const counts = new Map<string, number>();
  for (const item of sources.slice(0, 32)) {
    const row = source.safeParse(item);
    if (!row.success) continue;
    const { providerId, url, quality, languages } = row.data;
    // The existing intake recorded HTTP 400 from CineJoy Ultra and empty
    // segments from Peachify even when their master playlists loaded.
    if (providerId === "cinejoy_ultra" || providerId === "peachify") continue;
    const target = resolveHlsTarget(url);
    if (!target) continue;
    const seen = (counts.get(providerId) ?? 0) + 1;
    counts.set(providerId, seen);
    const sourceKey = seen === 1 ? providerId : `${providerId}-${seen}`;
    const sourceLabel = seen === 1 ? `Cyneva · ${providerId}` : `Cyneva · ${providerId} #${seen}`;
    candidates.push({
      providerId,
      languageMatch: matchesPreferredLanguage(languages ?? undefined, preferredLanguages),
      stream: {
        url: target.url,
        sourceKey,
        sourceLabel,
        protocol: "hls",
        headers: target.headers,
        qualityHint: quality ?? undefined,
        audioLanguages: languages ?? undefined,
      },
    });
  }
  // Prefer language-matching streams, and distinct upstreams ahead of VidRock.
  candidates.sort(
    (a, b) =>
      Number(!a.languageMatch) - Number(!b.languageMatch) ||
      Number(a.providerId === "vidrock") - Number(b.providerId === "vidrock"),
  );
  if (!candidates.length) return null;

  const head = candidates.slice(0, PLACEHOLDER_CHECK_LIMIT);
  const tail = candidates.slice(PLACEHOLDER_CHECK_LIMIT);
  const placeholderFlags = await Promise.all(
    head.map((entry) =>
      isPlaceholderHlsCandidate(context, entry.stream.url, entry.stream.headers ?? {}),
    ),
  );
  const streams: MultiSourceStreamInput[] = [
    ...head.filter((_, index) => !placeholderFlags[index]).map((entry) => entry.stream),
    ...tail.map((entry) => entry.stream),
  ];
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
      maxGateProbes: 6,
      resolveGateTimeoutMs: 6_000,
      fetchPayload: () => payload(input, context),
    });
  },
};
