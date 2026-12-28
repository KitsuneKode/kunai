import { mkdir, unlink } from "node:fs/promises";
import { join } from "node:path";

import type { PlaybackTimingMetadata } from "@/domain/types";
import { getKunaiPaths } from "@kunai/storage";

export function formatOgmTimestamp(ms: number): string {
  const safeMs = Math.max(0, Math.round(ms));
  const totalSeconds = Math.floor(safeMs / 1000);
  const msec = safeMs % 1000;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(msec).padStart(3, "0")}`;
}

export interface ChapterSegment {
  readonly startMs: number;
  readonly endMs: number;
  readonly title: string;
}

/** Timed segment kinds, in push order, with the length assumed when a range has no end. */
const MARKER_KINDS = [
  { key: "recap", title: "Recap", fallbackMs: 60_000 },
  { key: "intro", title: "Intro", fallbackMs: 90_000 },
  { key: "credits", title: "Credits", fallbackMs: 90_000 },
  { key: "preview", title: "Preview", fallbackMs: 30_000 },
  { key: "sponsor", title: "Sponsor", fallbackMs: 30_000 },
] as const;

function sanitizeChapterTitle(title: string): string {
  return title
    .replace(/[\r\n]+/g, " ")
    .replace(/[\\=;#]/g, "\\$&")
    .trim();
}

/** Shorter leftovers than this are not worth a chapter of their own. */
const MIN_PIECE_MS = 1_000;

/** The creator's chapters with each marked range cut out, and the chapter resuming after it. */
function splitChaptersAround(
  chapters: readonly ChapterSegment[],
  markers: readonly ChapterSegment[],
): readonly ChapterSegment[] {
  const cuts = markers
    .map(({ startMs, endMs, title }, index) => ({
      startMs,
      endMs: Math.min(endMs, markers[index + 1]?.startMs ?? endMs),
      title,
    }))
    .filter((cut) => cut.endMs > cut.startMs);
  const pieces: ChapterSegment[] = [...cuts];
  chapters.forEach((chapter, index) => {
    const end = Math.min(chapter.endMs, chapters[index + 1]?.startMs ?? chapter.endMs);
    let from = chapter.startMs;
    for (const cut of cuts) {
      if (cut.endMs <= from || cut.startMs >= end) continue;
      if (cut.startMs - from >= MIN_PIECE_MS) {
        pieces.push({ startMs: from, endMs: cut.startMs, title: chapter.title });
      }
      from = Math.max(from, cut.endMs);
    }
    if (from === chapter.startMs ? end > from : end - from >= MIN_PIECE_MS) {
      pieces.push({ startMs: from, endMs: end, title: chapter.title });
    }
  });
  return pieces.sort((a, b) => a.startMs - b.startMs);
}

/**
 * Builds non-overlapping, continuous chapter segments from timing metadata.
 */
export function buildChapterSegmentsFromTiming(
  timing: PlaybackTimingMetadata | null | undefined,
  fallbackDurationMs = 86_400_000,
): readonly ChapterSegment[] {
  if (!timing) return [];

  const markers: Array<ChapterSegment & { readonly key: string }> = [];
  for (const { key, title, fallbackMs } of MARKER_KINDS) {
    for (const range of timing[key] ?? []) {
      const startMs = range?.startMs;
      if (startMs === undefined || startMs === null || startMs < 0) continue;
      const endMs = range.endMs;
      const hasEnd = endMs !== undefined && endMs !== null && endMs > startMs;
      markers.push({
        key,
        startMs: Math.round(startMs),
        endMs: Math.round(hasEnd ? endMs : startMs + fallbackMs),
        title: range.label?.trim() || title,
      });
    }
  }

  const creatorChapters = (timing.chapters ?? [])
    .filter(
      (ch) => Number.isFinite(ch.startMs) && Number.isFinite(ch.endMs) && ch.endMs > ch.startMs,
    )
    .map((ch) => ({
      startMs: Math.max(0, Math.round(ch.startMs)),
      endMs: Math.round(ch.endMs),
      title: ch.title.trim(),
    }))
    .filter((ch) => ch.title.length > 0)
    .sort((a, b) => a.startMs - b.startMs);

  markers.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);

  if (creatorChapters.length > 0) return splitChaptersAround(creatorChapters, markers);

  if (markers.length === 0) return [];

  const chapters: ChapterSegment[] = [];
  let cursor = 0;

  for (let i = 0; i < markers.length; i++) {
    const marker = markers[i];
    if (!marker) continue;
    if (marker.startMs > cursor + 1000) {
      const prevMarker = i > 0 ? markers[i - 1] : undefined;
      const gapTitle =
        cursor === 0 ? "Prologue" : prevMarker?.title === "Credits" ? "Epilogue" : "Episode";
      chapters.push({
        startMs: cursor,
        endMs: marker.startMs,
        title: gapTitle,
      });
    }

    const nextMarker = markers[i + 1];
    const boundedEnd = nextMarker ? Math.min(marker.endMs, nextMarker.startMs) : marker.endMs;
    const finalEnd = nextMarker
      ? Math.max(
          marker.startMs,
          Math.min(Math.max(boundedEnd, marker.startMs + 100), nextMarker.startMs),
        )
      : Math.max(boundedEnd, marker.startMs + 1000);

    chapters.push({
      startMs: marker.startMs,
      endMs: finalEnd,
      title: marker.title,
    });
    cursor = finalEnd;
  }

  // After the last marker (typically credits or preview), add Epilogue or Episode tail if open-ended
  const lastMarker = markers[markers.length - 1];
  if (lastMarker?.title === "Credits") {
    chapters.push({
      startMs: cursor,
      endMs: Math.max(cursor + 1000, fallbackDurationMs),
      title: "Epilogue",
    });
  } else if (lastMarker && ["intro", "recap", "sponsor"].includes(lastMarker.key)) {
    chapters.push({
      startMs: cursor,
      endMs: Math.max(cursor + 1000, fallbackDurationMs),
      title: "Episode",
    });
  }

  return chapters;
}

/**
 * Builds an FFmpeg / libavformat FFMETADATA chapter string.
 * This format is parsed natively by libavformat inside mpv's demuxer.
 */
export function buildFfmetadataChaptersFromTiming(
  timing: PlaybackTimingMetadata | null | undefined,
  fallbackDurationMs = 86_400_000,
): string | null {
  const chapters = buildChapterSegmentsFromTiming(timing, fallbackDurationMs);
  if (chapters.length === 0) return null;

  const lines: string[] = [";FFMETADATA1\n"];

  for (const ch of chapters) {
    lines.push("[CHAPTER]");
    lines.push("TIMEBASE=1/1000");
    lines.push(`START=${ch.startMs}`);
    lines.push(`END=${ch.endMs}`);
    lines.push(`title=${sanitizeChapterTitle(ch.title)}\n`);
  }

  return lines.join("\n");
}

export function buildOgmChaptersFromTiming(
  timing: PlaybackTimingMetadata | null | undefined,
): string | null {
  const chapters = buildChapterSegmentsFromTiming(timing);
  if (chapters.length === 0) return null;

  const lines: string[] = [];
  chapters.forEach((item, index) => {
    const num = String(index + 1).padStart(2, "0");
    lines.push(`CHAPTER${num}=${formatOgmTimestamp(item.startMs)}`);
    lines.push(`CHAPTER${num}NAME=${item.title}`);
  });
  return lines.join("\n") + "\n";
}

export async function writeMpvChaptersFile(
  timing: PlaybackTimingMetadata | null | undefined,
  id: string,
  cacheDir: string = getKunaiPaths().cacheDir,
): Promise<string | null> {
  const content = buildFfmetadataChaptersFromTiming(timing);
  if (!content) return null;

  const chaptersDir = join(cacheDir, "chapters");
  await mkdir(chaptersDir, { recursive: true });

  const sanitizedId = id.replace(/[^a-zA-Z0-9_-]/g, "_");
  const filePath = join(chaptersDir, `kunai-chapters-${sanitizedId}.ffmeta`);
  await Bun.write(filePath, content);
  return filePath;
}

export async function removeMpvChaptersFile(filePath: string | null | undefined): Promise<void> {
  if (!filePath) return;
  try {
    await unlink(filePath);
  } catch {
    // Ignore cleanup error if file was already removed
  }
}
