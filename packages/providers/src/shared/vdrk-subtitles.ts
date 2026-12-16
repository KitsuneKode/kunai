import { isJsonString } from "@kunai/types";
import type { ProviderId, ProviderRuntimeContext, SubtitleCandidate } from "@kunai/types";

import { readJsonObjectBody } from "./json-body";
import { inferSubtitleFormat, normalizeIsoLanguageCode } from "./subtitle-helpers";

const VDRK_SUBTITLES_BASE = "https://sub.vdrk.site/v1";
const NATSUKI_SUBTITLES_BASE = "https://natsuki.hls.lol/subs";
const NATSUKI_REFERER = "https://vidora.ac/";
const NATSUKI_ORIGIN = "https://vidora.ac";
const VDRK_TIMEOUT_MS = 1_500;
const VDRK_MAX_TRACKS = 20;

export interface VdrkSubtitleTrack {
  readonly url: string;
  readonly language?: string;
  readonly label: string;
}

interface RawVdrkRow {
  readonly label?: unknown;
  readonly file?: unknown;
}

interface RawNatsukiRow {
  readonly language?: unknown;
  readonly langCode?: unknown;
  readonly url?: unknown;
  readonly fileName?: unknown;
}

function parseVdrkLanguage(label: string): string | undefined {
  const cleaned = label
    .replace(/\s*\([^)]*\)/g, "")
    .replace(/\d+$/, "")
    .trim();
  return normalizeIsoLanguageCode(cleaned || label);
}

function normalizeTrackList(
  raw: readonly { readonly url: string; readonly label: string; readonly langHint?: string }[],
): readonly VdrkSubtitleTrack[] {
  const seenByLang = new Map<string, number>();
  const tracks: VdrkSubtitleTrack[] = [];
  for (const row of raw) {
    if (!row.url.startsWith("https://")) continue;
    const label = row.label.trim();
    if (!label) continue;
    const language =
      (row.langHint ? normalizeIsoLanguageCode(row.langHint) : undefined) ??
      parseVdrkLanguage(label);
    const bucket = language ?? label.toLowerCase();
    const count = seenByLang.get(bucket) ?? 0;
    if (count >= 2) continue;
    seenByLang.set(bucket, count + 1);
    tracks.push({ url: row.url, language, label });
  }
  tracks.sort((a, b) => {
    const aEn = a.language === "en" ? 0 : 1;
    const bEn = b.language === "en" ? 0 : 1;
    return aEn - bEn;
  });
  return tracks.slice(0, VDRK_MAX_TRACKS);
}

async function fetchNatsukiSubtitles(input: {
  readonly mediaKind: "movie" | "series";
  readonly tmdbIdStr: string;
  readonly season?: number;
  readonly episode?: number;
  readonly fetchImpl: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  readonly signal: AbortSignal;
  readonly headers?: Readonly<Record<string, string>>;
}): Promise<readonly VdrkSubtitleTrack[]> {
  const params = new URLSearchParams({ tmdbId: input.tmdbIdStr });
  if (input.mediaKind === "series") {
    params.set("season", String(input.season ?? 1));
    params.set("episode", String(input.episode ?? 1));
  }
  try {
    const response = await input.fetchImpl(`${NATSUKI_SUBTITLES_BASE}?${params.toString()}`, {
      headers: {
        Accept: "application/json",
        ...input.headers,
        Referer: NATSUKI_REFERER,
        Origin: NATSUKI_ORIGIN,
      },
      signal: input.signal,
    });
    if (!response.ok) return [];
    const body = await readJsonObjectBody<{ readonly subtitles?: readonly RawNatsukiRow[] }>(
      response,
    );
    if (!Array.isArray(body?.subtitles)) return [];
    const rows: { url: string; label: string; langHint?: string }[] = [];
    for (const row of body.subtitles) {
      if (!isJsonString(row?.url)) continue;
      const label =
        isJsonString(row.language) && row.language.trim()
          ? row.language.trim()
          : isJsonString(row.fileName) && row.fileName.trim()
            ? row.fileName.trim()
            : isJsonString(row.langCode)
              ? row.langCode.trim()
              : "";
      if (!label) continue;
      rows.push({
        url: row.url,
        label,
        langHint: isJsonString(row.langCode) ? row.langCode : undefined,
      });
    }
    return normalizeTrackList(rows);
  } catch {
    return [];
  }
}

