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
  resolveMultiSourceProvider,
  type MultiSourceResolvePayload,
  type MultiSourceStreamInput,
  type MultiSourceSubtitleInput,
} from "../shared/multi-source-resolver";
import { normalizeIsoLanguageCode, normalizeIsoLanguageList } from "../shared/subtitle-helpers";
import { CHROME_137_USER_AGENT } from "../shared/user-agent";
import { VIDLY_PROVIDER_ID, vidlyManifest } from "./manifest";

export { VIDLY_PROVIDER_ID };

const VIDLY_ORIGIN = "https://vidly.pro";
const PAGE_TIMEOUT_MS = 10_000;
const SOURCE_TIMEOUT_MS = 12_000;

/**
 * Independent lanes on vidly.pro. `orbit` (api.rousav.tech, same as VidBolt)
 * and `prism` (hakunaymatata.com, same as VidLink) are intentionally omitted.
 */
const VIDLY_SERVERS = ["flux", "ember", "citadel", "zephyr", "nimbus"] as const;

const SERVER_LABELS: Readonly<Record<(typeof VIDLY_SERVERS)[number], string>> = {
  flux: "Flux",
  ember: "Ember",
  citadel: "Citadel",
  zephyr: "Zephyr",
  nimbus: "Nimbus",
};

const PLAYBACK_HEADERS = {
  Referer: `${VIDLY_ORIGIN}/`,
  "User-Agent": CHROME_137_USER_AGENT,
};

/**
 * Static stream-cipher key from vidly.pro's player chunk. Exported for the
 * local decode unit test / rotation canary.
 */
export const VIDLY_DECRYPT_KEY = "vY7#qL2!mZ9@wK4$";

export interface VidlySubtitleRow {
  readonly url?: string;
  readonly lang?: string;
  readonly label?: string;
}

export interface VidlyStreamRow {
  readonly url?: string;
  readonly type?: string;
  readonly quality?: string;
  readonly language?: string;
  readonly label?: string;
  readonly noReferrer?: boolean;
  readonly subtitles?: readonly VidlySubtitleRow[];
}

export interface VidlySourcesResponse {
  readonly streams?: readonly VidlyStreamRow[];
  readonly error?: string;
}

export function decodeVidlyPayload(
  raw: string,
  key: string = VIDLY_DECRYPT_KEY,
): VidlySourcesResponse {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("v1.")) {
    return JSON.parse(trimmed) as VidlySourcesResponse;
  }
  const b64 = trimmed.slice(3).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  if (bytes.length < 13) throw new Error("Vidly payload is truncated");

  const nonce = bytes.subarray(0, 12);
  const data = bytes.slice(12);
  const state: number[] = [];
  for (let n = 0; n < 4; n += 1) {
    let s = (0x811c9dc5 ^ Math.imul(0x9e3779b9, n)) >>> 0;
    for (let i = 0; i < key.length; i += 1) {
      s = Math.imul(s ^ key.charCodeAt(i), 0x1000193) >>> 0;
    }
    for (let i = 0; i < nonce.length; i += 1) {
      s = Math.imul(s ^ (nonce[i] ?? 0), 0x1000193) >>> 0;
    }
    state.push(s);
  }

  let a = state[0] ?? 0;
  let b = state[1] ?? 0;
  let c = state[2] ?? 0;
  let d = state[3] ?? 0;
  let word = 0;
  for (let i = 0; i < data.length; i += 1) {
    if ((i & 3) === 0) {
      a >>>= 0;
      b >>>= 0;
      c >>>= 0;
      d >>>= 0;
      const t = (a + b) | 0;
      a = b ^ (b >>> 9);
      b = (c + (c << 3)) | 0;
      c = (c << 21) | (c >>> 11);
      d = (d + 1) | 0;
      const e = (t + d) | 0;
      c = (c + e) | 0;
      word = e >>> 0;
    }
    data[i] = (data[i] ?? 0) ^ ((word >>> ((i & 3) * 8)) & 255);
  }
  return JSON.parse(new TextDecoder().decode(data)) as VidlySourcesResponse;
}

