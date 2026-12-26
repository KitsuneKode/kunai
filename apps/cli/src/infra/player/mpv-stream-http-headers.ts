import { shouldDisableCurlForAddon, type MpvNetworkBackend } from "./mpv-network-backend";
import {
  isAllowedMpvUrl,
  isLocalHlsManifestPlaybackUrl,
  isRemoteHlsManifestPlaybackUrl,
  isYoutubeWatchUrl,
  type MpvUrlKind,
} from "./mpv-playback-url";
import { shouldApplyStartAtSeek } from "./mpv-start-seek";
import { isYoutubeDirectMediaUrl } from "./youtube-direct-playback";

/**
 * Last-resort selector when a caller hands us no format. Must stay equal to the
 * provider's `defaultYtdlPlaybackFormat()` — importing it here would pull the whole
 * provider barrel into the launcher bundle, so a test asserts the two agree instead.
 */
export const DEFAULT_MPV_YTDL_FORMAT = "bv*+ba/b/ba";

/** mpv's hook otherwise requests subtitles itself and opens their URLs directly. */
export function guardedYtdlRawOptions(rawOptions?: string): string {
  const raw = rawOptions?.trim();
  return `${raw ? `${raw},` : ""}retry-sleep=%13%http:exp=1:20,sub-langs=%4%(?!),ignore-config=`;
}

export const LOCAL_HLS_DEMUXER_LAVF_OPTIONS =
  "protocol_whitelist=[file,tcp,tls,https,http,crypto,data]";

/**
 * mpv's `--alang`/`--slang` take language codes, but Kunai's audio setting is a
 * mode ("sub"/"dub") as often as a code, because the Tracks panel writes the
 * mode straight into the language profile. Passing those through matched no
 * track at all: `--alang=dub` on a multi-audio master left mpv on the default
 * Japanese track, so asking for a dub played the sub with nothing said. "dub"
 * is English here — the same mapping providers use to pick a dub catalog.
 */
const YOUTUBE_ISO_639_2_ALIASES: ReadonlyMap<string, string> = new Map(
  Object.entries({
    en: "eng",
    es: "spa",
    fr: "fra",
    de: "deu",
    it: "ita",
    pt: "por",
    ru: "rus",
    ja: "jpn",
    ko: "kor",
    zh: "zho",
    ar: "ara",
    hi: "hin",
    nl: "nld",
    pl: "pol",
    tr: "tur",
    sv: "swe",
    da: "dan",
    fi: "fin",
    no: "nor",
    cs: "ces",
    hu: "hun",
    ro: "ron",
    th: "tha",
    vi: "vie",
    id: "ind",
    he: "heb",
    uk: "ukr",
    el: "ell",
  }),
);

const YOUTUBE_ISO_639_1_MAP: ReadonlyMap<string, string> = new Map(
  Object.entries({
    eng: "en",
    english: "en",
    ara: "ar",
    arabic: "ar",
    spa: "es",
    spanish: "es",
    fre: "fr",
    fra: "fr",
    french: "fr",
    ger: "de",
    deu: "de",
    german: "de",
    jpn: "ja",
    japanese: "ja",
    ita: "it",
    italian: "it",
    por: "pt",
    ptb: "pt",
    portuguese: "pt",
    rus: "ru",
    russian: "ru",
    kor: "ko",
    korean: "ko",
    zho: "zh",
    chi: "zh",
    chinese: "zh",
    nld: "nl",
    dut: "nl",
    dutch: "nl",
    pol: "pl",
    polish: "pl",
    tur: "tr",
    turkish: "tr",
    swe: "sv",
    swedish: "sv",
    dan: "da",
    danish: "da",
    fin: "fi",
    finnish: "fi",
    nor: "no",
    norwegian: "no",
    ces: "cs",
    cze: "cs",
    czech: "cs",
    hun: "hu",
    hungarian: "hu",
    ron: "ro",
    rum: "ro",
    romanian: "ro",
    tha: "th",
    thai: "th",
    vie: "vi",
    vietnamese: "vi",
    ind: "id",
    indonesian: "id",
    heb: "he",
    hebrew: "he",
    hin: "hi",
    hindi: "hi",
    ukr: "uk",
    ukrainian: "uk",
    ell: "el",
    gre: "el",
    greek: "el",
  }),
);

