import type { CoreProviderModule } from "@kunai/core";
import type {
  ProviderResolveInput,
  ProviderResolveResult,
  ProviderRuntimeContext,
} from "@kunai/types";
import { z } from "zod";

import { resolveAnimeAudioIntent } from "../shared/anime-audio-intent";
import { resolveAnilistCatalogId } from "../shared/catalog-id";
import { describeHlsPlaylist, qualityLabelForClass } from "../shared/hls-ladder";
import {
  resolveMultiSourceProvider,
  type MultiSourceResolvePayload,
  type MultiSourceSubtitleInput,
} from "../shared/multi-source-resolver";
import { selectProviderEpisodeNumber } from "../shared/provider-episode-number";
import { createProviderJsonFetch } from "../shared/provider-json-fetch";
import { normalizeIsoLanguageCode } from "../shared/subtitle-helpers";
import { CHROME_137_USER_AGENT } from "../shared/user-agent";
import { KOIANIME_PROVIDER_ID, koianimeManifest } from "./manifest";

export { KOIANIME_PROVIDER_ID };

const SITE_ORIGIN = "https://koianime.lol";
const PROXY_PATH_PREFIX = "/api/koi/proxy/m3u8";
const DEFAULT_PROVIDER_SLOT = "hd1";
const REQUEST_TIMEOUT_MS = 10_000;
const PLAYLIST_TIMEOUT_MS = 5_000;

const MEDIA_HEADERS: Readonly<Record<string, string>> = {
  Origin: SITE_ORIGIN,
  Referer: `${SITE_ORIGIN}/`,
  "User-Agent": CHROME_137_USER_AGENT,
};

const fetchJson = createProviderJsonFetch({
  providerId: KOIANIME_PROVIDER_ID,
  label: "KOIanime",
  origin: SITE_ORIGIN,
  userAgent: CHROME_137_USER_AGENT,
  timeoutMs: REQUEST_TIMEOUT_MS,
});

const sourceRowSchema = z.object({
  url: z.string(),
  type: z.string().nullish(),
  quality: z.string().nullish(),
});

const subtitleRowSchema = z.object({
  url: z.string(),
  lang: z.string().nullish(),
  label: z.string().nullish(),
});

const koianimeAnswerSchema = z.object({
  sources: z.array(sourceRowSchema).default([]),
  subtitles: z.array(subtitleRowSchema).nullish(),
  server: z.string().nullish(),
  provider: z.string().nullish(),
});

type SubtitleRow = z.infer<typeof subtitleRowSchema>;

/** Prefer full translations over signs/songs, forced tracks, OCR, and AI dubtitles. */
function subtitlePriority(label: string): number {
  const lower = label.toLowerCase();
  if (/signs\s*(?:&|and)\s*songs|\bforced\b/.test(lower)) return 2;
  if (/dubtitle|\bai\b|\bocr\b/.test(lower)) return 1;
  return 0;
}

/** `English (Full Subtitles [9volt])` -> `en`; falls back to file name suffix (`_eng_3.ass`). */
export function koianimeSubtitleLanguage(row: SubtitleRow): string | undefined {
  const fromFile = /_([a-z]{3})_\d+\.(?:ass|srt|vtt)(?:\?|$)/i.exec(row.url)?.[1];
  const candidates = [row.lang, row.label, fromFile];
  for (const raw of candidates) {
    if (!raw) continue;
    const base = raw.split("(")[0]?.trim();
    const language = normalizeIsoLanguageCode(base || raw);
    if (language) return language;
  }
  return undefined;
}

function subtitleFormat(url: string): string {
  const pathname = URL.canParse(url) ? new URL(url).pathname : url;
  return /\.(ass|srt|vtt)$/i.exec(pathname)?.[1]?.toLowerCase() ?? "vtt";
}

