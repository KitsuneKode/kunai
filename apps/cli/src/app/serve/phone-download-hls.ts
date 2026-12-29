/** Pure HLS playlist parser & local rewriter for plain unencrypted offline saves (no ffmpeg). */

export const UNSAVABLE_STREAM_ERROR = "This source cannot be saved. Try another source.";

export type HlsByteRange = {
  readonly start: number;
  readonly end: number;
};

export type HlsAudioTrack = {
  readonly groupId: string;
  readonly uri?: string;
  readonly name: string;
  readonly language?: string;
  readonly isDefault: boolean;
  readonly autoSelect: boolean;
};

export type HlsVariant = {
  readonly uri: string;
  readonly bandwidth: number;
  readonly height?: number;
  readonly audioGroup?: string;
  readonly codecs?: string;
  readonly resolution?: string;
};

export type HlsSegment = {
  readonly uri: string;
  readonly duration: number;
  readonly byteRange?: HlsByteRange;
};

export type ParsedHlsPlaylist =
  | { readonly kind: "encrypted"; readonly method: string }
  | {
      readonly kind: "master";
      readonly variants: readonly HlsVariant[];
      readonly audioTracks: readonly HlsAudioTrack[];
    }
  | {
      readonly kind: "media";
      readonly initUri?: string;
      readonly initByteRange?: HlsByteRange;
      readonly targetDuration: number;
      readonly segments: readonly HlsSegment[];
    };

export type SavedHlsSegment = {
  readonly uri: string;
  readonly duration: number;
  readonly file: string;
  readonly byteRange?: HlsByteRange;
};

function resolveUri(raw: string, baseUrl: string): string {
  return new URL(raw, baseUrl).href;
}

function attrValue(line: string, name: string): string | undefined {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const quoted = new RegExp(`(?:^|[:,])${escaped}="([^"]*)"`, "i").exec(line);
  if (quoted?.[1] !== undefined) return quoted[1];
  const bare = new RegExp(`(?:^|[:,])${escaped}=([^,\\s]+)`, "i").exec(line);
  return bare?.[1];
}

function parseByteRange(raw: string, previousEnd: number | undefined): HlsByteRange | undefined {
  const match = /^(\d+)(?:@(\d+))?$/.exec(raw.trim());
  if (!match?.[1]) return undefined;
  const length = Number(match[1]);
  if (!Number.isFinite(length) || length <= 0) return undefined;
  const start = match[2] !== undefined ? Number(match[2]) : (previousEnd ?? -1) + 1;
  if (!Number.isFinite(start) || start < 0) return undefined;
  return { start, end: start + length - 1 };
}

type MutableAudioTrack = {
  groupId: string;
  uri?: string;
  name: string;
  language?: string;
  isDefault: boolean;
  autoSelect: boolean;
};

type MutableVariant = {
  uri: string;
  bandwidth: number;
  height?: number;
  audioGroup?: string;
  codecs?: string;
  resolution?: string;
};

type MutableSegment = {
  uri: string;
  duration: number;
  byteRange?: HlsByteRange;
};

type MutableMedia = {
  kind: "media";
  initUri?: string;
  initByteRange?: HlsByteRange;
  targetDuration: number;
  segments: readonly HlsSegment[];
};

function parseAudioTrack(line: string, baseUrl: string): HlsAudioTrack | null {
  const type = attrValue(line, "TYPE")?.toUpperCase();
  if (type !== "AUDIO") return null;
  const groupId = attrValue(line, "GROUP-ID");
  if (!groupId) return null;
  const uriRaw = attrValue(line, "URI");
  const language = attrValue(line, "LANGUAGE");
  const track: MutableAudioTrack = {
    groupId,
    name: attrValue(line, "NAME") ?? language ?? "Audio",
    isDefault: attrValue(line, "DEFAULT")?.toUpperCase() === "YES",
    autoSelect: attrValue(line, "AUTOSELECT")?.toUpperCase() === "YES",
  };
  if (uriRaw) track.uri = resolveUri(uriRaw, baseUrl);
  if (language) track.language = language;
  return track;
}

