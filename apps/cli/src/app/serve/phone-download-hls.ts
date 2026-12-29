/** Pure HLS playlist parser & local rewriter for plain unencrypted offline saves (no ffmpeg). */

export type HlsVariant = {
  readonly uri: string;
  readonly bandwidth: number;
  readonly height?: number;
};

export type HlsSegment = {
  readonly uri: string;
  readonly duration: number;
  readonly byteRange?: string;
};

export type ParsedHlsPlaylist =
  | { readonly kind: "encrypted"; readonly method: string }
  | { readonly kind: "master"; readonly variants: readonly HlsVariant[] }
  | {
      readonly kind: "media";
      readonly initUri?: string;
      readonly targetDuration: number;
      readonly segments: readonly HlsSegment[];
    };

function resolveUri(raw: string, baseUrl: string): string {
  return new URL(raw, baseUrl).href;
}

function attrValue(line: string, name: string): string | undefined {
  const quoted = new RegExp(`${name}="([^"]*)"`, "i").exec(line);
  if (quoted?.[1] !== undefined) return quoted[1];
  const bare = new RegExp(`${name}=([^,\\s]+)`, "i").exec(line);
  return bare?.[1];
}

export function parseHlsPlaylist(text: string, baseUrl: string): ParsedHlsPlaylist {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  for (const line of lines) {
    if (line.startsWith("#EXT-X-KEY:")) {
      const method = (attrValue(line, "METHOD") ?? "NONE").toUpperCase();
      if (method !== "NONE") return { kind: "encrypted", method };
    }
    if (line.startsWith("#EXT-X-SESSION-KEY:")) {
      const method = (attrValue(line, "METHOD") ?? "NONE").toUpperCase();
      if (method !== "NONE") return { kind: "encrypted", method };
    }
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
    variants.push({
      uri: resolveUri(next, baseUrl),
      bandwidth,
      ...(height ? { height } : {}),
    });
  }
  if (variants.length > 0) return { kind: "master", variants };

  let initUri: string | undefined;
  let targetDuration = 10;
  let pendingDuration: number | undefined;
  let pendingRange: string | undefined;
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
      continue;
    }
    if (line.startsWith("#EXTINF:")) {
      const val = line.slice("#EXTINF:".length).split(",")[0];
      const parsed = Number(val);
      pendingDuration = Number.isFinite(parsed) && parsed > 0 ? parsed : targetDuration;
      continue;
    }
    if (line.startsWith("#EXT-X-BYTERANGE:")) {
      pendingRange = line.slice("#EXT-X-BYTERANGE:".length).trim();
      continue;
    }
    if (line.startsWith("#")) continue;
    segments.push({
      uri: resolveUri(line, baseUrl),
      duration: pendingDuration ?? targetDuration,
      ...(pendingRange ? { byteRange: pendingRange } : {}),
    });
    pendingDuration = undefined;
    pendingRange = undefined;
  }

  return {
    kind: "media",
    ...(initUri ? { initUri } : {}),
    targetDuration,
    segments,
  };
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
  if (input.initFile) {
    lines.push(`#EXT-X-MAP:URI="${input.initFile}"`);
  }
  for (const segment of input.segments) {
    lines.push(`#EXTINF:${segment.duration.toFixed(3)},`);
    lines.push(segment.file);
  }
  lines.push("#EXT-X-ENDLIST");
  return `${lines.join("\n")}\n`;
}

export function parseQualityMaxHeight(quality: string | undefined): number | undefined {
  if (!quality || quality === "best") return undefined;
  const match = /^(\d+)p$/i.exec(quality);
  return match ? Number(match[1]) : undefined;
}
