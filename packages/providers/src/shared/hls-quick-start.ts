import { hlsResolutionQualityClass } from "./hls-ladder";
import { normalizeSubtitleLanguage } from "./subtitle-helpers";

/** With this many audio tracks or fewer, every one is kept. */
const KEEP_EVERY_AUDIO_UP_TO = 2;
/** The usual sub and dub pair, so the player's audio key always has both. */
const COMMON_AUDIO = new Set(["ja", "en"]);

/** The saved audio and quality settings, as written: "dub", "ja", "best", "1080p". */
export type PlaylistPreference = {
  readonly audio?: string;
  readonly quality?: string;
};

export type QuickStartMaster = {
  readonly text: string;
  /** The kept quality, as written in the playlist. */
  readonly variantUri: string;
};

function attributes(tag: string): ReadonlyMap<string, string> {
  return new Map(
    [...tag.matchAll(/[:,]\s*([A-Z0-9-]+)=("[^"]*"|[^",]*)/g)].map(([, name = "", value = ""]) => [
      name,
      value.replaceAll('"', ""),
    ]),
  );
}

type Variant = {
  readonly index: number;
  readonly uriIndex: number;
  readonly bandwidth: number;
  readonly audio: string | undefined;
  readonly quality: number | undefined;
};

function readVariants(lines: readonly string[]): readonly Variant[] {
  return lines.flatMap((line, index) => {
    if (!line.startsWith("#EXT-X-STREAM-INF:")) return [];
    const offset = lines.slice(index + 1).findIndex((next) => next.trim() && !next.startsWith("#"));
    if (offset < 0) return [];
    const tag = attributes(line);
    const uriIndex = index + 1 + offset;
    return [
      {
        index,
        uriIndex,
        bandwidth: Number(tag.get("BANDWIDTH")) || 0,
        audio: tag.get("AUDIO"),
        quality: hlsResolutionQualityClass(line),
      },
    ];
  });
}

/** The variants no better than the one asked for, or the smallest when all are. */
function withinQuality(
  variants: readonly Variant[],
  preference: string | undefined,
): readonly Variant[] {
  const limit = qualityLimit(preference);
  const within = variants.filter((variant) => (variant.quality ?? 0) <= limit);
  if (within.length > 0) return within;
  const smallest = Math.min(...variants.map((variant) => variant.quality ?? 0));
  return variants.filter((variant) => (variant.quality ?? 0) === smallest);
}

/**
 * The same master without the qualities above the one asked for. Unlike the
 * quick start it needs no check first: what is left is every other quality.
 */
export function limitHlsMasterQuality(manifestText: string, quality: string | undefined): string {
  const lines = manifestText.split(/\r?\n/);
  const variants = readVariants(lines);
  const kept = new Set(withinQuality(variants, quality));
  if (kept.size === variants.length) return manifestText;
  const dropped = new Set(
    variants.flatMap((variant) => (kept.has(variant) ? [] : [variant.index, variant.uriIndex])),
  );
  return lines.filter((_line, index) => !dropped.has(index)).join("\n");
}

/**
 * Cut a master playlist down to what one viewing needs.
 *
 * FFmpeg opens every quality and every audio track in a master, one after
 * another, before the first frame. A show with nine languages and three
 * qualities took 16 to 25 seconds to start, and 3 to 4 once cut to one of
 * each. This keeps the best quality within the one asked for, and of its audio
 * the default, the language asked for, Japanese and English.
 *
 * Null when there is nothing to gain. When someone asks for a language the
 * playlist does not name, every audio track stays, so none is hidden.
 */
export function quickStartHlsMaster(
  manifestText: string,
  preference: PlaylistPreference = {},
): QuickStartMaster | null {
  const lines = manifestText.split(/\r?\n/);
  const variants = readVariants(lines);
  const [first, ...others] = withinQuality(variants, preference.quality);
  if (!first) return null;
  const best = others.reduce((top, next) => (next.bandwidth > top.bandwidth ? next : top), first);

  const seen = new Set<string>();
  const audio = lines.flatMap((line, index) => {
    if (!line.startsWith("#EXT-X-MEDIA:")) return [];
    const tag = attributes(line);
    if (tag.get("TYPE") !== "AUDIO") return [];
    const name = tag.get("NAME") ?? "";
    const language = normalizeSubtitleLanguage(tag.get("LANGUAGE")?.split("-")[0] || name);
    // Some packagers list each track twice; the second copy costs a second fetch.
    const uri = tag.get("URI") ?? `muxed:${index}`;
    const wanted = tag.get("GROUP-ID") === best.audio && !seen.has(uri);
    if (wanted) seen.add(uri);
    return [{ index, name, language, wanted, isDefault: tag.get("DEFAULT") === "YES" }];
  });

  const offered = audio.filter((track) => track.wanted);
  const keptAudio = new Set(chooseAudio(offered, preference.audio).map((track) => track.index));
  if (variants.length === 1 && keptAudio.size === audio.length) return null;

  const dropped = new Set([
    ...audio.filter((track) => !keptAudio.has(track.index)).map((track) => track.index),
    ...variants.flatMap((variant) => (variant === best ? [] : [variant.index, variant.uriIndex])),
  ]);
  return {
    text: lines.filter((_line, index) => !dropped.has(index)).join("\n"),
    variantUri: lines[best.uriIndex]?.trim() ?? "",
  };
}

/** Encodes are rarely exact, so 1080p still takes a 1920x1088 one. */
function qualityLimit(preference: string | undefined): number {
  const value = preference?.trim().toLowerCase();
  if (value === "4k") return 2160 * 1.1;
  const stated = /^(\d{3,4})p?$/.exec(value ?? "")?.[1];
  return stated ? Number(stated) * 1.1 : Number.POSITIVE_INFINITY;
}

type AudioTrack = {
  readonly index: number;
  readonly name: string;
  readonly language: string | undefined;
  readonly isDefault: boolean;
};

function chooseAudio(
  offered: readonly AudioTrack[],
  preference: string | undefined,
): readonly AudioTrack[] {
  if (offered.length <= KEEP_EVERY_AUDIO_UP_TO) return offered;
  const asked = requestedLanguage(preference);
  if (asked && !offered.some((track) => track.language === asked)) return offered;
  const kept = offered.filter(
    (track) =>
      track.isDefault ||
      /\boriginal\b/i.test(track.name) ||
      track.language === asked ||
      COMMON_AUDIO.has(track.language ?? ""),
  );
  return kept.length > 0 ? kept : offered;
}

function requestedLanguage(preference: string | undefined): string | undefined {
  const value = preference?.trim().toLowerCase();
  if (!value || ["original", "sub", "none", "interactive", "fzf"].includes(value)) return undefined;
  return value === "dub" ? "en" : normalizeSubtitleLanguage(value);
}
