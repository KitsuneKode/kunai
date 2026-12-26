import { isJsonString } from "@kunai/types";

import { normalizeIsoLanguageCode } from "../shared/subtitle-helpers";
import type {
  YoutubeDirectMedia,
  YoutubeVideoAudioTrack,
  YoutubeVideoMetadata,
  YoutubeVideoQuality,
} from "./youtube-metadata";

/**
 * Normalize a requested or discovered audio language into a strict 2-letter ISO code.
 * Rejects mode keywords (`original`, `dub`) and any selector-injection characters.
 */
export function normalizeYoutubeAudioLanguage(language: string | undefined): string | undefined {
  const raw = language?.trim().toLowerCase();
  if (!raw) return undefined;
  if (/^[a-z]{2}$/.test(raw)) return raw;
  const tag = /^([a-z]{2,3})(?:[-_][a-z0-9]{2,8})+$/.exec(raw);
  if (tag?.[1]) return tag[1].length === 2 ? tag[1] : normalizeIsoLanguageCode(tag[1]);
  return normalizeIsoLanguageCode(raw);
}

/** Stop trusting direct googlevideo URLs slightly before YouTube's `expire` instant. */
export const YOUTUBE_DIRECT_URL_EXPIRY_MARGIN_MS = 60_000;

const DIRECT_PLAYABLE_PROTOCOLS = new Set(["https", "http", "m3u8", "m3u8_native"]);

const OMITTED_MEDIA_HEADERS = new Set(["accept", "accept-language"]);

/**
 * Parse YouTube's `expire` Unix timestamp (seconds -> ms) from either a query
 * parameter (`?expire=1798255174`) or an HLS manifest path (`/expire/1798255174/`).
 */
