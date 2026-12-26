import { isJsonString, type VideoDynamicRange } from "@kunai/types";

import {
  isDirectPlayableYoutubeProtocol,
  normalizeYoutubeAudioLanguage,
  parseYoutubeUrlExpiryMs,
  sanitizeYoutubeMediaHeaders,
} from "./direct-media";
import { youtubeQualityHeight } from "./quality-selection";
import { spawnYtDlpWithTimeout, type YtDlpSpawn } from "./spawn-ytdlp";
import type { YoutubeVideoAudioTrack } from "./youtube-metadata";
import { buildYoutubeYtdlCliArgs, YOUTUBE_YTDLP_RETRY_SLEEP_EXPR } from "./ytdl-options";

export { normalizeYoutubeAudioLanguage };

export type YtDlpFormatInfo = {
  readonly format_id?: string;
  readonly ext?: string;
  readonly audio_ext?: string;
  readonly height?: number;
  readonly width?: number;
  readonly vcodec?: string;
  readonly acodec?: string;
  readonly dynamic_range?: string;
  readonly language?: string;
  readonly language_preference?: number;
  readonly format_note?: string;
  readonly abr?: number;
  readonly tbr?: number;
  readonly fps?: number;
  readonly format?: string;
  readonly protocol?: string;
  readonly url?: string;
  readonly http_headers?: Readonly<Record<string, string>>;
};

export type YtDlpChapterInfo = {
  readonly start_time?: number;
  readonly end_time?: number;
  readonly title?: string;
};

export type YtDlpVideoInfo = {
  readonly id?: string;
  readonly title?: string;
  readonly duration?: number;
  readonly thumbnail?: string;
  readonly uploader?: string;
  readonly channel_id?: string;
  readonly view_count?: number;
  readonly upload_date?: string;
  readonly timestamp?: number;
  readonly release_timestamp?: number;
  readonly is_live?: boolean;
  readonly live_status?: string;
  readonly language?: string;
  readonly chapters?: readonly YtDlpChapterInfo[];
  readonly formats?: readonly YtDlpFormatInfo[];
  readonly subtitles?: Record<string, readonly { readonly ext?: string; readonly url?: string }[]>;
  readonly automatic_captions?: Record<
    string,
    readonly { readonly ext?: string; readonly url?: string }[]
  >;
};

export type YtDlpExtractOptions = {
  readonly cookiesFromBrowser?: string;
  readonly cookiesFile?: string;
  readonly extractorArgs?: string;
  readonly poToken?: string;
  readonly sponsorblockRemove?: string;
  readonly isLive?: boolean;
  readonly signal?: AbortSignal;
  /** Seam for tests: observe/replace the yt-dlp spawn. Production omits it. */
  readonly spawn?: YtDlpSpawn;
};

export async function extractYtDlpVideoInfo(
  watchUrl: string,
  options: YtDlpExtractOptions = {},
): Promise<YtDlpVideoInfo> {
  const args = [
    "-J",
    "--no-download",
    "--no-warnings",
    "--no-playlist",
    "--retry-sleep",
    YOUTUBE_YTDLP_RETRY_SLEEP_EXPR,
    // Playback names its own format, so one in the person's yt-dlp config must not fail this.
    "--format",
    BASE_YTDL_PLAYBACK_FORMAT,
    ...buildYoutubeYtdlCliArgs(options),
  ];
  // The watch URL is provider/catalog-influenced. `--` before it makes a
  // watchUrl beginning with `-` a target, not an injected yt-dlp option.
  args.push("--", watchUrl);

  const proc = await spawnYtDlpWithTimeout({ args, signal: options.signal, spawn: options.spawn });

  if (proc.exitCode !== 0) {
    throw new Error(proc.stderr.trim() || `yt-dlp exited with code ${proc.exitCode}`);
  }
  return JSON.parse(proc.stdout) as YtDlpVideoInfo;
}

const BASE_YTDL_PLAYBACK_FORMAT = "bv*+ba/b/ba";

function audioPrefFilter(audioLanguage: string | undefined): string | undefined {
  const lang = normalizeYoutubeAudioLanguage(audioLanguage);
  return lang ? `ba[language~='(?i)^${lang}(?:[-_]|$)']` : undefined;
}