export function extractVidlyToken(html: string): string | undefined {
  const pushed = [...html.matchAll(/self\.__next_f\.push\(\[1,"([\s\S]*?)"\]\)/g)]
    .map((m) => (m[1] ?? "").replace(/\\"/g, '"'))
    .join("\n");
  const match =
    /"token":"([A-Za-z0-9._-]{12,256})"/.exec(pushed) ??
    /"token":"([A-Za-z0-9._-]{12,256})"/.exec(html);
  return match?.[1];
}

function safeHttpsUrl(raw: string | undefined): string | undefined {
  if (!raw || !URL.canParse(raw)) return undefined;
  const parsed = new URL(raw);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) {
    return undefined;
  }
  return parsed.href;
}

function parseAudioLanguages(language: string | undefined): readonly string[] | undefined {
  if (!language) return undefined;
  const parts = language
    .split(/[,/&·]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const normalized = normalizeIsoLanguageList(parts);
  return normalized.length > 0 ? normalized : undefined;
}

function pageUrlFor(input: ProviderResolveInput, tmdbId: number): string | undefined {
  if (input.mediaKind === "movie") return `${VIDLY_ORIGIN}/movie/${tmdbId}`;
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
  return `${VIDLY_ORIGIN}/tv/${tmdbId}/${season}/${episode}`;
}

async function fetchVidlyToken(
  context: ProviderRuntimeContext,
  pageUrl: string,
): Promise<string | undefined> {
  const response = await providerFetch(context, pageUrl, {
    headers: {
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "User-Agent": CHROME_137_USER_AGENT,
    },
    signal: directStreamFetchSignal(context.signal, PAGE_TIMEOUT_MS),
  });
  if (!response.ok) {
    const status = response.status;
    await response.body?.cancel().catch(() => undefined);
    throw new ProviderHttpError({
      providerId: VIDLY_PROVIDER_ID,
      stage: "page",
      status,
      message: `Vidly page returned HTTP ${status}`,
      code: status === 410 ? "not-found" : httpStatusToResolveErrorCode(status),
      retryable: httpStatusIsRetryable(status),
    });
  }
  return extractVidlyToken(await response.text());
}

async function fetchVidlyServer(
  context: ProviderRuntimeContext,
  input: ProviderResolveInput,
  tmdbId: number,
  token: string,
  pageUrl: string,
  server: (typeof VIDLY_SERVERS)[number],
): Promise<VidlySourcesResponse | null> {
  const params = new URLSearchParams({
    kind: input.mediaKind === "series" ? "tv" : "movie",
    provider: server,
    t: token,
    tmdb: String(tmdbId),
  });
  if (input.mediaKind === "series") {
    params.set("s", String(input.episode?.season ?? 1));
    params.set("e", String(input.episode?.episode ?? 1));
  }
  const response = await providerFetch(context, `${VIDLY_ORIGIN}/api/sources?${params}`, {
    headers: {
      Accept: "text/plain,application/json",
      Referer: pageUrl,
      "User-Agent": CHROME_137_USER_AGENT,
    },
    signal: directStreamFetchSignal(context.signal, SOURCE_TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  const text = await response.text();
  if (!text.trim()) return null;
  return decodeVidlyPayload(text);
}

async function fetchPayload(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
): Promise<MultiSourceResolvePayload | null> {
  const tmdbId = resolveTmdbCatalogId(input.title);
  if (!tmdbId) return null;
  const pageUrl = pageUrlFor(input, tmdbId);
  if (!pageUrl) return null;
  const token = await fetchVidlyToken(context, pageUrl);
  if (!token) return null;

  const settled = await Promise.allSettled(
    VIDLY_SERVERS.map(async (server) => ({
      server,
      data: await fetchVidlyServer(context, input, tmdbId, token, pageUrl, server),
    })),
  );

  const streams: MultiSourceStreamInput[] = [];
  const subtitles: MultiSourceSubtitleInput[] = [];
  for (const outcome of settled) {
    if (outcome.status !== "fulfilled" || !outcome.value.data?.streams) continue;
    const { server, data } = outcome.value;
    for (const row of data.streams ?? []) {
      const href = safeHttpsUrl(row.url);
      if (!href) continue;
      const protocol = row.type?.toLowerCase() === "mp4" ? "mp4" : "hls";
      const audioLanguages = parseAudioLanguages(row.language);
      streams.push({
        sourceKey: server,
        sourceLabel: SERVER_LABELS[server],
        url: href,
        qualityHint: row.quality && row.quality.toLowerCase() !== "auto" ? row.quality : undefined,
        protocol,
        audioLanguages,
        subtitleDelivery: "external",
        headers: row.noReferrer ? { "User-Agent": CHROME_137_USER_AGENT } : PLAYBACK_HEADERS,
        metadata: { server },
      });
      for (const sub of row.subtitles ?? []) {
        const subHref = safeHttpsUrl(sub.url);
        if (!subHref) continue;
        const lang = normalizeIsoLanguageCode(sub.lang ?? sub.label) ?? sub.lang;
        subtitles.push({
          sourceKey: server,
          url: subHref,
          language: lang,
          label: sub.label ?? sub.lang,
          type: subHref,
        });
      }
    }
  }

  if (streams.length === 0) return null;
  return {
    streams,
    subtitles,
    externalIds: { tmdbId: String(tmdbId) },
  };
}

export const vidlyProviderModule: CoreProviderModule = {
  providerId: VIDLY_PROVIDER_ID,
  manifest: vidlyManifest,
  resolve(input, context) {
    return resolveMultiSourceProvider({
      providerId: VIDLY_PROVIDER_ID,
      label: "Vidly",
      input,
      context,
      supportedMediaKinds: ["movie", "series"],
      unsupportedMessage: "Vidly only supports movie and series titles",
      requireVerifiedStream: true,
      maxGateProbes: 5,
      resolveGateTimeoutMs: 8_000,
      fetchPayload: () => fetchPayload(input, context),
    });
  },
};