export function parseHlsPlaylist(text: string, baseUrl: string): ParsedHlsPlaylist {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  for (const line of lines) {
    if (line.startsWith("#EXT-X-KEY:") || line.startsWith("#EXT-X-SESSION-KEY:")) {
      const method = (attrValue(line, "METHOD") ?? "NONE").toUpperCase();
      if (method !== "NONE") return { kind: "encrypted", method };
    }
  }

  const audioTracks: HlsAudioTrack[] = [];
  for (const line of lines) {
    if (!line.startsWith("#EXT-X-MEDIA:")) continue;
    const parsed = parseAudioTrack(line, baseUrl);
    if (parsed) audioTracks.push(parsed);
  }

  const variants: HlsVariant[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line || !line.startsWith("#EXT-X-STREAM-INF:")) continue;
    const next = lines.slice(i + 1).find((candidate) => !candidate.startsWith("#"));
    if (!next) continue;
    const bandwidth = Number(attrValue(line, "BANDWIDTH") ?? "0") || 0;
    const resolution = attrValue(line, "RESOLUTION");
    const heightMatch = resolution ? /^\d+x(\d+)$/i.exec(resolution) : null;
    const height = heightMatch ? Number(heightMatch[1]) : undefined;
    const audioGroup = attrValue(line, "AUDIO");
    const codecs = attrValue(line, "CODECS");
    const variant: MutableVariant = {
      uri: resolveUri(next, baseUrl),
      bandwidth,
    };
    if (height) variant.height = height;
    if (audioGroup) variant.audioGroup = audioGroup;
    if (codecs) variant.codecs = codecs;
    if (resolution) variant.resolution = resolution;
    variants.push(variant);
  }
  if (variants.length > 0) return { kind: "master", variants, audioTracks };

  let initUri: string | undefined;
  let initByteRange: HlsByteRange | undefined;
  let targetDuration = 10;
  let pendingDuration: number | undefined;
  let pendingRangeRaw: string | undefined;
  const lastEndByUri = new Map<string, number>();
  const segments: HlsSegment[] = [];

  for (const line of lines) {
    if (line.startsWith("#EXT-X-TARGETDURATION:")) {
      const parsed = Number(line.slice("#EXT-X-TARGETDURATION:".length));
      if (Number.isFinite(parsed) && parsed > 0) targetDuration = parsed;
      continue;
    }
    if (line.startsWith("#EXT-X-MAP:")) {
      const uri = attrValue(line, "URI");
      if (uri) initUri = resolveUri(uri, baseUrl);
      const mapRange = attrValue(line, "BYTERANGE");
      if (mapRange) initByteRange = parseByteRange(mapRange, -1);
      continue;
    }
    if (line.startsWith("#EXTINF:")) {
      const val = line.slice("#EXTINF:".length).split(",")[0];
      const parsed = Number(val);
      pendingDuration = Number.isFinite(parsed) && parsed > 0 ? parsed : targetDuration;
      continue;
    }
    if (line.startsWith("#EXT-X-BYTERANGE:")) {
      pendingRangeRaw = line.slice("#EXT-X-BYTERANGE:".length).trim();
      continue;
    }
    if (line.startsWith("#")) continue;
    const uri = resolveUri(line, baseUrl);
    const segment: MutableSegment = {
      uri,
      duration: pendingDuration ?? targetDuration,
    };
    if (pendingRangeRaw) {
      const range = parseByteRange(pendingRangeRaw, lastEndByUri.get(uri));
      if (range) {
        segment.byteRange = range;
        lastEndByUri.set(uri, range.end);
      }
    }
    segments.push(segment);
    pendingDuration = undefined;
    pendingRangeRaw = undefined;
  }

  const media: MutableMedia = { kind: "media", targetDuration, segments };
  if (initUri) media.initUri = initUri;
  if (initByteRange) media.initByteRange = initByteRange;
  return media;
}

/** Picks the best variant at or below `maxHeight` (or the smallest if all exceed it). */
export function selectHlsVariant(
  variants: readonly HlsVariant[],
  maxHeight?: number,
): HlsVariant | undefined {
  if (variants.length === 0) return undefined;
  const sorted = [...variants].sort(
    (a, b) => (b.height ?? 0) - (a.height ?? 0) || b.bandwidth - a.bandwidth,
  );
  if (!maxHeight) return sorted[0];
  const fitting = sorted.find((v) => !v.height || v.height <= maxHeight);
  return fitting ?? sorted[sorted.length - 1];
}

export type AudioSelection =
  | { readonly kind: "muxed" }
  | { readonly kind: "separate"; readonly track: HlsAudioTrack }
  | { readonly kind: "unsupported" };

