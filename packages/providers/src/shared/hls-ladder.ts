import type { ProviderFetchPort, ProviderRuntimeContext, VideoDynamicRange } from "@kunai/types";

import { readBoundedTextBody } from "./bounded-text-body";
import { isHlsMasterPlaylist, isHlsPlaylistUrl } from "./hls-manifest";
import { keepPlaylist, type ReadPlaylist } from "./playlists-just-read";
import {
  detectDynamicRangeFromLabel,
  normalizeQualityLabel,
  qualityRankFromLabel,
} from "./source-inventory";
import { blockedLiteralTargetReason, fetchGuardedStreamTarget } from "./stream-reachability";
import { normalizeIsoLanguageCode } from "./subtitle-helpers";
import { createTimeoutSignal } from "./timeout-signal";
import { trimTrailingSlashes } from "./trim-trailing-slashes";

export type HlsLadderVariant = {
  readonly url: string;
  readonly qualityLabel: string;
  readonly qualityRank: number;
  readonly bandwidth?: number;
  readonly dynamicRange?: VideoDynamicRange;
};

/** A resolved `#EXT-X-MEDIA` rendition — an alternate audio or subtitle playlist. */
export type HlsRenditionTrack = {
  readonly url: string;
  readonly groupId: string;
  /** ISO language code when the master declares one. */
  readonly language?: string;
  /** The rendition NAME attribute — what a player would show. */
  readonly label: string;
  readonly isDefault: boolean;
};

/**
 * Everything a master playlist carries: ranked variants plus the alternate
 * rendition groups (`#EXT-X-MEDIA`) the Tracks panel shows as audio/subtitle
 * inventory. `audioLanguages` covers muxed audio too — a rendition may declare
 * a LANGUAGE without a URI, which still tells us the language exists.
 */
/**
 * Why an expansion returned what it did. Callers that only want variants ignore
 * this; callers deciding whether a stream host is *alive* (as opposed to merely
 * unlabeled or WAF-gatekept) branch on it — a 5xx/404/410 `http-error` is a dead
 * host, while `network`/`not-master`/403 stay ambiguous because gatekept CDNs
 * reject expansion fetches yet still play.
 */
export type HlsMasterProbe = {
  readonly kind: "ok" | "http-error" | "not-master" | "network" | "blocked-target";
  readonly httpStatus?: number;
};

/**
 * HTTP statuses that prove a stream host is dead, not merely gatekept.
 * 5xx and 404/410 mean mpv will fail identically on the same URL. 401/403 stay
 * ambiguous on purpose — WAF-fronted CDNs reject expansion fetches yet still
 * play once the player carries the provider's headers.
 */
// Invariant the terse `isHlsDeadHostStatus(probe.httpStatus)` idiom leans on:
// only `http-error` probes carry a status ≥ 400 (`ok`/`not-master` are 200,
// `network` has none) — so checking the status alone is equivalent to
// `probe.kind === "http-error" && isHlsDeadHostStatus(probe.httpStatus)`.
export function isHlsDeadHostStatus(status: number | undefined): boolean {
  return status !== undefined && (status >= 500 || status === 404 || status === 410);
}

export type HlsMasterInventory = {
  /** True only after reading an HLS playlist, never from the URL or MIME alone. */
  readonly isHls: boolean;
  readonly variants: readonly HlsLadderVariant[];
  readonly audioTracks: readonly HlsRenditionTrack[];
  readonly subtitleTracks: readonly HlsRenditionTrack[];
  readonly audioLanguages: readonly string[];
  readonly probe: HlsMasterProbe;
};

export type ExpandHlsMasterPlaylistOptions = {
  readonly fetch: ProviderFetchPort["fetch"] | typeof fetch;
  readonly resolvesLocally?: (url: string) => boolean;
  readonly masterUrl: string;
  readonly headers?: Record<string, string>;
  readonly signal?: AbortSignal;
  /** Told the playlist once it is known to be one. */
  readonly onPlaylist?: (playlist: ReadPlaylist) => void;
  /** Cap variants after sort (highest quality first). */
  readonly maxVariants?: number;
};

const DEFAULT_MAX_VARIANTS = 12;