/**
 * Bounded sidecar subtitle lookup against `sub.vdrk.site` (with `natsuki.hls.lol`
 * fallback on empty/failed lookup) for TMDB movie/TV providers whose stream lanes
 * ship no soft subtitles. Fails closed to `[]` on any error or timeout so it never
 * stalls or breaks video resolution.
 */
export async function fetchVdrkSubtitles(input: {
  readonly mediaKind: "movie" | "series";
  readonly tmdbId: string | number;
  readonly season?: number;
  readonly episode?: number;
  readonly context: ProviderRuntimeContext;
  readonly timeoutMs?: number;
  readonly headers?: Readonly<Record<string, string>>;
}): Promise<readonly VdrkSubtitleTrack[]> {
  if (input.context.signal?.aborted) return [];
  const tmdbIdStr = String(input.tmdbId);
  const path =
    input.mediaKind === "movie"
      ? `movie/${encodeURIComponent(tmdbIdStr)}`
      : `tv/${encodeURIComponent(tmdbIdStr)}/${input.season ?? 1}/${input.episode ?? 1}`;
  const url = `${VDRK_SUBTITLES_BASE}/${path}`;
  const timeoutSignal = AbortSignal.timeout(input.timeoutMs ?? VDRK_TIMEOUT_MS);
  const signal = input.context.signal
    ? AbortSignal.any([input.context.signal, timeoutSignal])
    : timeoutSignal;
  const fetchImpl = input.context.fetch?.fetch.bind(input.context.fetch) ?? fetch;
  try {
    const response = await fetchImpl(url, {
      headers: { Accept: "application/json", ...input.headers },
      signal,
    });
    if (response.ok) {
      const rows = await readJsonObjectBody<readonly RawVdrkRow[]>(response);
      if (Array.isArray(rows)) {
        const parsed = normalizeTrackList(
          rows
            .filter(
              (row): row is { readonly file: string; readonly label: string } =>
                isJsonString(row?.file) && isJsonString(row?.label),
            )
            .map((row) => ({ url: row.file, label: row.label })),
        );
        if (parsed.length > 0) return parsed;
      }
    }
  } catch {
    if (signal.aborted) return [];
  }
  if (signal.aborted) return [];
  const hasCustomOriginOrReferer = Boolean(
    input.headers &&
    Object.keys(input.headers).some((k) => {
      const lower = k.toLowerCase();
      return lower === "referer" || lower === "origin";
    }),
  );
  if (hasCustomOriginOrReferer) return [];
  return fetchNatsukiSubtitles({
    mediaKind: input.mediaKind,
    tmdbIdStr,
    season: input.season,
    episode: input.episode,
    fetchImpl,
    signal,
    headers: input.headers,
  });
}

export async function enrichVdrkSubtitleCandidates(input: {
  readonly existing: readonly SubtitleCandidate[];
  readonly providerId: ProviderId;
  readonly sourceId?: string;
  readonly mediaKind: "movie" | "series";
  readonly tmdbId: string | number;
  readonly season?: number;
  readonly episode?: number;
  readonly context: ProviderRuntimeContext;
  readonly timeoutMs?: number;
}): Promise<SubtitleCandidate[]> {
  if (input.existing.length > 0) return [...input.existing];
  const tracks = await fetchVdrkSubtitles(input);
  return tracks.map((track, index) => ({
    id: `${input.providerId}:vdrk:${index}`,
    providerId: input.providerId,
    sourceId: input.sourceId,
    url: track.url,
    language: track.language ?? "en",
    label: track.label,
    format: inferSubtitleFormat(track.url),
    source: "provider" as const,
    confidence: 0.7,
    cachePolicy: {
      scope: "local" as const,
      ttlClass: "subtitle-list" as const,
      keyParts: [
        input.providerId,
        "vdrk",
        String(input.tmdbId),
        String(input.season ?? 1),
        String(input.episode ?? 1),
      ],
    },
  }));
}