function matchesAudioLang(track: HlsAudioTrack, preferred: string | undefined): boolean {
  if (!preferred) return false;
  const want = preferred.trim().toLowerCase();
  const lang = track.language?.trim().toLowerCase() ?? "";
  const name = track.name.trim().toLowerCase();
  if (!want) return false;
  return (
    lang === want ||
    lang.startsWith(`${want}-`) ||
    (want === "dub" && /eng|en|dub/.test(`${lang} ${name}`)) ||
    (want === "sub" && /jpn|ja|orig/.test(`${lang} ${name}`))
  );
}

/**
 * Resolves a variant's `AUDIO` group against the master playlist's `#EXT-X-MEDIA` tracks.
 * Per RFC 8216, an audio entry without `URI` means muxed inside the video segments.
 */
export function selectHlsAudioTrack(
  variant: HlsVariant,
  audioTracks: readonly HlsAudioTrack[],
  preferredLanguage?: string,
): AudioSelection {
  if (!variant.audioGroup) return { kind: "muxed" };
  const group = audioTracks.filter((track) => track.groupId === variant.audioGroup);
  if (group.length === 0) return { kind: "unsupported" };
  const separate = group.filter((track) => Boolean(track.uri));
  if (separate.length === 0) return { kind: "muxed" };
  const preferred = separate.find((track) => matchesAudioLang(track, preferredLanguage));
  if (preferred) return { kind: "separate", track: preferred };
  const defaultTrack = separate.find((track) => track.isDefault);
  if (defaultTrack) return { kind: "separate", track: defaultTrack };
  const autoTrack = separate.find((track) => track.autoSelect);
  if (autoTrack) return { kind: "separate", track: autoTrack };
  const first = separate[0];
  return first ? { kind: "separate", track: first } : { kind: "unsupported" };
}

export function buildLocalHlsPlaylist(input: {
  readonly targetDuration: number;
  readonly initFile?: string;
  readonly segments: readonly { readonly file: string; readonly duration: number }[];
}): string {
  const lines = [
    "#EXTM3U",
    `#EXT-X-VERSION:${input.initFile ? 7 : 3}`,
    `#EXT-X-TARGETDURATION:${Math.max(1, Math.ceil(input.targetDuration))}`,
    "#EXT-X-MEDIA-SEQUENCE:0",
    "#EXT-X-PLAYLIST-TYPE:VOD",
  ];
  if (input.initFile) lines.push(`#EXT-X-MAP:URI="${input.initFile}"`);
  for (const segment of input.segments) {
    lines.push(`#EXTINF:${segment.duration.toFixed(3)},`);
    lines.push(segment.file);
  }
  lines.push("#EXT-X-ENDLIST");
  return `${lines.join("\n")}\n`;
}

export function buildLocalMasterPlaylist(input: {
  readonly videoFile: string;
  readonly audioFile: string;
  readonly audioName: string;
  readonly audioLanguage?: string;
  readonly bandwidth: number;
  readonly resolution?: string;
  readonly codecs?: string;
}): string {
  const safeName = input.audioName.replace(/"/g, "'");
  const mediaParts = [
    "TYPE=AUDIO",
    'GROUP-ID="audio"',
    `NAME="${safeName}"`,
    "DEFAULT=YES",
    "AUTOSELECT=YES",
    `URI="${input.audioFile}"`,
  ];
  if (input.audioLanguage) mediaParts.splice(3, 0, `LANGUAGE="${input.audioLanguage}"`);
  const streamParts = [`BANDWIDTH=${Math.max(1, input.bandwidth)}`, 'AUDIO="audio"'];
  if (input.resolution) streamParts.push(`RESOLUTION=${input.resolution}`);
  if (input.codecs) streamParts.push(`CODECS="${input.codecs}"`);
  return [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    `#EXT-X-MEDIA:${mediaParts.join(",")}`,
    `#EXT-X-STREAM-INF:${streamParts.join(",")}`,
    input.videoFile,
    "",
  ].join("\n");
}

export function hlsLayoutMatches(
  previous: readonly { readonly duration: number }[],
  next: readonly { readonly duration: number }[],
  prevHasInit: boolean,
  nextHasInit: boolean,
): boolean {
  if (prevHasInit !== nextHasInit) return false;
  if (previous.length !== next.length) return false;
  for (let i = 0; i < previous.length; i += 1) {
    const a = previous[i];
    const b = next[i];
    if (!a || !b || Math.abs(a.duration - b.duration) > 0.25) return false;
  }
  return true;
}

export function parseQualityMaxHeight(quality: string | undefined): number | undefined {
  if (!quality || quality === "best") return undefined;
  const match = /^(\d+)p$/i.exec(quality);
  return match ? Number(match[1]) : undefined;
}