/**
 * Fetch a master HLS playlist and expand `#EXT-X-STREAM-INF` rows into ranked
 * variant URLs for the Tracks quality picker, alongside the `#EXT-X-MEDIA`
 * rendition groups as audio/subtitle track inventory. Media playlists / parse
 * failures fall back to a single `auto` row pointing at the original URL.
 */
export async function expandHlsMasterInventory(
  options: ExpandHlsMasterPlaylistOptions,
): Promise<HlsMasterInventory> {
  const { masterUrl, headers, signal, maxVariants = DEFAULT_MAX_VARIANTS } = options;
  const fallback: HlsLadderVariant = {
    url: masterUrl,
    qualityLabel: "auto",
    // Keep rank 0 so callers do not invent a fake 1080p height from auto.
    qualityRank: 0,
  };
  const empty = (probe: HlsMasterProbe): HlsMasterInventory => ({
    isHls: false,
    variants: [fallback],
    audioTracks: [],
    subtitleTracks: [],
    audioLanguages: [],
    probe,
  });

  try {
    // The master URL is provider markup, not a vetted candidate yet — the same
    // SSRF blocklist the probe applies has to gate this fetch too, or a page
    // could aim the expansion at a link-local or LAN address.
    const deadline = createTimeoutSignal(signal, 12_000);
    const outcome = await fetchGuardedStreamTarget({
      fetchImpl: options.fetch,
      resolvesLocally: options.resolvesLocally,
      url: masterUrl,
      init: {
        headers: headers ?? {},
      },
      signal: deadline,
    });
    if (outcome.kind === "blocked") {
      return empty({ kind: "blocked-target" });
    }
    if (outcome.kind === "timeout") {
      return empty({ kind: "network" });
    }
    const response = outcome.response;
    const baseUrl = outcome.finalUrl;
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return empty({ kind: "http-error", httpStatus: response.status });
    }

    // Bounded read: a hostile or mis-labelled body must not buffer unbounded,
    // and a truncated master must never parse as a real ladder.
    const text = await readBoundedTextBody(response.body, undefined, deadline);
    if (text === null) {
      return empty({ kind: "http-error", httpStatus: response.status });
    }
    if (!/^\s*#EXTM3U(?:\s|$)/.test(text)) {
      return empty({ kind: "not-master", httpStatus: response.status });
    }
    options.onPlaylist?.({ text, finalUrl: baseUrl });
    if (!isHlsMasterPlaylist(text)) {
      return { ...empty({ kind: "not-master", httpStatus: response.status }), isHls: true };
    }
    // A variant whose audio group points at a separate playlist gets its sound
    // (or its other languages) from there, and its own playlist is often
    // video-only. Handing mpv one variant would then play silent video or drop
    // the dub, so such a master stays whole and mpv picks. Losing the quality
    // picker is the worst this can cost. A group whose renditions carry no URI
    // only labels audio already muxed into each variant, so it does not trip
    // this.
    if (masterVariantsNeedSeparateAudio(text)) {
      const renditions = parseHlsMasterRenditions(text, baseUrl);
      // The master stays whole, but its ladder still declares how high it
      // goes. Ranking it 0 let a real 1080p multi-audio master lose to a 360p
      // MP4 from another source; the declared top rung is evidence, not a guess.
      const declaredTop = parseHlsMasterMaxHeight(text);
      return {
        isHls: true,
        variants: [declaredTop ? { ...fallback, qualityRank: declaredTop } : fallback],
        ...renditions,
        probe: { kind: "ok", httpStatus: response.status },
      };
    }

    const variants = parseHlsMasterVariants(text, baseUrl);
    if (variants.length === 0) {
      return empty({ kind: "not-master", httpStatus: response.status });
    }

    const sorted = [...variants].sort(
      (left, right) =>
        right.qualityRank - left.qualityRank || (right.bandwidth ?? 0) - (left.bandwidth ?? 0),
    );
    const capped = maxVariants > 0 ? sorted.slice(0, maxVariants) : sorted;
    const renditions = parseHlsMasterRenditions(text, baseUrl);
    return {
      isHls: true,
      variants: capped,
      ...renditions,
      probe: { kind: "ok", httpStatus: response.status },
    };
  } catch {
    return empty({ kind: "network" });
  }
}