function collectSubtitles(
  rows: readonly SubtitleRow[],
  sourceKey: string,
): MultiSourceSubtitleInput[] {
  const usable = rows
    .filter((row) => /^https:\/\//i.test(row.url) && URL.canParse(row.url))
    .map((row, index) => {
      const label = row.label?.trim() || row.lang?.trim() || "";
      return { row, index, label, rank: subtitlePriority(label) };
    });
  usable.sort((a, b) => a.rank - b.rank || a.index - b.index);
  return usable.flatMap(({ row, label }) => {
    const language = koianimeSubtitleLanguage(row);
    if (!language) return [];
    return [
      {
        sourceKey,
        url: row.url,
        language,
        label: label || undefined,
        type: subtitleFormat(row.url),
      },
    ];
  });
}

function resolveStreamUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.startsWith(PROXY_PATH_PREFIX)) return `${SITE_ORIGIN}${trimmed}`;
  if (/^https:\/\//i.test(trimmed)) return trimmed;
  return null;
}

async function fetchPayload(
  context: ProviderRuntimeContext,
  anilistId: string,
  episode: number,
  audio: "sub" | "dub",
): Promise<MultiSourceResolvePayload | null> {
  const url = `${SITE_ORIGIN}/api/koi/sources?provider=${DEFAULT_PROVIDER_SLOT}&id=${encodeURIComponent(anilistId)}&ep=${episode}&type=${audio}`;
  const body = await fetchJson<unknown>(context, url, "sources");
  const parsed = koianimeAnswerSchema.safeParse(body);
  if (!parsed.success) return null;

  const candidate = parsed.data.sources.find(
    (row) => row.type !== "iframe" && resolveStreamUrl(row.url) !== null,
  );
  const streamUrl = candidate ? resolveStreamUrl(candidate.url) : null;
  if (!streamUrl) return null;

  const { qualityClass, audioLanguages } = await describeHlsPlaylist(context, streamUrl, {
    timeoutMs: PLAYLIST_TIMEOUT_MS,
    headers: MEDIA_HEADERS,
  });

  const server = parsed.data.server?.trim() || DEFAULT_PROVIDER_SLOT;
  const sourceKey = `${audio}-${server}`;
  const subtitles = collectSubtitles(parsed.data.subtitles ?? [], sourceKey);
  const subtitleLanguages = [
    ...new Set(subtitles.flatMap((row) => (row.language ? [row.language] : []))),
  ];
  const resolvedAudio =
    audioLanguages.length > 0 ? audioLanguages : [audio === "dub" ? "en" : "ja"];

  return {
    streams: [
      {
        sourceKey,
        sourceLabel: `${audio === "dub" ? "Dub" : "Sub"} ${server}`,
        url: streamUrl,
        headers: { ...MEDIA_HEADERS },
        qualityHint: qualityLabelForClass(qualityClass),
        protocol: "hls",
        audioLanguages: resolvedAudio,
        presentation: audio,
        subtitleDelivery: subtitles.length > 0 ? "external" : undefined,
        subtitleLanguages,
        metadata: {
          audioMode: audio,
          server,
          upstreamSlot: DEFAULT_PROVIDER_SLOT,
        },
      },
    ],
    subtitles,
    externalIds: { anilistId },
  };
}

async function resolveKoianime(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
): Promise<ProviderResolveResult> {
  const anilistId = resolveAnilistCatalogId(input.title);
  const { catalogMode: audio } = resolveAnimeAudioIntent(
    input.preferredAudioLanguage ?? input.preferredPresentation ?? "original",
  );
  const episode = selectProviderEpisodeNumber(input.episode);

  return resolveMultiSourceProvider({
    providerId: KOIANIME_PROVIDER_ID,
    label: "KOIanime",
    input,
    context,
    supportedMediaKinds: ["anime"],
    unsupportedMessage: "KOIanime only supports anime",
    requireVerifiedStream: true,
    maxGateProbes: 1,
    resolveGateTimeoutMs: 8_000,
    fetchPayload: async () => {
      if (!anilistId) return null;
      return fetchPayload(context, anilistId, episode, audio);
    },
  });
}

export const koianimeProviderModule: CoreProviderModule = {
  providerId: KOIANIME_PROVIDER_ID,
  manifest: koianimeManifest,
  resolve: resolveKoianime,
};