export function defaultYtdlPlaybackFormat(audioLanguage?: string): string {
  // yt-dlp's own documented default. `bv*` means "best format that contains
  // video" — `bv`/`bestvideo` is video-*only* (`best*[acodec=none]`), which drops
  // the pre-merged renditions YouTube serves for live HLS and for older uploads.
  const pref = audioPrefFilter(audioLanguage);
  return pref ? `bv*+${pref}/${BASE_YTDL_PLAYBACK_FORMAT}` : BASE_YTDL_PLAYBACK_FORMAT;
}

export function buildYtdlFormatSelector(qualityLabel?: string, audioLanguage?: string): string {
  const fallback = defaultYtdlPlaybackFormat(audioLanguage);
  const height = youtubeQualityHeight(qualityLabel);
  if (!height) return fallback;
  // `height<=?H` keeps formats whose height YouTube did not report (live HLS
  // renditions, mainly) instead of rejecting them. The ceiling is repeated on the
  // second alternative on purpose: without it a failed merge silently promotes the
  // viewer to the best available rendition, so asking for 480p could yield 2160p.
  const pref = audioPrefFilter(audioLanguage);
  const cap = `bv*[height<=?${height}]`;
  return `${pref ? `${cap}+${pref}/` : ""}${cap}+ba/${cap}/${fallback}`;
}

/** Pin a discovered rendition. Never silently replace a missing exact format with best. */
export function buildExactYtdlFormatSelector(
  formatId: string,
  hasAudio?: boolean,
  audioLanguage?: string,
): string {
  if (!/^[\w.-]+$/.test(formatId)) throw new Error("Invalid YouTube format id");
  if (hasAudio === true) return formatId;
  const pref = audioPrefFilter(audioLanguage);
  const base = `${pref ? `${formatId}+${pref}/` : ""}${formatId}+ba`;
  return hasAudio === false ? base : `${base}/${formatId}`;
}

export function buildAudioOnlyYtdlFormatSelector(audioLanguage?: string): string {
  const pref = audioPrefFilter(audioLanguage);
  return pref ? `${pref}/ba/b` : "ba/b";
}

function normalizeDynamicRange(value: string | undefined): VideoDynamicRange | undefined {
  const raw = value?.trim().toLowerCase();
  if (!raw) return undefined;
  if (raw === "sdr") return "sdr";
  if (raw.includes("dolby") || raw === "dv") return "dolby-vision";
  if (raw.includes("hlg")) return "hlg";
  if (raw.includes("hdr")) return "hdr10";
  return undefined;
}

function dynamicRangeLabel(value: VideoDynamicRange | undefined): string | undefined {
  if (value === "dolby-vision") return "DV";
  if (value === "hdr10") return "HDR10";
  if (value === "hlg") return "HLG";
  return undefined;
}

function codecLabel(codec: string | undefined): string | undefined {
  if (!codec || codec === "none") return undefined;
  if (/^avc/i.test(codec)) return "H.264";
  if (/^(hev|hvc)/i.test(codec)) return "HEVC";
  if (/^vp0?9/i.test(codec)) return "VP9";
  if (/^av0?1/i.test(codec)) return "AV1";
  return codec;
}

/**
 * Identify the creator's original audio language on multi-audio videos.
 * yt-dlp scores the original track with `language_preference > 0` (typically 10)
 * and notes `"original"` in `format_note`, while dubs sit at `-1`.
 */
export function extractYoutubeOriginalAudioLanguage(
  formats: readonly YtDlpFormatInfo[] | undefined,
  fallbackLanguage?: string,
): string | undefined {
  let bestLang: string | undefined;
  let bestScore = -Infinity;
  for (const format of formats ?? []) {
    if (!format.acodec || format.acodec === "none") continue;
    const lang = normalizeYoutubeAudioLanguage(format.language);
    if (!lang) continue;
    const pref =
      format.language_preference !== undefined && Number.isFinite(format.language_preference)
        ? format.language_preference
        : 0;
    const noteOriginal = /\boriginal\b/i.test(format.format_note ?? "");
    const score = pref + (noteOriginal ? 100 : 0);
    if ((pref > 0 || noteOriginal) && score > bestScore) {
      bestScore = score;
      bestLang = lang;
    }
  }
  return bestLang ?? normalizeYoutubeAudioLanguage(fallbackLanguage);
}

