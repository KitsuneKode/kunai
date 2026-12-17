import { animeQualityFields } from "../shared/anime-source-presentation";
import type { MiruroPipeStream } from "./direct";

export function rankMiruroStreams(streams: readonly MiruroPipeStream[]): MiruroPipeStream[] {
  return streams
    .map((stream, index) => ({ stream, index }))
    .sort((a, b) => {
      const activeDelta = Number(b.stream.isActive === true) - Number(a.stream.isActive === true);
      if (activeDelta !== 0) return activeDelta;
      const cdnDelta = Number(isMiruroCdnStream(b.stream)) - Number(isMiruroCdnStream(a.stream));
      if (cdnDelta !== 0) return cdnDelta;
      const qualityDelta =
        qualityRankFromMiruroStream(b.stream) - qualityRankFromMiruroStream(a.stream);
      if (qualityDelta !== 0) return qualityDelta;
      return a.index - b.index;
    })
    .map(({ stream }) => stream);
}

function isMiruroCdnStream(stream: MiruroPipeStream): boolean {
  if (!stream.url) return false;
  try {
    const host = new URL(stream.url).hostname.toLowerCase();
    return host.includes("uwucdn") || host.includes("owocdn");
  } catch {
    return false;
  }
}

/**
 * `bonk`'s CDN (ibyteimg.com) is image-only and serves PNG placeholders for
 * video segments — such streams must never count as a successful resolve.
 */
export function isMiruroPlaceholderStream(stream: MiruroPipeStream): boolean {
  if (!stream.url) return false;
  try {
    return new URL(stream.url).hostname.toLowerCase().includes("ibyteimg");
  } catch {
    return false;
  }
}

function qualityRankFromMiruroStream(stream: MiruroPipeStream): number {
  return animeQualityFields(stream.quality, stream.resolution?.height).qualityRank;
}
