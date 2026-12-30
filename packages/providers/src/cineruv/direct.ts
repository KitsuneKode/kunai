import type { CoreProviderModule } from "@kunai/core";
import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { resolveTmdbCatalogId } from "../shared/catalog-id";
import {
  resolveMultiSourceProvider,
  type MultiSourceResolvePayload,
  type MultiSourceStreamInput,
  type MultiSourceSubtitleInput,
} from "../shared/multi-source-resolver";
import { createProviderJsonFetch } from "../shared/provider-json-fetch";
import { normalizeIsoLanguageCode } from "../shared/subtitle-helpers";
import { CHROME_137_USER_AGENT } from "../shared/user-agent";
import { CINERUV_PROVIDER_ID, cineruvManifest } from "./manifest";

export { CINERUV_PROVIDER_ID };

const CINERUV_ORIGIN = "https://cineruv.website";
const CINERUV_API_BASE = "https://api.cineruv.website/api";
const PLAYBACK_HEADERS = {
  Referer: `${CINERUV_ORIGIN}/`,
  "User-Agent": CHROME_137_USER_AGENT,
};

const fetchCineruvJson = createProviderJsonFetch({
  providerId: CINERUV_PROVIDER_ID,
  label: "Cineruv",
  origin: CINERUV_ORIGIN,
  userAgent: CHROME_137_USER_AGENT,
  timeoutMs: 18_000,
});

interface CineruvSourceRow {
  readonly id?: string;
  readonly name?: string;
  readonly url?: string;
  readonly type?: string;
  readonly quality?: string;
}

interface CineruvSubtitleRow {
  readonly url?: string;
  readonly language?: string;
  readonly label?: string;
  readonly format?: string;
}

interface CineruvStreamResponse {
  readonly success?: boolean;
  readonly language?: string;
  readonly primarySources?: readonly CineruvSourceRow[];
  readonly allProviders?: Readonly<Record<string, readonly CineruvSourceRow[] | undefined>>;
  readonly subtitles?: readonly CineruvSubtitleRow[];
}

function safeHttpsUrl(raw: string | undefined): string | undefined {
  if (!raw || !URL.canParse(raw)) return undefined;
  const parsed = new URL(raw);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) {
    return undefined;
  }
  return parsed.href;
}

function buildStreamUrl(input: ProviderResolveInput, tmdbId: number): string | undefined {
  const params = new URLSearchParams({
    tmdbId: String(tmdbId),
    type: input.mediaKind === "series" ? "tv" : "movie",
  });
  const title = input.title.title.trim();
  if (title) params.set("title", title);
  if (input.title.year && /^\d{4}$/.test(String(input.title.year))) {
    params.set("year", String(input.title.year));
  }
  if (input.mediaKind === "series") {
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
    params.set("season", String(season));
    params.set("episode", String(episode));
  }
  return `${CINERUV_API_BASE}/stream?${params}`;
}

function isDuplicateUpstream(source: CineruvSourceRow): boolean {
  const id = (source.id ?? "").toLowerCase();
  const name = (source.name ?? "").toLowerCase();
  return id.startsWith("vidrock") || name.includes("vidrock");
}

function qualityFromRow(row: CineruvSourceRow): string | undefined {
  const combined = `${row.quality ?? ""} ${row.name ?? ""}`;
  if (/\b(?:2160p|4k|uhd)\b/i.test(combined)) return "2160p";
  if (/\b1080p\b/i.test(combined)) return "1080p";
  if (/\b720p\b/i.test(combined)) return "720p";
  if (/\b480p\b/i.test(combined)) return "480p";
  if (/\b360p\b/i.test(combined)) return "360p";
  return undefined;
}

function sourceKeyFromRow(row: CineruvSourceRow): string {
  const raw = (row.id ?? row.name ?? "cineruv").trim().toLowerCase();
  return raw.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "cineruv";
}

function laneReliabilityRank(sourceKey: string): number {
  if (sourceKey.startsWith("cinejoy-polaris")) return 3;
  if (sourceKey.startsWith("vidzee")) return 2;
  if (sourceKey.startsWith("cinejoy")) return 0;
  return 1;
}

function collectSources(
  data: CineruvStreamResponse,
): Array<CineruvSourceRow & { readonly url: string }> {
  const out: Array<CineruvSourceRow & { readonly url: string }> = [];
  const seen = new Set<string>();
  const add = (row: CineruvSourceRow | undefined) => {
    if (!row || isDuplicateUpstream(row)) return;
    const href = safeHttpsUrl(row.url);
    if (!href || seen.has(href)) return;
    seen.add(href);
    out.push({ ...row, url: href });
  };
  for (const row of data.primarySources ?? []) add(row);
  for (const list of Object.values(data.allProviders ?? {})) {
    if (!Array.isArray(list)) continue;
    for (const row of list) add(row);
  }
  return out;
}

async function fetchPayload(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
): Promise<MultiSourceResolvePayload | null> {
  const tmdbId = resolveTmdbCatalogId(input.title);
  if (!tmdbId) return null;
  const url = buildStreamUrl(input, tmdbId);
  if (!url) return null;

  const data = await fetchCineruvJson<CineruvStreamResponse>(context, url, "stream");
  if (!data || data.success === false) return null;

  const rows = collectSources(data);
  if (rows.length === 0) return null;

  const defaultLang = normalizeIsoLanguageCode(data.language) ?? undefined;
  const streams: MultiSourceStreamInput[] = rows.map((row) => {
    const sourceKey = sourceKeyFromRow(row);
    const protocol = row.type?.toLowerCase() === "mp4" ? "mp4" : "hls";
    return {
      sourceKey,
      sourceLabel: row.name?.trim() || sourceKey,
      url: row.url,
      qualityHint: qualityFromRow(row),
      protocol,
      audioLanguages: defaultLang ? [defaultLang] : undefined,
      subtitleDelivery: "external",
      headers: PLAYBACK_HEADERS,
      metadata: { sourceId: row.id ?? sourceKey },
    };
  });

  // Prefer clean MPEG-TS HLS lanes in order of playback reliability when quality
  // ties: CineJoy Polaris (fast MPEG-TS) ahead of VidZee and other clean lanes,
  // with CineJoy Ultra (fMP4/Nebula, prone to mpv stalls) as last-resort fallback.
  streams.sort((a, b) => laneReliabilityRank(b.sourceKey) - laneReliabilityRank(a.sourceKey));

  const subtitles: MultiSourceSubtitleInput[] = [];
  for (const sub of data.subtitles ?? []) {
    const href = safeHttpsUrl(sub.url);
    if (!href) continue;
    const lang = normalizeIsoLanguageCode(sub.language ?? sub.label) ?? undefined;
    if (!lang && sub.language?.toLowerCase() === "und") continue;
    subtitles.push({
      url: href,
      language: lang ?? sub.language,
      label: sub.label ?? sub.language,
      type: sub.format ?? href,
    });
  }

  return {
    streams,
    subtitles,
    externalIds: { tmdbId: String(tmdbId) },
  };
}

export const cineruvProviderModule: CoreProviderModule = {
  providerId: CINERUV_PROVIDER_ID,
  manifest: cineruvManifest,
  resolve(input, context) {
    return resolveMultiSourceProvider({
      providerId: CINERUV_PROVIDER_ID,
      label: "Cineruv",
      input,
      context,
      supportedMediaKinds: ["movie", "series"],
      unsupportedMessage: "Cineruv only supports movie and series titles",
      requireVerifiedStream: true,
      maxGateProbes: 6,
      resolveGateTimeoutMs: 8_000,
      fetchPayload: () => fetchPayload(input, context),
    });
  },
};
