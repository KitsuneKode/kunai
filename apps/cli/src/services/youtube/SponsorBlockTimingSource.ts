import { createHash } from "node:crypto";

import type {
  EpisodeInfo,
  PlaybackTimingMetadata,
  PlaybackTimingSegment,
  TitleInfo,
} from "@/domain/types";
import {
  classifyTimingHttpStatus,
  classifyTimingThrownError,
  type PlaybackTimingFetchContext,
  type PlaybackTimingSource,
  type PlaybackTimingSourceFetchResult,
  type TimingContentMode,
} from "@/infra/timing";
import { setBoundedMapEntry } from "@kunai/core";
import { getYoutubeProviderConfig, parseYoutubeCatalogId } from "@kunai/providers/youtube";
import { isJsonNumber, isJsonObject, isJsonString, type JsonValue } from "@kunai/types";

const SPONSORBLOCK_API_BASE = "https://sponsor.ajay.app/api/skipSegments";
const SPONSORBLOCK_TIMEOUT_MS = 3_500;
const SPONSORBLOCK_CACHE_TTL_MS = 15 * 60 * 1000;
const SPONSORBLOCK_CACHE_MAX_ENTRIES = 64;

const CATEGORY_LABELS = new Map<string, string>([
  ["sponsor", "Sponsor"],
  ["selfpromo", "Self-promo"],
  ["interaction", "Interaction"],
  ["intro", "Intro"],
  ["outro", "Outro"],
  ["preview", "Preview"],
  ["music_offtopic", "Off-topic"],
  ["filler", "Filler"],
]);

const ALL_CATEGORIES = [...CATEGORY_LABELS.keys()];

/** Parse a comma-separated SponsorBlock category list; empty disables SponsorBlock. */
export function parseSponsorBlockCategories(raw: string | undefined): readonly string[] {
  const trimmed = raw?.trim();
  if (!trimmed) return [];
  const out = new Set<string>();
  const excluded = new Set<string>();
  for (const part of trimmed.split(",")) {
    const key = part.trim().toLowerCase();
    if (!key || key === "none" || key === "off") continue;
    // yt-dlp reads the same setting, and there `all,-filler` leaves filler alone.
    if (key.startsWith("-")) {
      excluded.add(key.slice(1));
      continue;
    }
    if (key === "all" || key === "default") {
      for (const category of ALL_CATEGORIES) out.add(category);
      continue;
    }
    if (CATEGORY_LABELS.has(key)) out.add(key);
  }
  return [...out].filter((category) => !excluded.has(category));
}

export function sponsorBlockHashPrefix(videoId: string): string {
  return createHash("sha256").update(videoId).digest("hex").slice(0, 4);
}

type CacheEntry = {
  readonly expiresAt: number;
  readonly segments: readonly PlaybackTimingSegment[];
};

const sponsorBlockCache = new Map<string, CacheEntry>();

export function clearSponsorBlockCache(): void {
  sponsorBlockCache.clear();
}

export type FetchSponsorBlockOptions = {
  readonly signal?: AbortSignal;
  readonly fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
  readonly now?: () => number;
  readonly timeoutMs?: number;
};

/**
 * Fetch SponsorBlock skip segments using privacy-preserving 4-hex-char SHA-256
 * hash prefixes (k-anonymity) and validate finite, ordered, non-overlapping spans.
 */
export async function fetchSponsorBlockSegments(
  videoId: string,
  categories: readonly string[],
  options: FetchSponsorBlockOptions = {},
): Promise<{
  readonly segments: readonly PlaybackTimingSegment[];
  readonly status?: number;
}> {
  if (!/^[\w-]{11}$/.test(videoId) || categories.length === 0) {
    return { segments: [] };
  }
  const now = options.now ?? Date.now;
  const cacheKey = `${videoId}:${[...categories].sort().join(",")}`;
  const cached = sponsorBlockCache.get(cacheKey);
  if (cached && cached.expiresAt > now()) {
    return { segments: cached.segments };
  }

  const prefix = sponsorBlockHashPrefix(videoId);
  const query = encodeURIComponent(JSON.stringify(categories));
  const url = `${SPONSORBLOCK_API_BASE}/${prefix}?categories=${query}`;
  const timeoutMs = options.timeoutMs ?? SPONSORBLOCK_TIMEOUT_MS;
  const signal = options.signal
    ? AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs);

  const response = await (options.fetchImpl ?? fetch)(url, {
    signal,
    headers: { Accept: "application/json" },
  });
  if (response.status === 404) {
    await response.body?.cancel().catch(() => undefined);
    setBoundedMapEntry(
      sponsorBlockCache,
      cacheKey,
      { expiresAt: now() + SPONSORBLOCK_CACHE_TTL_MS, segments: [] },
      SPONSORBLOCK_CACHE_MAX_ENTRIES,
    );
    return { segments: [], status: 404 };
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return { segments: [], status: response.status };
  }

  const payload: JsonValue = JSON.parse(await response.text());
  const segments = parseSponsorBlockPayload(payload, videoId);
  setBoundedMapEntry(
    sponsorBlockCache,
    cacheKey,
    { expiresAt: now() + SPONSORBLOCK_CACHE_TTL_MS, segments },
    SPONSORBLOCK_CACHE_MAX_ENTRIES,
  );
  return { segments, status: 200 };
}