/**
 * Mirrors `toYoutubeSubtitlePreferenceTokens(preference).mpvSlang` in
 * `@kunai/providers/youtube` so `infra/player` stays decoupled from the
 * provider package. Parity is asserted in `youtube-ytdl-args.test.ts`.
 */
export function toYoutubeMpvSlang(preference: string | undefined): string | null {
  const raw = preference?.trim().toLowerCase();
  if (!raw || raw === "interactive" || raw === "fzf") return null;
  if (raw === "none") return "no";
  if (raw === "original") return "orig";
  const base = raw.split(/[-_]/)[0] ?? raw;
  const iso1 =
    YOUTUBE_ISO_639_1_MAP.get(raw) ??
    (/^[a-z]{2}$/.test(base) ? base : undefined) ??
    YOUTUBE_ISO_639_1_MAP.get(base) ??
    raw;
  const iso3 = YOUTUBE_ISO_639_2_ALIASES.get(iso1);
  const variants = iso3 ? [iso1, iso3, `${iso1}.*`, `${iso3}.*`] : [iso1, `${iso1}.*`];
  return [...new Set(variants)].join(",");
}

export function toMpvLanguageToken(
  value: string | undefined,
  { forSubtitle }: { forSubtitle: boolean },
): string | null {
  const normalized = value?.trim().toLowerCase();
  if (!normalized || normalized === "interactive" || normalized === "fzf") return null;
  if (normalized === "original" || (!forSubtitle && normalized === "sub")) return "orig";
  if (!forSubtitle && normalized === "dub") return "en";
  return forSubtitle && normalized === "none" ? "no" : normalized;
}

export type NormalizedStreamHttpHeaders = {
  readonly referer?: string;
  readonly userAgent?: string;
  readonly origin?: string;
  /**
   * Every other header the provider attached, already formatted as
   * `Name: Value` for mpv's `http-header-fields` list.
   *
   * mpv has dedicated options for referer and user-agent and nothing else, so
   * anything a provider adds beyond those has to ride this list or it is simply
   * dropped. VidLink is why this exists: its DASH manifests are CloudFront
   * signed and answer 403 without their `Cookie`, so a resolve that carried the
   * cookie still failed at the player.
   */
  readonly extraFields: readonly string[];
  /**
   * Header names that reached mpv's request in name only: values containing
   * mpv's list separator or names outside the RFC 7230 token set. The
   * resolve gate probes the full header map, so a drop here is exactly the
   * probed-vs-shipped divergence — surfaced so a player-side 403 names its
   * cause instead of looking like a dead stream.
   */
  readonly droppedFields: readonly string[];
};

/**
 * RFC 7230 token: the characters a header name may contain.
 *
 * Values are sanitised below, but the names were not, and they are not ours —
 * a provider builds its header map partly from what the upstream API answered
 * (VidLink spreads `stream.headers` into its payload). A name carrying a comma
 * splits one field into two inside `http-header-fields`, and one carrying a
 * colon or CR/LF writes a field the host never sent us. Nothing legitimate
 * needs a character outside this set, so an odd name is dropped rather than
 * forwarded.
 */
const HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/** Canonical HTTP header fields used for mpv launch args and persistent loadfile options. */
export function normalizeStreamHttpHeaders(
  headers: Record<string, string> | undefined,
): NormalizedStreamHttpHeaders {
  // HTTP header names are case-insensitive; exact lowercase wins when both are
  // present, otherwise key order decides. Whitespace-only User-Agent is
  // preserved (retired vidrock contract, live sanitizer regression case) while
  // stripping CR/LF.
  const dedicated: Record<string, string | undefined> = {};
  const extraFields: string[] = [];
  const droppedFields: string[] = [];
  const strip = (value: string | undefined, pattern = /[\r\n]/g): string | undefined =>
    value?.trim().replace(pattern, "") || undefined;

  for (const [rawName, value] of Object.entries(headers ?? {})) {
    const name = rawName.trim();
    const lower = name.toLowerCase();
    if (lower === "referer" || lower === "user-agent" || lower === "origin") {
      if (
        rawName === lower ||
        (rawName.toLowerCase() === lower && dedicated[lower] === undefined)
      ) {
        dedicated[lower] = value;
      }
      continue;
    }
    if (!HEADER_NAME_PATTERN.test(name)) {
      droppedFields.push(name);
      continue;
    }
    const cleaned = strip(value);
    if (!cleaned) continue;
    // mpv separates this list on commas and offers no escape, so a value
    // containing one cannot be represented. Dropping the header is honest;
    // stripping the comma would corrupt a signature or cookie silently. The
    // name is reported via droppedFields so the player-side request stays
    // auditable against what the resolve gate probed.
    if (cleaned.includes(",")) {
      droppedFields.push(name);
      continue;
    }
    extraFields.push(`${name}: ${cleaned}`);
  }

  return {
    referer: strip(dedicated.referer),
    userAgent: dedicated["user-agent"]?.replace(/[\r\n]/g, "") || undefined,
    origin: strip(dedicated.origin, /[\r\n,]/g),
    extraFields,
    droppedFields,
  };
}