/** Use the player's network path when the next probe will reuse this read. */
export function inspectPlaybackPlaylist(
  context: ProviderRuntimeContext,
  options: Pick<ExpandHlsMasterPlaylistOptions, "masterUrl" | "headers" | "signal" | "onPlaylist">,
): Promise<HlsMasterInventory> {
  const port = context.fetch;
  return expandHlsMasterInventory({
    ...options,
    fetch: (port?.probeFetch ?? port?.fetch)?.bind(port) ?? fetch,
    resolvesLocally: port?.resolvesLocally,
    onPlaylist: (playlist) => {
      keepPlaylist(context, options.masterUrl, options.headers, playlist);
      options.onPlaylist?.(playlist);
    },
  });
}

/** Keep the full master for providers that need native audio names and track defaults. */
export async function readPlaybackMaster(
  context: ProviderRuntimeContext,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<string | null> {
  let master: string | null = null;
  await inspectPlaybackPlaylist(context, {
    masterUrl: url,
    headers,
    signal: createTimeoutSignal(context.signal, timeoutMs),
    onPlaylist: ({ text }) => {
      master = text;
    },
  });
  return master;
}

/**
 * The best quality and the languages a playlist offers. An unreadable one says
 * nothing here; the shared stream check decides whether it plays.
 */
export async function describeHlsPlaylist(
  context: ProviderRuntimeContext,
  url: string,
  options: { readonly timeoutMs: number; readonly headers?: Record<string, string> },
): Promise<{
  readonly qualityClass: number | undefined;
  readonly audioLanguages: readonly string[];
}> {
  const { variants, audioLanguages } = await inspectPlaybackPlaylist(context, {
    masterUrl: url,
    headers: options.headers,
    signal: createTimeoutSignal(context.signal, options.timeoutMs),
  });
  return { qualityClass: variants[0]?.qualityRank || undefined, audioLanguages };
}

export type HlsAudioRendition = {
  /** Raw LANGUAGE attribute (`jpn`, `en-US`), as written in the manifest. */
  readonly language?: string;
  /** NAME attribute — the label a player shows ("Japanese"). */
  readonly name?: string;
  readonly isDefault: boolean;
};

/**
 * The `#EXT-X-MEDIA:TYPE=AUDIO` renditions of a master playlist.
 *
 * A master can carry one video ladder and several audio tracks; the variant
 * playlists are then video-only and the player muxes the chosen audio. Which
 * track that is comes from mpv's `--alang`, so a provider that wants to name
 * the audio it is about to play has to read the group rather than assume.
 */
export function parseHlsMasterAudioRenditions(manifestText: string): HlsAudioRendition[] {
  const renditions: HlsAudioRendition[] = [];
  for (const rawLine of manifestText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("#EXT-X-MEDIA:")) continue;
    if (!/\bTYPE=AUDIO\b/i.test(line)) continue;
    renditions.push({
      language: hlsAttribute(line, "LANGUAGE"),
      name: hlsAttribute(line, "NAME"),
      isDefault: hlsAttribute(line, "DEFAULT")?.toUpperCase() === "YES",
    });
  }
  return renditions;
}

/**
 * True when a variant's AUDIO group has a rendition with its own `URI`.
 *
 * A group whose renditions carry no `URI` only labels audio already muxed into
 * each variant (RFC 8216 §4.3.4.2.1), so one variant alone keeps its sound. A
 * single addressed rendition in the group is enough to need the master: it is
 * either the only audio or a language the muxed track does not have.
 */
export function masterVariantsNeedSeparateAudio(manifestText: string): boolean {
  const lines = manifestText.split(/\r?\n/).map((line) => line.trim());
  const addressedGroups = new Set<string>();
  for (const line of lines) {
    if (!line.startsWith("#EXT-X-MEDIA:")) continue;
    if (hlsAttribute(line, "TYPE")?.toUpperCase() !== "AUDIO") continue;
    const groupId = hlsAttribute(line, "GROUP-ID");
    if (groupId && hlsAttribute(line, "URI")) addressedGroups.add(groupId);
  }
  if (addressedGroups.size === 0) return false;
  return lines.some((line) => {
    if (!line.startsWith("#EXT-X-STREAM-INF:")) return false;
    const group = hlsAttribute(line, "AUDIO");
    return group !== undefined && addressedGroups.has(group);
  });
}

