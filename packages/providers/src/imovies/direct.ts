import type { CoreProviderModule } from "@kunai/core";
import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { resolveTmdbCatalogId } from "../shared/catalog-id";
import { describeHlsPlaylist, qualityLabelForClass } from "../shared/hls-ladder";
import {
  resolveMultiSourceProvider,
  type MultiSourceResolvePayload,
  type MultiSourceStreamInput,
  type MultiSourceSubtitleInput,
} from "../shared/multi-source-resolver";
import { createProviderJsonFetch } from "../shared/provider-json-fetch";
import { normalizeIsoLanguageCode } from "../shared/subtitle-helpers";
import { CHROME_137_USER_AGENT } from "../shared/user-agent";
import { IMOVIES_PROVIDER_ID, imoviesManifest } from "./manifest";

export { IMOVIES_PROVIDER_ID };

const IMOVIES_ORIGIN = "https://imovies.st";
const IMOVIES_API_BASE = `${IMOVIES_ORIGIN}/api`;
const PLAYBACK_HEADERS = {
  Referer: `${IMOVIES_ORIGIN}/`,
  "User-Agent": CHROME_137_USER_AGENT,
};

const fetchImoviesJson = createProviderJsonFetch({
  providerId: IMOVIES_PROVIDER_ID,
  label: "iMovies",
  origin: IMOVIES_ORIGIN,
  userAgent: CHROME_137_USER_AGENT,
  timeoutMs: 12_000,
});

interface ImoviesSubtitleRow {
  readonly url?: string;
  readonly lang?: string;
  readonly language?: string;
  readonly label?: string;
  readonly format?: string;
}

interface ImoviesSourceRow {
  readonly id?: string;
  readonly name?: string;
  readonly label?: string;
  readonly type?: string;
  readonly url?: string;
  readonly quality?: string;
  readonly resolvePath?: string;
  readonly subtitles?: readonly ImoviesSubtitleRow[];
}

interface ImoviesStreamResponse {
  readonly sources?: readonly ImoviesSourceRow[];
}