/** ani-cli parity exception for the real mp4upload HTTPS stream host only. */
export function shouldDisableMpvTlsVerify(
  url: string,
  _headers: Record<string, string> | undefined,
): boolean {
  // WHATWG parsing strips controls and repairs a missing slash before exposing the hostname.
  for (const character of url) {
    const code = character.charCodeAt(0);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  if (!/^https:\/\//i.test(url)) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    const hostname = parsed.hostname.toLowerCase();
    if (hostname === "mp4upload.com") return true;
    if (!hostname.endsWith(".mp4upload.com")) return false;
    return hostname.split(".").every((label) => label.length > 0);
  } catch {
    return false;
  }
}

export type PersistentLoadfileOptions = {
  readonly start: string;
  readonly referrer?: string;
  readonly "user-agent"?: string;
  readonly "http-header-fields"?: string;
  readonly "http-header-fields-clr"?: string;
  readonly "audio-files-clr"?: string;
  readonly "audio-files-append"?: string;
  readonly "tls-verify"?: string;
  /** Audio language for this file; see {@link toMpvLanguageToken}. */
  readonly alang?: string;
  readonly slang?: string;
  readonly sid?: "no" | "auto";
  readonly vid?: "no" | "auto";
  readonly "force-window"?: "no" | "yes";
  readonly "subs-fallback"?: "no" | "default" | "yes";
  readonly "chapters-file"?: string;
  /** mpv's `--ytdl` is a yes/no flag: whether ytdl_hook runs at all. */
  readonly ytdl?: string;
  /** mpv's `--ytdl-format` is the format selector string. */
  readonly "ytdl-format"?: string;
  readonly "ytdl-raw-options"?: string;
  readonly "demuxer-lavf-o"?: string;
  readonly "demuxer-lavf-o-clr"?: string;
  /** Live-broadcast demuxer profile; see {@link LIVE_DEMUXER_OPTIONS}. */
  readonly "cache-pause-wait"?: string;
  readonly "demuxer-readahead-secs"?: string;
  readonly "demuxer-max-bytes"?: string;
};

/**
 * Demuxer profile for an active broadcast: a small readahead window so playback
 * stays near the live edge, and a shorter reconnect ladder because a dropped live
 * segment is never coming back. Shared with `buildMpvArgs` so a live stream loaded
 * into an *existing* persistent session gets the same treatment as one that the
 * process was spawned on — a loadfile replacement inherits nothing from spawn args.
 */
export const LIVE_DEMUXER_OPTIONS = {
  "cache-pause-wait": "1",
  "demuxer-readahead-secs": "10",
  "demuxer-max-bytes": "32MiB",
} as const;

/**
 * The live half of `demuxer-lavf-o`, kept apart from {@link LIVE_DEMUXER_OPTIONS}
 * because that option is single-valued: setting it twice does not merge, the last
 * write wins. A live stream served from a materialized local HLS manifest may
 * need both the legacy reconnect ladder and the protocol whitelist, so callers
 * compose the parts through {@link composeDemuxerLavfOptions} and set the
 * option exactly once. mpv's curl backend omits the reconnect fragment because
 * ffmpeg never consumes it there.
 */
function reconnectOptions(delaySeconds: number, retries: number): string {
  return `reconnect=1,reconnect_streamed=1,reconnect_on_network_error=1,reconnect_delay_max=${delaySeconds},reconnect_max_retries=${retries}`;
}
export const LIVE_DEMUXER_LAVF_OPTIONS = reconnectOptions(3, 5);
export const FAST_VOD_DEMUXER_LAVF_OPTIONS = reconnectOptions(3, 3);
export const BALANCED_VOD_DEMUXER_LAVF_OPTIONS = reconnectOptions(10, 8);

/**
 * Join `demuxer-lavf-o` fragments into one value. The protocol whitelist is placed
 * last by callers because its `[a,b,c]` bracket group is what protects its own
 * commas from the surrounding key=value list.
 */
export function composeDemuxerLavfOptions(
  ...parts: readonly (string | undefined)[]
): string | undefined {
  return parts.filter((part): part is string => Boolean(part?.trim())).join(",") || undefined;
}

/** Per-file media options a persistent `loadfile` carries alongside the URL. */
export type PersistentLoadfileMediaOptions = {
  readonly requiresYtdl?: boolean;
  readonly ytdlFormat?: string;
  readonly ytdlRawOptions?: string;
  readonly isLive?: boolean;
  readonly audioOnly?: boolean;
  readonly audioUrl?: string;
  /** Clear external audio tracks attached to the previous file in this persistent session. */
  readonly clearExternalAudio?: boolean;
  readonly urlKind?: MpvUrlKind;
  /** Kunai audio setting: a language code, or the mode "sub"/"dub". */
  readonly audioPreference?: string;
  readonly subtitlePreference?: string;
  /** Ephemeral chapters file path containing chapter markers. */
  readonly chaptersFile?: string | null;
  /** Stremio addon file: confine this file's network behavior (see docs). */
  readonly stremioAddon?: boolean;
  /** Probed mpv HTTP backend. Omitting it preserves the legacy lavf behavior for pure/test callers. */
  readonly networkBackend?: MpvNetworkBackend;
};

export function buildPersistentLoadfileOptions(
  url: string,
  startAt: number | undefined,
  headers: Record<string, string> | undefined,
  ytdlOptions?: PersistentLoadfileMediaOptions,
): PersistentLoadfileOptions {
  const { referer, userAgent, origin, extraFields } = normalizeStreamHttpHeaders(headers);
  const loadOptions: Record<string, string> = {
    start: !ytdlOptions?.isLive && shouldApplyStartAtSeek(startAt) ? String(startAt) : "0",
  };

  if (referer) {
    loadOptions.referrer = referer;
  }
  if (userAgent) {
    loadOptions["user-agent"] = userAgent;
  }
  const headerFields = origin ? [`Origin: ${origin}`, ...extraFields] : extraFields;
  if (headerFields.length > 0) {
    loadOptions["http-header-fields"] = headerFields.join(",");
  } else {
    loadOptions["http-header-fields-clr"] = "";
  }
  if (ytdlOptions?.audioUrl && isAllowedMpvUrl(ytdlOptions.audioUrl, "remote")) {
    loadOptions["audio-files-clr"] = "";
    loadOptions["audio-files-append"] = ytdlOptions.audioUrl;
  } else if (ytdlOptions?.clearExternalAudio) {
    loadOptions["audio-files-clr"] = "";
  }
  if (shouldDisableMpvTlsVerify(url, headers)) {
    loadOptions["tls-verify"] = "no";
  }

  if (ytdlOptions?.audioOnly === true) {
    loadOptions.vid = "no";
    loadOptions["force-window"] = "no";
  } else if (ytdlOptions?.audioOnly === false) {
    loadOptions.vid = "auto";
    loadOptions["force-window"] = "yes";
  }
  if (ytdlOptions?.chaptersFile) {
    loadOptions["chapters-file"] = ytdlOptions.chaptersFile;
  }

  // Per-file, not only at spawn: `--alang` is a process option, so a session
  // that started on sub kept choosing Japanese after the user switched to dub.
  // Every provider but KickAssAnime serves the two as separate URLs, which is
  // why the stale option never showed.
  const isYoutube = isYoutubeWatchUrl(url) || Boolean(ytdlOptions?.requiresYtdl);
  const alang = toMpvLanguageToken(ytdlOptions?.audioPreference, { forSubtitle: false });
  if (alang) loadOptions.alang = alang;
  const slang = isYoutube
    ? toYoutubeMpvSlang(ytdlOptions?.subtitlePreference)
    : toMpvLanguageToken(ytdlOptions?.subtitlePreference, { forSubtitle: true });
  if (slang) {
    loadOptions.slang = slang;
    if (isYoutube && slang !== "no" && slang !== "orig") {
      loadOptions["subs-fallback"] = "default";
    }
  }
  // A language preference cannot disable subtitle decoding. Reset the per-file
  // selection as well, so Off from a previous file cannot leak into the next.
  if (ytdlOptions?.subtitlePreference) loadOptions.sid = slang === "no" ? "no" : "auto";

  if (isYoutube) {
    // `ytdl` is a yes/no flag and `ytdl-format` is the selector, so assigning
    // the format to `ytdl` silently discarded the user's quality ceiling on the
    // persistent session: a loadfile carrying a `height<=144` selector still
    // played 720p. Probing the live IPC socket on mpv 0.41,
    // `set_property ytdl "bv*+ba/b"` answers `unsupported format for accessing
    // property` while `ytdl-format` accepts it. Setting the flag explicitly
    // also survives a user config that turned ytdl off.
    loadOptions.ytdl = "yes";
    loadOptions["ytdl-format"] = ytdlOptions?.ytdlFormat ?? DEFAULT_MPV_YTDL_FORMAT;
    loadOptions["ytdl-raw-options"] = guardedYtdlRawOptions(ytdlOptions?.ytdlRawOptions);
  } else if (isRemoteHlsManifestPlaybackUrl(url) && !isYoutubeDirectMediaUrl(url)) {
    loadOptions.ytdl = "no";
  }
  const useCurlBackend = ytdlOptions?.networkBackend === "curl" && !ytdlOptions.stremioAddon;
  const demuxerLavfOptions = composeDemuxerLavfOptions(
    !useCurlBackend && ytdlOptions?.isLive ? LIVE_DEMUXER_LAVF_OPTIONS : undefined,
    isLocalHlsManifestPlaybackUrl(url) ? LOCAL_HLS_DEMUXER_LAVF_OPTIONS : undefined,
  );
  if (demuxerLavfOptions) {
    loadOptions["demuxer-lavf-o"] = demuxerLavfOptions;
  } else if (/^https?:\/\//i.test(url.trim())) {
    loadOptions["demuxer-lavf-o-clr"] = "";
  }

  if (ytdlOptions?.isLive) {
    Object.assign(loadOptions, LIVE_DEMUXER_OPTIONS);
  }

  if (ytdlOptions?.stremioAddon) {
    // Per-file confinement, best effort: `max_redirects` exists on FFmpeg
    // 8.1+/7.1.4's HTTP protocol (unknown builds may ignore it — the strict
    // preflight is the guarantee), and the rest fence off playlists and the
    // mp4upload TLS exception for this file only.
    if (shouldDisableCurlForAddon(ytdlOptions.networkBackend)) loadOptions["curl-enabled"] = "no";
    loadOptions["stream-lavf-o"] = "max_redirects=0";
    loadOptions["load-unsafe-playlists"] = "no";
    loadOptions["tls-verify"] = "yes";
    loadOptions.ytdl = "no";
  }

  return loadOptions as PersistentLoadfileOptions;
}

export function buildPersistentLoadfileCommand(
  url: string,
  startAt?: number,
  headers?: Record<string, string>,
  ytdlOptions?: PersistentLoadfileMediaOptions,
): ["loadfile", string, "replace", -1, PersistentLoadfileOptions] {
  if (!isAllowedMpvUrl(url, ytdlOptions?.urlKind ?? "remote")) {
    throw new Error("Refusing to load unsafe stream URL scheme in mpv");
  }
  return [
    "loadfile",
    url,
    "replace",
    -1,
    buildPersistentLoadfileOptions(url, startAt, headers, ytdlOptions),
  ];
}