export function parseYoutubeUrlExpiryMs(url: string | undefined): number | undefined {
  if (!isJsonString(url)) return undefined;
  const trimmed = url.trim();
  if (!/^https:\/\//i.test(trimmed)) return undefined;
  try {
    const parsed = new URL(trimmed);
    const queryExpire = parsed.searchParams.get("expire");
    const raw = queryExpire ?? /\/expire\/(\d{9,12})(?:\/|$)/.exec(parsed.pathname)?.[1];
    if (!raw || !/^\d{9,12}$/.test(raw)) return undefined;
    const seconds = Number(raw);
    if (!Number.isSafeInteger(seconds) || seconds <= 0) return undefined;
    return seconds * 1000;
  } catch {
    return undefined;
  }
}

export function isYoutubeDirectUrlFresh(
  expiresAt: number | undefined,
  now: number = Date.now(),
  marginMs: number = YOUTUBE_DIRECT_URL_EXPIRY_MARGIN_MS,
): boolean {
  if (expiresAt === undefined) return true;
  if (!Number.isFinite(expiresAt) || expiresAt <= 0) return false;
  return now < expiresAt - marginMs;
}

export function isDirectPlayableYoutubeProtocol(protocol: string | undefined): boolean {
  if (!isJsonString(protocol)) return false;
  return DIRECT_PLAYABLE_PROTOCOLS.has(protocol.trim().toLowerCase());
}

/**
 * Keep HTTP headers mpv and VLC can send verbatim without triggering mpv's
 * comma-delimited `http-header-fields` drops (`Accept`, `Accept-Language`).
 */
export function sanitizeYoutubeMediaHeaders(
  headers: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  for (const [rawName, rawValue] of Object.entries(headers)) {
    const name = rawName.trim();
    if (!name || !isJsonString(rawValue)) continue;
    const lower = name.toLowerCase();
    if (OMITTED_MEDIA_HEADERS.has(lower)) continue;
    const value = rawValue.replace(/[\r\n]/g, "").trim();
    if (!value) continue;
    // Dedicated mpv options (`user-agent`, `referer`) accept commas; extra
    // `http-header-fields` entries cannot contain commas.
    if (lower !== "user-agent" && lower !== "referer" && value.includes(",")) continue;
    out[name] = value;
  }
  return out;
}

function isUsableDirectUrl(url: string | undefined): url is string {
  return isJsonString(url) && /^https:\/\//i.test(url.trim());
}

function mergeDirectHeaders(
  primary: Readonly<Record<string, string>> | undefined,
  secondary: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  return { ...secondary, ...primary };
}

function minExpiry(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.min(a, b);
}

function audioTrackScore(
  track: YoutubeVideoAudioTrack,
  preferredLang: string | undefined,
): readonly number[] {
  const langMatch = preferredLang && track.language === preferredLang ? 1 : 0;
  const originalBonus = !preferredLang && track.isOriginal ? 1 : 0;
  const langPref = track.languagePreference ?? 0;
  // Prefer non-DRC audio over DRC equivalents, matching yt-dlp's own default preference.
  const nonDrc = track.formatId.toLowerCase().endsWith("-drc") ? 0 : 1;
  // Direct HTTPS audio opens faster than an extra HLS manifest fetch.
  const httpsBonus = track.protocol === "https" ? 1 : 0;
  const bitrate = track.abr ?? track.tbr ?? 0;
  return [langMatch, originalBonus, langPref, nonDrc, httpsBonus, bitrate];
}

function compareScores(left: readonly number[], right: readonly number[]): number {
  const len = Math.min(left.length, right.length);
  for (let i = 0; i < len; i++) {
    const diff = (right[i] ?? 0) - (left[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function selectYoutubeDirectAudioTrack(
  tracks: readonly YoutubeVideoAudioTrack[] | undefined,
  preferredAudioLanguage: string | undefined,
  now: number = Date.now(),
): YoutubeVideoAudioTrack | undefined {
  if (!tracks?.length) return undefined;
  const preferredLang = normalizeYoutubeAudioLanguage(preferredAudioLanguage);
  const candidates = tracks.filter(
    (track) =>
      isUsableDirectUrl(track.url) &&
      isDirectPlayableYoutubeProtocol(track.protocol) &&
      isYoutubeDirectUrlFresh(track.expiresAt, now),
  );
  if (candidates.length === 0) return undefined;
  return [...candidates].sort(
    (left, right) =>
      compareScores(audioTrackScore(left, preferredLang), audioTrackScore(right, preferredLang)) ||
      left.formatId.localeCompare(right.formatId),
  )[0];
}

export function buildDirectYoutubeMediaForQuality(input: {
  readonly quality: YoutubeVideoQuality;
  readonly audioTracks?: readonly YoutubeVideoAudioTrack[];
  readonly preferredAudioLanguage?: string;
  readonly audioOnly?: boolean;
  readonly isLive?: boolean;
  readonly now?: number;
}): YoutubeDirectMedia | undefined {
  const now = input.now ?? Date.now();
  if (input.audioOnly) {
    const audio = selectYoutubeDirectAudioTrack(
      input.audioTracks,
      input.preferredAudioLanguage,
      now,
    );
    if (!audio) return undefined;
    return {
      url: audio.url,
      headers: sanitizeYoutubeMediaHeaders(audio.headers),
      ...(audio.expiresAt !== undefined ? { expiresAt: audio.expiresAt } : undefined),
    };
  }

  const { quality } = input;
  if (
    !isUsableDirectUrl(quality.url) ||
    !isDirectPlayableYoutubeProtocol(quality.protocol) ||
    !isYoutubeDirectUrlFresh(quality.expiresAt, now)
  ) {
    return undefined;
  }

  if (quality.hasAudio === true) {
    return {
      url: quality.url,
      headers: sanitizeYoutubeMediaHeaders(quality.headers),
      ...(quality.expiresAt !== undefined ? { expiresAt: quality.expiresAt } : undefined),
    };
  }

  // Separate live video + audio HLS manifests carry independent rolling segment
  // sequences and stall mpv's --audio-file sync; only muxed live manifests go direct.
  if (input.isLive) return undefined;

  const audio = selectYoutubeDirectAudioTrack(input.audioTracks, input.preferredAudioLanguage, now);
  if (!audio) return undefined;
  const expiresAt = minExpiry(quality.expiresAt, audio.expiresAt);
  return {
    url: quality.url,
    audioUrl: audio.url,
    headers: sanitizeYoutubeMediaHeaders(mergeDirectHeaders(quality.headers, audio.headers)),
    ...(expiresAt !== undefined ? { expiresAt } : undefined),
  };
}

/**
 * Earliest `expire` instant across every stored direct media URL in a cached
 * metadata record, so caches never retain addresses past their `expire` value.
 */
export function earliestYoutubeMetadataExpiryMs(
  metadata: Pick<YoutubeVideoMetadata, "qualities" | "audioTracks">,
): number | undefined {
  let earliest: number | undefined;
  for (const quality of metadata.qualities) {
    if (quality.expiresAt !== undefined) {
      earliest = minExpiry(earliest, quality.expiresAt);
    }
  }
  for (const audio of metadata.audioTracks ?? []) {
    if (audio.expiresAt !== undefined) {
      earliest = minExpiry(earliest, audio.expiresAt);
    }
  }
  return earliest;
}

/** True when cached metadata has no expired direct media addresses. */
export function isYoutubeMetadataDirectMediaFresh(
  metadata: Pick<YoutubeVideoMetadata, "qualities" | "audioTracks">,
  now: number = Date.now(),
): boolean {
  const earliest = earliestYoutubeMetadataExpiryMs(metadata);
  return isYoutubeDirectUrlFresh(earliest, now);
}
