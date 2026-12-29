import type { CoreProviderModule } from "@kunai/core";
import type {
  ProviderResolveInput,
  ProviderResolveResult,
  ProviderRuntimeContext,
} from "@kunai/types";
import {
  httpStatusIsRetryable,
  httpStatusToResolveErrorCode,
  ProviderHttpError,
} from "@kunai/types";
import { z } from "zod";

import { providerFetch } from "../runtime/fetch";
import { resolveAnimeAudioIntent } from "../shared/anime-audio-intent";
import { resolveAnilistCatalogId } from "../shared/catalog-id";
import { directStreamFetchSignal } from "../shared/direct-stream-source";
import { describeHlsPlaylist, qualityLabelForClass } from "../shared/hls-ladder";
import { readJsonObjectBody } from "../shared/json-body";
import {
  resolveMultiSourceProvider,
  type MultiSourceResolvePayload,
  type MultiSourceSubtitleInput,
} from "../shared/multi-source-resolver";
import { selectProviderEpisodeNumber } from "../shared/provider-episode-number";
import { normalizeIsoLanguageCode } from "../shared/subtitle-helpers";
import { CHROME_137_USER_AGENT } from "../shared/user-agent";
import { ANICLOVER_PROVIDER_ID, anicloverManifest } from "./manifest";

export { ANICLOVER_PROVIDER_ID };

const SITE_ORIGIN = "https://aniclover.cc";
const HLS_PATH_PREFIX = "/api/hls?";
const REQUEST_TIMEOUT_MS = 8_000;
const PLAYLIST_TIMEOUT_MS = 5_000;

const BASE_HEADERS = {
  Origin: SITE_ORIGIN,
  Referer: `${SITE_ORIGIN}/`,
  "User-Agent": CHROME_137_USER_AGENT,
  "Sec-Fetch-Site": "same-origin",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Dest": "empty",
} as const;

type CachedCookie = {
  readonly cookie: string;
  readonly expiresAt: number;
};

/** Start plays with a fresh cookie if the cached one is within 4 hours of expiring. */
const COOKIE_FRESH_HEADROOM_MS = 4 * 60 * 60_000;
const COOKIE_DEFAULT_TTL_MS = 24 * 60 * 60_000;

const sessionCookieByScope = new WeakMap<object, CachedCookie>();

function nowMs(context: ProviderRuntimeContext): number {
  return Date.parse(context.now()) || Date.now();
}

function sessionCookieFor(context: ProviderRuntimeContext): string | undefined {
  const cached = sessionCookieByScope.get(context.fetch ?? context);
  if (!cached) return undefined;
  if (cached.expiresAt - COOKIE_FRESH_HEADROOM_MS <= nowMs(context)) {
    sessionCookieByScope.delete(context.fetch ?? context);
    return undefined;
  }
  return cached.cookie;
}

function parseCookieExpiry(setCookie: string, now: number): number {
  const maxAge = /;\s*Max-Age=(\d+)/i.exec(setCookie)?.[1];
  if (maxAge) return now + Number.parseInt(maxAge, 10) * 1_000;
  const expires = /;\s*Expires=([^;]+)/i.exec(setCookie)?.[1];
  if (expires) {
    const parsed = Date.parse(expires);
    if (Number.isFinite(parsed)) return parsed;
  }
  return now + COOKIE_DEFAULT_TTL_MS;
}

function storeSessionCookie(
  context: ProviderRuntimeContext,
  response: Response,
): string | undefined {
  const raw = response.headers.get("set-cookie");
  if (!raw) return sessionCookieFor(context);
  const match = /(?:^|,\s*)(ac_ss=[A-Za-z0-9._~-]{4,256})/.exec(raw);
  if (!match?.[1]) return sessionCookieFor(context);
  const expiresAt = parseCookieExpiry(raw, nowMs(context));
  sessionCookieByScope.set(context.fetch ?? context, { cookie: match[1], expiresAt });
  return match[1];
}

const subtitleRowSchema = z.object({
  url: z.string(),
  label: z.string().nullish(),
  lang: z.string().nullish(),
  default: z.boolean().nullish(),
});

const skipWindowSchema = z.object({
  start: z.number(),
  end: z.number(),
});

const anicloverAnswerSchema = z.object({
  ok: z.boolean(),
  track: z.string().nullish(),
  streamUrl: z.string().nullish(),
  subtitles: z.array(subtitleRowSchema).nullish(),
  intro: skipWindowSchema.nullish(),
  outro: skipWindowSchema.nullish(),
});

type SubtitleRow = z.infer<typeof subtitleRowSchema>;

/** `Portuguese (- Portuguese(Brazil))` -> `pt`, `Spanish (- Spanish(Latin America))` -> `es`. */
export function anicloverSubtitleLanguage(row: SubtitleRow): string | undefined {
  const candidates = [row.lang, row.label];
  for (const raw of candidates) {
    if (!raw) continue;
    const base = raw.split("(")[0]?.replaceAll("-", " ").trim();
    const language = normalizeIsoLanguageCode(base || raw);
    if (language) return language;
  }
  return undefined;
}

function resolveAnicloverUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith(HLS_PATH_PREFIX)) return `${SITE_ORIGIN}${trimmed}`;
  return null;
}

function collectSubtitles(
  rows: readonly SubtitleRow[],
  sourceKey: string,
): MultiSourceSubtitleInput[] {
  const seen = new Set<string>();
  const out: MultiSourceSubtitleInput[] = [];
  for (const row of rows) {
    const url = resolveAnicloverUrl(row.url);
    if (!url || seen.has(url)) continue;
    const language = anicloverSubtitleLanguage(row);
    if (!language) continue;
    seen.add(url);
    out.push({
      sourceKey,
      url,
      language,
      label: row.label?.trim() || row.lang?.trim() || undefined,
      type: "vtt",
    });
  }
  return out;
}

async function fetchPayload(
  context: ProviderRuntimeContext,
  anilistId: string,
  episode: number,
  requestedAudio: "sub" | "dub",
): Promise<MultiSourceResolvePayload | null> {
  const url =
    `${SITE_ORIGIN}/api/stream?anilistId=${encodeURIComponent(anilistId)}` +
    `&ep=${episode}&track=${requestedAudio}`;
  const existingCookie = sessionCookieFor(context);
  const response = await providerFetch(context, url, {
    headers: {
      ...BASE_HEADERS,
      Accept: "application/json",
      ...(existingCookie ? { Cookie: existingCookie } : {}),
    },
    signal: directStreamFetchSignal(context.signal, REQUEST_TIMEOUT_MS),
  });
  const cookie = storeSessionCookie(context, response);
  if (!response.ok) {
    const status = response.status;
    await response.body?.cancel().catch(() => undefined);
    throw new ProviderHttpError({
      providerId: ANICLOVER_PROVIDER_ID,
      stage: "stream",
      status,
      message: `Aniclover stream returned HTTP ${status}`,
      code: httpStatusToResolveErrorCode(status),
      retryable: httpStatusIsRetryable(status),
    });
  }
  const body = await readJsonObjectBody<unknown>(response);
  const parsed = anicloverAnswerSchema.safeParse(body);
  if (!parsed.success || !parsed.data.ok) return null;

  const streamUrl = resolveAnicloverUrl(parsed.data.streamUrl);
  if (!streamUrl) return null;

  const mediaHeaders: Record<string, string> = {
    ...BASE_HEADERS,
    ...(cookie ? { Cookie: cookie } : {}),
  };

  const { qualityClass, audioLanguages } = await describeHlsPlaylist(context, streamUrl, {
    timeoutMs: PLAYLIST_TIMEOUT_MS,
    headers: mediaHeaders,
  });

  const resolvedAudio: "sub" | "dub" =
    parsed.data.track === "dub" ? "dub" : parsed.data.track === "sub" ? "sub" : requestedAudio;
  const sourceKey = `${resolvedAudio}-aniclover`;
  const subtitles = collectSubtitles(parsed.data.subtitles ?? [], sourceKey);
  const subtitleLanguages = [
    ...new Set(subtitles.flatMap((row) => (row.language ? [row.language] : []))),
  ];
  const resolvedLanguages =
    audioLanguages.length > 0 ? audioLanguages : [resolvedAudio === "dub" ? "en" : "ja"];

  return {
    streams: [
      {
        sourceKey,
        sourceLabel: `${resolvedAudio === "dub" ? "Dub" : "Sub"} Aniclover`,
        url: streamUrl,
        headers: mediaHeaders,
        qualityHint: qualityLabelForClass(qualityClass),
        protocol: "hls",
        audioLanguages: resolvedLanguages,
        presentation: resolvedAudio,
        subtitleDelivery: subtitles.length > 0 ? "external" : undefined,
        subtitleLanguages,
        metadata: {
          audioMode: resolvedAudio,
          ...(parsed.data.intro ? { intro: parsed.data.intro } : {}),
          ...(parsed.data.outro ? { outro: parsed.data.outro } : {}),
        },
      },
    ],
    subtitles,
    externalIds: { anilistId },
  };
}

async function resolveAniclover(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
): Promise<ProviderResolveResult> {
  const anilistId = resolveAnilistCatalogId(input.title);
  const { catalogMode: audio } = resolveAnimeAudioIntent(
    input.preferredAudioLanguage ?? input.preferredPresentation ?? "original",
  );
  const episode = selectProviderEpisodeNumber(input.episode);

  return resolveMultiSourceProvider({
    providerId: ANICLOVER_PROVIDER_ID,
    label: "Aniclover",
    input,
    context,
    supportedMediaKinds: ["anime"],
    unsupportedMessage: "Aniclover only supports anime",
    requireVerifiedStream: true,
    maxGateProbes: 1,
    resolveGateTimeoutMs: 6_000,
    fetchPayload: async () => {
      if (!anilistId) return null;
      return fetchPayload(context, anilistId, episode, audio);
    },
  });
}

export const anicloverProviderModule: CoreProviderModule = {
  providerId: ANICLOVER_PROVIDER_ID,
  manifest: anicloverManifest,
  resolve: resolveAniclover,
};