/**
 * One attribute of an HLS tag, matched whole. A bare /LANGUAGE="…"/ also
 * matches inside ASSOC-LANGUAGE, which would name the wrong track, so the name
 * must start the list or follow a comma.
 */
function hlsAttribute(line: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|[:,])${name}=(?:"([^"]*)"|([^,]*))`, "i").exec(line);
  const value = (match?.[1] ?? match?.[2])?.trim();
  return value || undefined;
}

/** True when a stream URL looks like an HLS master (leaf or path hint). */
export function looksLikeHlsMasterUrl(url: string): boolean {
  if (!isHlsPlaylistUrl(url) && !/\.m3u8(?:[?#]|$)/i.test(url)) return false;
  try {
    const path = new URL(url).pathname.toLowerCase();
    const leaf = trimTrailingSlashes(path).split("/").pop() ?? "";
    return leaf === "master.m3u8" || leaf.includes("master") || leaf === "index.m3u8";
  } catch {
    return /\bmaster\.m3u8\b/i.test(url);
  }
}

/**
 * Classify `#EXT-X-STREAM-INF` dynamic range per RFC 8216 bis (`VIDEO-RANGE`,
 * `CODECS` Dolby Vision sample entries `dvh1`/`dvhe`/`dav1`/`dva1`/`dvav`, or
 * explicit `NAME` tokens).
 */
export function detectHlsVariantDynamicRange(streamInfLine: string): VideoDynamicRange | undefined {
  const codecs = hlsAttribute(streamInfLine, "CODECS");
  // Dolby Vision sample entries: HEVC (dvh1/dvhe), AV1 (dav1), AVC (dva1/dvav).
  // A DV layer signalled only in SUPPLEMENTAL-CODECS rides an HDR10/HLG base
  // layer that plays correctly without DV support, so VIDEO-RANGE decides there.
  if (codecs && /\b(?:dvh1|dvhe|dav1|dva1|dvav)\./i.test(codecs)) return "dolby-vision";
  const videoRange = hlsAttribute(streamInfLine, "VIDEO-RANGE")?.toUpperCase();
  if (videoRange === "PQ") return "hdr10";
  if (videoRange === "HLG") return "hlg";
  if (videoRange === "SDR") return "sdr";
  const name = hlsAttribute(streamInfLine, "NAME");
  return detectDynamicRangeFromLabel(name);
}

/**
 * The label people know a quality class by. Encodes are rarely exact (1916x1036
 * is sold as 1080p), so each label covers everything nearer to it than to its
 * neighbours.
 */
export function qualityLabelForClass(qualityClass: number | undefined): string | undefined {
  if (!qualityClass || qualityClass <= 0) return undefined;
  if (qualityClass >= 1800) return "2160p";
  if (qualityClass >= 1260) return "1440p";
  if (qualityClass >= 900) return "1080p";
  if (qualityClass >= 600) return "720p";
  if (qualityClass >= 420) return "480p";
  return "360p";
}

/** Highest declared variant height (`RESOLUTION=WxH`) in an HLS master playlist. */
export function parseHlsMasterMaxHeight(manifestText: string): number | undefined {
  let maxHeight = 0;
  for (const rawLine of manifestText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("#EXT-X-STREAM-INF:")) continue;
    const height = hlsResolutionQualityClass(line) ?? 0;
    if (height > maxHeight) maxHeight = height;
  }
  return maxHeight > 0 ? maxHeight : undefined;
}

/**
 * The quality class (the "1080" in 1080p) a `RESOLUTION=WxH` attribute means.
 *
 * Height alone misreads letterboxed films: a 2.39:1 1080p encode is 1920x804
 * and would rank below a 900p stream. The long side scaled to 16:9 recovers the
 * class (1920 → 1080), the short side covers 4:3 and portrait, and the larger
 * of the two is the class. Undefined when the row declares no usable size.
 */
export function hlsResolutionQualityClass(streamInfLine: string): number | undefined {
  const match = /RESOLUTION=(\d+)x(\d+)/i.exec(streamInfLine);
  if (!match?.[1] || !match[2]) return undefined;
  const width = Number.parseInt(match[1], 10);
  const height = Number.parseInt(match[2], 10);
  if (!(width > 0) || !(height > 0)) return undefined;
  const short = Math.min(width, height);
  const long = Math.max(width, height);
  return Math.max(short, Math.round((long * 9) / 16));
}

/** Strongest HDR dynamic range declared across `#EXT-X-STREAM-INF` rows in a master playlist. */
export function detectHlsMasterDynamicRange(manifestText: string): VideoDynamicRange | undefined {
  let detected: VideoDynamicRange | undefined;
  const rank = (dr: VideoDynamicRange): number =>
    dr === "dolby-vision" ? 3 : dr === "hdr10" ? 2 : dr === "hlg" ? 1 : 0;
  for (const rawLine of manifestText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("#EXT-X-STREAM-INF:")) continue;
    const dr = detectHlsVariantDynamicRange(line);
    if (!dr) continue;
    if (!detected || rank(dr) > rank(detected)) {
      detected = dr;
    }
  }
  return detected;
}

export function parseHlsMasterVariants(
  manifestText: string,
  masterUrl: string,
): HlsLadderVariant[] {
  const lines = manifestText.split(/\r?\n/);
  const variants: HlsLadderVariant[] = [];
  let currentResolution = "";
  let currentBandwidth = 0;
  let currentName = "";
  let currentDynamicRange: VideoDynamicRange | undefined;
  const reset = () => {
    currentResolution = "";
    currentBandwidth = 0;
    currentName = "";
    currentDynamicRange = undefined;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith("#EXT-X-STREAM-INF:")) {
      const resolutionClass = hlsResolutionQualityClass(line);
      currentResolution = resolutionClass ? `${resolutionClass}p` : "";
      // Anchored so AVERAGE-BANDWIDTH, when it comes first, is not read as the peak.
      const bwMatch = /(?:^|[:,])BANDWIDTH=(\d+)/i.exec(line);
      currentBandwidth = bwMatch?.[1] ? Number.parseInt(bwMatch[1], 10) : 0;
      const nameMatch = /NAME="([^"]+)"/i.exec(line);
      currentName = nameMatch?.[1]?.trim() ?? "";
      currentDynamicRange = detectHlsVariantDynamicRange(line);
      continue;
    }
    if (!line || line.startsWith("#")) continue;
    if (!currentResolution && !currentName && currentBandwidth <= 0) continue;

    const absoluteUrl = resolveHlsVariantUrl(masterUrl, line);
    // The declared size is measured; NAME is whatever the packager typed, so a
    // row named "4K" that is really 1280x720 must read as 720p.
    const labelSource = currentResolution || currentName || (currentBandwidth > 0 ? "auto" : "");
    if (!labelSource || !absoluteUrl) {
      reset();
      continue;
    }

    const qualityLabel = normalizeQualityLabel(labelSource) ?? labelSource;
    // A row with no size and a non-numeric NAME has no quality evidence: rank
    // it 0, never its raw BANDWIDTH, which is millions of bits per second and
    // would outrank every real 2160p rung. Bandwidth only breaks ties when sorted.
    const qualityRank = qualityRankFromLabel(qualityLabel) ?? 0;

    const variant: HlsLadderVariant =
      currentDynamicRange !== undefined
        ? {
            url: absoluteUrl,
            qualityLabel,
            qualityRank,
            bandwidth: currentBandwidth > 0 ? currentBandwidth : undefined,
            dynamicRange: currentDynamicRange,
          }
        : {
            url: absoluteUrl,
            qualityLabel,
            qualityRank,
            bandwidth: currentBandwidth > 0 ? currentBandwidth : undefined,
          };
    variants.push(variant);
    reset();
  }

  return dedupeHlsVariantsByUrl(variants);
}