interface ImoviesDirectResolveResponse {
  readonly status?: string;
  readonly source?: ImoviesSourceRow;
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
  if (input.mediaKind === "movie") {
    return `${IMOVIES_API_BASE}/stream/movie/${tmdbId}`;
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
  return `${IMOVIES_API_BASE}/stream/tv/${tmdbId}/${season}/${episode}`;
}

function qualityFromLabel(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  if (/\b(?:2160p|4k|uhd)\b/i.test(raw)) return "2160p";
  if (/\b1080p\b/i.test(raw)) return "1080p";
  if (/\b720p\b/i.test(raw)) return "720p";
  if (/\b480p\b/i.test(raw)) return "480p";
  return undefined;
}

function sourceKeyFromRow(row: ImoviesSourceRow): string {
  const raw = (row.id ?? row.name ?? "imovies")
    .trim()
    .toLowerCase()
    .replace(/^server-direct-/, "")
    .replace(/-tv$/, "");
  return raw.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "imovies";
}

function collectSubtitles(
  rows: readonly ImoviesSubtitleRow[] | undefined,
  sourceKey: string,
): MultiSourceSubtitleInput[] {
  const out: MultiSourceSubtitleInput[] = [];
  for (const sub of rows ?? []) {
    const href = safeHttpsUrl(sub.url);
    if (!href) continue;
    const rawLang = (sub.language ?? sub.lang ?? sub.label)?.trim();
    if (!rawLang || rawLang.toLowerCase() === "und") continue;
    const language = normalizeIsoLanguageCode(rawLang);
    if (!language) continue;
    out.push({
      sourceKey,
      url: href,
      language,
      label: sub.label?.trim() || language,
      type: sub.format?.trim().toLowerCase() || "vtt",
    });
  }
  return out;
}

async function resolvePrimeRow(
  context: ProviderRuntimeContext,
  row: ImoviesSourceRow,
): Promise<ImoviesSourceRow | null> {
  const resolvePath = row.resolvePath?.trim();
  if (!resolvePath || !resolvePath.startsWith("/stream/direct/")) return null;
  try {
    const resolved = await fetchImoviesJson<ImoviesDirectResolveResponse>(
      context,
      `${IMOVIES_API_BASE}${resolvePath}`,
      "prime-resolve",
    );
    if (resolved?.status !== "ready" || !resolved.source?.url) return null;
    return resolved.source;
  } catch (error) {
    if (context.signal?.aborted) throw error;
    // Prime answers "busy" transiently; let direct HLS siblings fill the request.
    return null;
  }
}

async function fetchPayload(
  input: ProviderResolveInput,
  context: ProviderRuntimeContext,
): Promise<MultiSourceResolvePayload | null> {
  const tmdbId = resolveTmdbCatalogId(input.title);
  if (!tmdbId) return null;
  const url = buildStreamUrl(input, tmdbId);
  if (!url) return null;

  const data = await fetchImoviesJson<ImoviesStreamResponse>(context, url, "stream");
  if (!data || !Array.isArray(data.sources) || data.sources.length === 0) return null;

  const hlsRows = data.sources.filter((row) => row.type?.toLowerCase() === "hls");
  const primeEntry = hlsRows.find(
    (row) => row.resolvePath && (row.id ?? "").toLowerCase().includes("prime"),
  );
  const primeResolved = primeEntry ? await resolvePrimeRow(context, primeEntry) : null;

  const candidates: ImoviesSourceRow[] = [];
  if (primeResolved) candidates.push(primeResolved);
  for (const row of hlsRows) {
    if (row === primeEntry) continue;
    if (!row.url) continue;
    candidates.push(row);
  }

  const seen = new Set<string>();
  const streams: MultiSourceStreamInput[] = [];
  const subtitles: MultiSourceSubtitleInput[] = [];

  // A slow optional quality lookup used to hold every later server behind
  // it. Keep requests bounded and assemble the results in catalog order.
  const unique = candidates.flatMap((row) => {
    const href = safeHttpsUrl(row.url);
    if (!href || seen.has(href)) return [];
    seen.add(href);
    return [{ row, href, sourceKey: sourceKeyFromRow(row) }];
  });
  const batchSize = 3;
  for (let at = 0; at < unique.length; at += batchSize) {
    context.signal?.throwIfAborted();
    const described = await Promise.all(
      unique.slice(at, at + batchSize).map(async (entry) => {
        const hint = qualityFromLabel(entry.row.quality);
        const playlist =
          !hint || entry.sourceKey === "prime"
            ? await describeHlsPlaylist(context, entry.href, {
                timeoutMs: 6_000,
                headers: PLAYBACK_HEADERS,
              })
            : undefined;
        return {
          ...entry,
          qualityHint: qualityLabelForClass(playlist?.qualityClass) ?? hint,
          audioLanguages: playlist?.audioLanguages.length ? playlist.audioLanguages : undefined,
        };
      }),
    );
    for (const { row, href, sourceKey, qualityHint, audioLanguages } of described) {
      const rowSubs = collectSubtitles(row.subtitles, sourceKey);
      subtitles.push(...rowSubs);
      streams.push({
        sourceKey,
        sourceLabel: row.label?.trim() || row.name?.trim() || sourceKey,
        url: href,
        qualityHint,
        protocol: "hls",
        audioLanguages,
        subtitleDelivery: rowSubs.length > 0 ? "external" : undefined,
        headers: PLAYBACK_HEADERS,
        metadata: { sourceId: row.id ?? sourceKey },
      });
    }
  }
  if (streams.length === 0) return null;

  // Prefer Prime (media2.thugtv.st, distinct backend) ahead of MovieBox and Citadel.
  streams.sort((a, b) => {
    const rank = (key: string) => (key === "prime" ? 2 : key === "moviebox" ? 1 : 0);
    return rank(b.sourceKey) - rank(a.sourceKey);
  });

  return {
    streams,
    subtitles,
    externalIds: { tmdbId: String(tmdbId) },
  };
}

export const imoviesProviderModule: CoreProviderModule = {
  providerId: IMOVIES_PROVIDER_ID,
  manifest: imoviesManifest,
  resolve(input, context) {
    return resolveMultiSourceProvider({
      providerId: IMOVIES_PROVIDER_ID,
      label: "iMovies",
      input,
      context,
      supportedMediaKinds: ["movie", "series"],
      unsupportedMessage: "iMovies only supports movie and series titles",
      requireVerifiedStream: true,
      maxGateProbes: 4,
      resolveGateTimeoutMs: 8_000,
      fetchPayload: () => fetchPayload(input, context),
    });
  },
};