export function extractYoutubeAudioLanguages(
  formats: readonly YtDlpFormatInfo[] | undefined,
  fallbackLanguage?: string,
): readonly string[] {
  const rankByLang = new Map<string, number>();
  for (const format of formats ?? []) {
    if (!format.acodec || format.acodec === "none") continue;
    const lang = normalizeYoutubeAudioLanguage(format.language);
    if (!lang) continue;
    const pref =
      format.language_preference !== undefined && Number.isFinite(format.language_preference)
        ? format.language_preference
        : 0;
    const prev = rankByLang.get(lang);
    if (prev === undefined || pref > prev) rankByLang.set(lang, pref);
  }
  if (rankByLang.size === 0) {
    const fallback = normalizeYoutubeAudioLanguage(fallbackLanguage);
    return fallback ? [fallback] : [];
  }
  return [...rankByLang.entries()].sort((a, b) => b[1] - a[1]).map(([lang]) => lang);
}

function isPositiveFinite(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value > 0;
}

export function mapYtDlpFormatsToQualityLabels(
  formats: readonly YtDlpFormatInfo[] | undefined,
): readonly import("./youtube-metadata").YoutubeVideoQuality[] {
  const videoFormats: {
    readonly format: YtDlpFormatInfo;
    readonly formatId: string;
    readonly height: number;
  }[] = [];
  for (const format of formats ?? []) {
    const rawHeight = format.height;
    const formatId = format.format_id;
    if (
      isPositiveFinite(rawHeight) &&
      isJsonString(format.vcodec) &&
      format.vcodec !== "none" &&
      isJsonString(formatId) &&
      /^[\w.-]+$/.test(formatId)
    ) {
      videoFormats.push({
        format,
        formatId,
        height: isPositiveFinite(format.width) ? Math.min(format.width, rawHeight) : rawHeight,
      });
    }
  }
  // Prefer canonical resolution height, then frame rate and bitrate; id breaks ties deterministically.
  videoFormats.sort(
    (a, b) =>
      b.height - a.height ||
      (b.format.fps ?? 0) - (a.format.fps ?? 0) ||
      (b.format.tbr ?? 0) - (a.format.tbr ?? 0) ||
      a.formatId.localeCompare(b.formatId),
  );
  const seen = new Set<string>();
  const out: import("./youtube-metadata").YoutubeVideoQuality[] = [];
  for (const { format, formatId, height } of videoFormats) {
    if (seen.has(formatId)) continue;
    seen.add(formatId);
    const fps = isPositiveFinite(format.fps) ? `${format.fps}fps` : undefined;
    const bitrate = isPositiveFinite(format.tbr)
      ? `${Number((format.tbr / 1000).toFixed(2))} Mb/s`
      : undefined;
    const hasAudio = format.acodec ? format.acodec !== "none" : undefined;
    const language = hasAudio === true ? normalizeYoutubeAudioLanguage(format.language) : undefined;
    const dynamicRange = normalizeDynamicRange(format.dynamic_range);
    const directUrl =
      isJsonString(format.url) &&
      /^https:\/\//i.test(format.url.trim()) &&
      isDirectPlayableYoutubeProtocol(format.protocol)
        ? format.url.trim()
        : undefined;
    const headers = directUrl ? sanitizeYoutubeMediaHeaders(format.http_headers) : undefined;
    const expiresAt = directUrl ? parseYoutubeUrlExpiryMs(directUrl) : undefined;
    out.push({
      label: [
        `${height}p`,
        codecLabel(format.vcodec),
        fps,
        dynamicRangeLabel(dynamicRange),
        bitrate,
        `#${formatId}`,
      ]
        .filter(Boolean)
        .join(" · "),
      rank: height,
      formatId,
      hasAudio,
      ...(language ? { language } : undefined),
      ...(dynamicRange ? { dynamicRange } : undefined),
      ...(directUrl ? { url: directUrl, protocol: format.protocol } : undefined),
      ...(headers && Object.keys(headers).length > 0 ? { headers } : undefined),
      ...(expiresAt !== undefined ? { expiresAt } : undefined),
    });
  }
  return out;
}