function resolveHlsVariantUrl(masterUrl: string, href: string): string | null {
  try {
    const url = new URL(href, masterUrl).toString();
    return blockedLiteralTargetReason(url) === null ? url : null;
  } catch {
    return null;
  }
}

function dedupeHlsVariantsByUrl(variants: readonly HlsLadderVariant[]): HlsLadderVariant[] {
  const seen = new Set<string>();
  const out: HlsLadderVariant[] = [];
  for (const variant of variants) {
    if (seen.has(variant.url)) continue;
    seen.add(variant.url);
    out.push(variant);
  }
  return out;
}

/**
 * `#EXT-X-MEDIA` rows declare rendition groups: `TYPE=AUDIO|SUBTITLES|…`,
 * `GROUP-ID`, `NAME`, `LANGUAGE`, `URI`, `DEFAULT`. Audio renditions may omit
 * URI entirely (muxed into the variant) — those still feed `audioLanguages`
 * even though there is no separate playlist to hand to a player.
 *
 * CLOSED-CAPTIONS renditions are skipped: they never carry a URI and mpv reads
 * the embedded captions in-container.
 */
export function parseHlsMasterRenditions(
  manifestText: string,
  masterUrl: string,
): Pick<HlsMasterInventory, "audioTracks" | "subtitleTracks" | "audioLanguages"> {
  const audioTracks: HlsRenditionTrack[] = [];
  const subtitleTracks: HlsRenditionTrack[] = [];
  const audioLanguages: string[] = [];
  const seenAudioLanguages = new Set<string>();
  const seenUrls = new Set<string>();

  for (const rawLine of manifestText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("#EXT-X-MEDIA:")) continue;
    const attrs = parseHlsTagAttributes(line.slice("#EXT-X-MEDIA:".length));
    const type = attrs["TYPE"]?.toUpperCase();
    if (type !== "AUDIO" && type !== "SUBTITLES") continue;

    const language = normalizeIsoLanguageCode(attrs["LANGUAGE"]) ?? attrs["LANGUAGE"]?.trim();
    if (type === "AUDIO" && language && !seenAudioLanguages.has(language)) {
      seenAudioLanguages.add(language);
      audioLanguages.push(language);
    }

    const uri = attrs["URI"];
    if (!uri) continue; // muxed rendition — language recorded above, nothing to hand a player
    const url = resolveHlsVariantUrl(masterUrl, uri);
    if (!url || seenUrls.has(url)) continue;
    seenUrls.add(url);

    const track: HlsRenditionTrack = {
      url,
      groupId: attrs["GROUP-ID"] ?? "",
      ...(language ? { language } : null),
      label: attrs["NAME"]?.trim() || language || url,
      isDefault: attrs["DEFAULT"]?.toUpperCase() === "YES",
    };
    if (type === "AUDIO") audioTracks.push(track);
    else subtitleTracks.push(track);
  }

  return { audioTracks, subtitleTracks, audioLanguages };
}

/**
 * Parse an `EXT-X` attribute list (`KEY=value,KEY="quoted"`). Quoted values may
 * contain commas; unquoted values terminate at the next comma per RFC 8216.
 */
function parseHlsTagAttributes(input: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  // Split on commas outside quotes in a single pass. A regex over the same
  // shape backtracks per position on hostile input (a long run of '-' fails
  // the '=' every time), and a hostile playlist is exactly what this parses.
  let start = 0;
  let inQuotes = false;
  const push = (end: number) => {
    const segment = input.slice(start, end);
    start = end + 1;
    const eq = segment.indexOf("=");
    if (eq < 0) return;
    const key = segment.slice(0, eq).trim().toUpperCase();
    if (!/^[A-Z0-9-]+$/.test(key)) return;
    const raw = segment.slice(eq + 1).trim();
    const quoted = raw.startsWith('"') ? /^"([^"]*)"/.exec(raw) : null;
    attrs[key] = raw.startsWith('"') ? (quoted?.[1] ?? "") : raw;
  };
  for (let i = 0; i <= input.length; i++) {
    if (input[i] === '"') inQuotes = !inQuotes;
    if (i === input.length || (input[i] === "," && !inQuotes)) push(i);
  }
  return attrs;
}
