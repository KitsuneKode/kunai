import type {
  PlaybackChapter,
  PlaybackTimingMetadata,
  PlaybackTimingSegment,
  StreamInfo,
  TitleInfo,
} from "@/domain/types";
import { isJsonNumber, isJsonObject, isJsonString } from "@kunai/types";

export function extractProviderNativeTiming(
  stream: StreamInfo,
  title: TitleInfo,
): PlaybackTimingMetadata | null {
  const selectedStream = stream.providerResolveResult?.streams.find(
    (candidate) => candidate.id === stream.providerResolveResult?.selectedStreamId,
  );
  const metadata = selectedStream?.metadata;
  if (!metadata) return null;

  const intro = normalizeProviderTimingSegment(metadata.intro);
  const credits = normalizeProviderTimingSegment(metadata.outro);
  const chapters = normalizeProviderChapters(metadata.chapters);
  if (!intro && !credits && chapters.length === 0) return null;

  return {
    tmdbId: title.id,
    type: title.type === "movie" ? "movie" : "series",
    intro: intro ? [intro] : [],
    recap: [],
    credits: credits ? [credits] : [],
    preview: [],
    ...(chapters.length > 0 ? { chapters } : undefined),
  };
}

function normalizeProviderChapters<T>(value: T): readonly PlaybackChapter[] {
  if (!Array.isArray(value)) return [];
  const out: PlaybackChapter[] = [];
  for (const item of value) {
    if (!isJsonObject(item)) continue;
    const start = item.startSeconds;
    const end = item.endSeconds;
    const title = isJsonString(item.title) ? item.title.trim() : "";
    if (!isJsonNumber(start) || !isJsonNumber(end) || start < 0 || end <= start || !title) {
      continue;
    }
    out.push({
      startMs: Math.round(start * 1000),
      endMs: Math.round(end * 1000),
      title,
    });
  }
  return out;
}

function normalizeProviderTimingSegment<T>(value: T): PlaybackTimingSegment | null {
  if (!isJsonObject(value)) return null;
  const start = value.start;
  const end = value.end;
  if (!isJsonNumber(start) || !isJsonNumber(end)) return null;
  if (end <= start) return null;
  return {
    startMs: Math.round(start * 1000),
    endMs: Math.round(end * 1000),
  };
}