function parseSponsorBlockPayload(
  payload: JsonValue,
  videoId: string,
): readonly PlaybackTimingSegment[] {
  if (!Array.isArray(payload)) return [];
  const match = payload.find(
    (entry) => isJsonObject(entry) && isJsonString(entry.videoID) && entry.videoID === videoId,
  );
  if (!match || !isJsonObject(match) || !Array.isArray(match.segments)) return [];

  const parsed: PlaybackTimingSegment[] = [];
  for (const item of match.segments) {
    if (!isJsonObject(item) || !Array.isArray(item.segment) || item.segment.length < 2) continue;
    const startSec = item.segment[0];
    const endSec = item.segment[1];
    if (!isJsonNumber(startSec) || !isJsonNumber(endSec) || startSec < 0 || endSec <= startSec) {
      continue;
    }
    const category = isJsonString(item.category) ? item.category.toLowerCase() : "sponsor";
    parsed.push({
      startMs: Math.round(startSec * 1000),
      endMs: Math.round(endSec * 1000),
      label: CATEGORY_LABELS.get(category) ?? "Sponsor",
    });
  }

  return deduplicateOrderedSegments(parsed);
}

function deduplicateOrderedSegments(
  segments: readonly PlaybackTimingSegment[],
): readonly PlaybackTimingSegment[] {
  if (segments.length <= 1) return segments;
  const sorted = [...segments].sort(
    (a, b) => (a.startMs ?? 0) - (b.startMs ?? 0) || (b.endMs ?? 0) - (a.endMs ?? 0),
  );
  const out: PlaybackTimingSegment[] = [];
  for (const seg of sorted) {
    const start = seg.startMs ?? 0;
    const end = seg.endMs ?? 0;
    const prev = out[out.length - 1];
    if (prev && prev.endMs !== null && start <= prev.endMs) {
      if (end > prev.endMs) {
        out[out.length - 1] = { ...prev, endMs: end };
      }
      continue;
    }
    out.push(seg);
  }
  return out;
}

function resolveYoutubeVideoId(title: TitleInfo, episode?: EpisodeInfo): string | null {
  const fromEpisode = episode?.externalIds?.youtubeId?.trim();
  if (fromEpisode && /^[\w-]{11}$/.test(fromEpisode)) return fromEpisode;
  const fromTitle = title.externalIds?.youtubeId?.trim();
  if (fromTitle && /^[\w-]{11}$/.test(fromTitle)) return fromTitle;
  const parsed = parseYoutubeCatalogId(title.id);
  return parsed.kind === "video" && /^[\w-]{11}$/.test(parsed.nativeId) ? parsed.nativeId : null;
}

async function fetchSponsorBlockDetailed(opts: {
  title: TitleInfo;
  episode: EpisodeInfo;
  signal?: AbortSignal;
  context?: PlaybackTimingFetchContext;
}): Promise<PlaybackTimingSourceFetchResult> {
  const categories = parseSponsorBlockCategories(getYoutubeProviderConfig().sponsorblockRemove);
  if (categories.length === 0) {
    return { metadata: null, failureClass: "not-applicable" };
  }
  const videoId = resolveYoutubeVideoId(opts.title, opts.episode);
  if (!videoId) {
    return { metadata: null, failureClass: "identity-missing" };
  }

  try {
    const { segments, status } = await fetchSponsorBlockSegments(videoId, categories, {
      signal: opts.signal,
      now: opts.context?.now,
    });
    if (status !== undefined && status !== 200) {
      return { metadata: null, failureClass: classifyTimingHttpStatus(status) };
    }
    if (segments.length === 0) {
      return { metadata: null, failureClass: "not-found" };
    }
    return {
      metadata: {
        tmdbId: opts.title.id,
        type: opts.title.type,
        intro: [],
        recap: [],
        credits: [],
        preview: [],
        sponsor: segments,
      },
      failureClass: null,
    };
  } catch (error) {
    return {
      metadata: null,
      failureClass: classifyTimingThrownError(error, {
        parentSignal: opts.context?.parentSignal,
      }),
    };
  }
}

export const SponsorBlockTimingSource: PlaybackTimingSource = {
  name: "SponsorBlock",

  canHandle(title: TitleInfo, _mode: TimingContentMode): boolean {
    if (parseSponsorBlockCategories(getYoutubeProviderConfig().sponsorblockRemove).length === 0) {
      return false;
    }
    const parsed = parseYoutubeCatalogId(title.id);
    return (
      parsed.kind === "video" ||
      parsed.kind === "playlist" ||
      parsed.kind === "channel" ||
      Boolean(title.externalIds?.youtubeId)
    );
  },

  async fetch(opts: {
    title: TitleInfo;
    episode: EpisodeInfo;
    signal?: AbortSignal;
    context?: PlaybackTimingFetchContext;
  }): Promise<PlaybackTimingMetadata | null> {
    const result = await fetchSponsorBlockDetailed(opts);
    return result.metadata;
  },

  fetchDetailed: fetchSponsorBlockDetailed,
};