const MAX_CACHED_AUDIO_TRACKS_PER_BUCKET = 2;

/**
 * Extract compact direct-playable audio-only tracks from yt-dlp's format list so
 * Kunai can pair the right original or dubbed track with any picked video quality
 * without spawning yt-dlp a second time.
 */
export function extractYoutubeAudioTracks(
  formats: readonly YtDlpFormatInfo[] | undefined,
): readonly YoutubeVideoAudioTrack[] {
  const candidates: YoutubeVideoAudioTrack[] = [];
  for (const format of formats ?? []) {
    const formatId = format.format_id;
    const url = format.url?.trim();
    if (!isJsonString(formatId) || !/^[\w.-]+$/.test(formatId)) continue;
    if (!isJsonString(url) || !/^https:\/\//i.test(url)) continue;
    if (!isDirectPlayableYoutubeProtocol(format.protocol)) continue;
    // Audio-only: no video track, and either a real acodec or an audio-only HLS rendition.
    if (isJsonString(format.vcodec) && format.vcodec !== "none") continue;
    if (format.acodec === "none") continue;
    const hasAudioSignal =
      (isJsonString(format.acodec) && format.acodec.trim().length > 0) ||
      (isJsonString(format.audio_ext) && format.audio_ext !== "none");
    if (!hasAudioSignal) continue;

    const language = normalizeYoutubeAudioLanguage(format.language);
    const languagePreference =
      format.language_preference !== undefined && Number.isFinite(format.language_preference)
        ? format.language_preference
        : undefined;
    const isOriginal =
      /\boriginal\b/i.test(format.format_note ?? "") ||
      (languagePreference !== undefined && languagePreference > 0);
    const headers = sanitizeYoutubeMediaHeaders(format.http_headers);
    const expiresAt = parseYoutubeUrlExpiryMs(url);
    candidates.push({
      formatId,
      url,
      protocol: format.protocol,
      ...(isJsonString(format.acodec) && format.acodec ? { acodec: format.acodec } : undefined),
      ...(isPositiveFinite(format.abr) ? { abr: format.abr } : undefined),
      ...(isPositiveFinite(format.tbr) ? { tbr: format.tbr } : undefined),
      ...(language ? { language } : undefined),
      ...(languagePreference !== undefined ? { languagePreference } : undefined),
      ...(isOriginal ? { isOriginal: true } : undefined),
      ...(Object.keys(headers).length > 0 ? { headers } : undefined),
      ...(expiresAt !== undefined ? { expiresAt } : undefined),
    });
  }

  // Keep the top non-DRC and fallback tracks per (language, protocol) bucket so
  // every language and protocol stays available while keeping cache rows compact.
  candidates.sort((left, right) => {
    const leftNonDrc = left.formatId.toLowerCase().endsWith("-drc") ? 0 : 1;
    const rightNonDrc = right.formatId.toLowerCase().endsWith("-drc") ? 0 : 1;
    return (
      (right.languagePreference ?? 0) - (left.languagePreference ?? 0) ||
      rightNonDrc - leftNonDrc ||
      (right.abr ?? right.tbr ?? 0) - (left.abr ?? left.tbr ?? 0) ||
      left.formatId.localeCompare(right.formatId)
    );
  });

  const bucketCounts = new Map<string, number>();
  const seenIds = new Set<string>();
  const out: YoutubeVideoAudioTrack[] = [];
  for (const track of candidates) {
    if (seenIds.has(track.formatId)) continue;
    const bucket = `${track.language ?? "_"}:${track.protocol ?? "_"}`;
    const count = bucketCounts.get(bucket) ?? 0;
    if (count >= MAX_CACHED_AUDIO_TRACKS_PER_BUCKET) continue;
    seenIds.add(track.formatId);
    bucketCounts.set(bucket, count + 1);
    out.push(track);
  }
  return out;
}
