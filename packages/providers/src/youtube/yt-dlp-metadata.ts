import { isJsonString, type VideoDynamicRange } from "@kunai/types";

import { normalizeIsoLanguageCode } from "../shared/subtitle-helpers";
import { youtubeQualityHeight } from "./quality-selection";
import { spawnYtDlpWithTimeout, type YtDlpSpawn } from "./spawn-ytdlp";
import { buildYoutubeYtdlCliArgs } from "./ytdl-options";

export type YtDlpFormatInfo = {
  readonly format_id?: string;
  readonly ext?: string;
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
    });
  }
  return out;
}
