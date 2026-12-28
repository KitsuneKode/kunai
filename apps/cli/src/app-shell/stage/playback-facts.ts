// What the finding and playing screens say, worked out from session state
//
// Pure. The screens only arrange these.

import type { AskedSource } from "@/domain/playback/asked-source";
import type { PlaybackTimingMetadata, PlaybackTimingSegment } from "@/domain/types";

import type { LoadingShellStage, LoadingShellState } from "../types";

export type SourceRow = {
  readonly name: string;
  readonly words: string;
  /** How far along this source is, 0 to 1. */
  readonly share: number;
  readonly dead: boolean;
};

const STAGE_STEPS = {
  "finding-stream": { share: 0.2, words: "asking" },
  "preparing-provider": { share: 0.5, words: "checking the stream" },
  "preparing-player": { share: 0.8, words: "getting it ready" },
  "starting-playback": { share: 1, words: "opening the player" },
} as const satisfies Record<LoadingShellStage, { share: number; words: string }>;

const ASKED_WORDS = {
  asking: "asking",
  found: "has it",
  missing: "found nothing",
  "no-answer": "didn't answer",
  unusable: "didn't work",
} as const satisfies Record<AskedSource["outcome"], string>;

/** The sources being asked, under the ones that already failed. */
export function sourceRows(
  state: Pick<
    LoadingShellState,
    "stage" | "stageDetail" | "providerName" | "failover" | "askedSources"
  >,
): readonly SourceRow[] {
  const asked = state.askedSources ?? [];
  const droppedName = state.failover?.fromLabel;
  const leaving = state.stageDetail?.trim().endsWith("…") === true;
  if (
    !leaving &&
    asked.some(({ outcome }) => outcome === "asking") &&
    !asked.some(({ outcome }) => outcome === "found")
  )
    return [
      ...(droppedName && !asked.some(({ name }) => name === droppedName)
        ? [{ name: droppedName, words: "didn't work", share: 0, dead: true }]
        : []),
      ...asked.map(({ name, outcome }) => ({
        name,
        words: ASKED_WORDS[outcome],
        share: outcome === "asking" ? STAGE_STEPS["preparing-provider"].share : 0,
        dead: outcome !== "asking",
      })),
    ];
  const step = STAGE_STEPS[state.stage ?? "finding-stream"];
  const found = asked.find(({ outcome }) => outcome === "found")?.name;
  const name = found ?? state.failover?.toLabel ?? state.providerName ?? "Source";
  // "Cancelling…" or "Switching stream…" says something the step does not. The
  // notes without the ellipsis log internals the bar already covers.
  const detail = state.stageDetail?.trim();
  const current: SourceRow = {
    name,
    words: detail?.endsWith("…") ? detail : step.words,
    share: step.share,
    dead: false,
  };
  if (!droppedName || droppedName === name) return [current];
  return [{ name: droppedName, words: "didn't work", share: 0, dead: true }, current];
}

type SegmentKind = "recap" | "intro" | "preview" | "credits";

const SEGMENT_NAMES = {
  recap: "recap",
  intro: "opening",
  preview: "preview",
  credits: "credits",
} as const satisfies Record<SegmentKind, string>;

const SEGMENT_KINDS = ["recap", "intro", "preview", "credits"] as const;

type Window = { readonly name: string; readonly start: number; readonly end: number };

function timedWindow(name: string, segment: PlaybackTimingSegment): Window | null {
  const { startMs, endMs } = segment;
  if (endMs === null || !Number.isFinite(endMs)) return null;
  const start = startMs === null || !Number.isFinite(startMs) || startMs < 0 ? 0 : startMs / 1000;
  const end = endMs / 1000;
  return end > start ? { name, start, end } : null;
}

function timedWindows(timing: PlaybackTimingMetadata | null | undefined): readonly Window[] {
  if (!timing) return [];
  return SEGMENT_KINDS.flatMap((kind) =>
    (timing[kind] ?? []).flatMap((segment) => timedWindow(SEGMENT_NAMES[kind], segment) ?? []),
  );
}

/**
 * The part `b` would skip right now. The same window the player tests, so the
 * button is only on screen while the key does something.
 */
export function skippablePart(
  timing: PlaybackTimingMetadata | null | undefined,
  position: number | undefined,
): string | null {
  if (position === undefined || !Number.isFinite(position) || position < 0.5) return null;
  const inside = timedWindows(timing).find(
    ({ start, end }) => position >= start && position < end - 0.25,
  );
  return inside?.name ?? null;
}

export type TimelineRun = { readonly kind: "played" | "part" | "rest"; readonly columns: number };

export type Timeline = {
  readonly runs: readonly TimelineRun[];
  /** Names of the timed parts, each at the column where its part starts. */
  readonly labels: string;
};

export function buildTimeline(input: {
  readonly position: number;
  readonly duration: number;
  readonly timing: PlaybackTimingMetadata | null | undefined;
  readonly width: number;
}): Timeline {
  const { position, duration, width } = input;
  if (!(duration > 0) || width <= 0) return { runs: [], labels: "" };
  const column = (seconds: number) =>
    Math.max(0, Math.min(width, Math.round((seconds / duration) * width)));
  const windows = timedWindows(input.timing).map(({ name, start, end }) => ({
    name,
    from: column(start),
    to: Math.max(column(start) + 1, column(end)),
  }));
  const played = column(position);
  const runs: TimelineRun[] = [];
  for (let at = 0; at < width; at += 1) {
    const kind =
      at < played
        ? "played"
        : windows.some(({ from, to }) => at >= from && at < to)
          ? "part"
          : "rest";
    const last = runs.at(-1);
    if (last?.kind === kind) runs[runs.length - 1] = { kind, columns: last.columns + 1 };
    else runs.push({ kind, columns: 1 });
  }
  let labels = "";
  for (const { name, from } of windows.toSorted((a, b) => a.from - b.from)) {
    const at = Math.min(from, width - name.length);
    if (at < labels.length + (labels ? 2 : 0)) continue;
    labels = labels.padEnd(at) + name;
  }
  return { runs, labels };
}

const FILE_TYPE = /^(?:m3u8|hls|mpd|dash|mp4|mkv|webm)$/iu;

/** Keep the track number when a source supplies only a subtitle filename. */
export function plainSubtitle(label: string | undefined): string | undefined {
  return label?.replace(/^(\d+)\.(?:vtt|srt|ass)$/iu, "Track $1");
}

/** "1080p · VP9 · 60fps · 5.32 Mb/s" is 1080p60. The rest is for the picker. */
export function plainQuality(label: string | undefined): string | undefined {
  const [size, ...rest] = label?.split(/ · |, /u) ?? [];
  // A source that does not say hands over the file type, which answers nothing.
  if (size && FILE_TYPE.test(size)) return undefined;
  if (size?.toLowerCase() === "auto") return "Automatic";
  const fast = rest.some((part) => /^(?:4[89]|5\d|6\d|1\d\d)\s?fps$/iu.test(part));
  return size && fast && size.endsWith("p") ? `${size}60` : size;
}

const LANGUAGES = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });

/** Language codes as names: "ja, en" is "Japanese, English". */
export function plainLanguages(codes: string | undefined): string | undefined {
  return codes
    ?.split(", ")
    .map((code) =>
      /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/iu.test(code) ? (LANGUAGES.of(code) ?? code) : code,
    )
    .join(", ");
}

/** "YouTube · primary connection" is YouTube, however it was reached. */
export function plainSource(label: string | undefined): string | undefined {
  return label?.replace(/(?: ·|,) (?:primary|fallback) connection.*$/iu, "");
}

/** "S01 E06 — Name" as the number and the name, when there is a real name. */
export function splitEpisodeLabel(label: string): {
  readonly number?: string;
  readonly name?: string;
} {
  const match = /^S\d+\s*E(\d+)(?:\s+—\s+(.+))?$/u.exec(label);
  if (!match) return { name: label };
  const number = `Episode ${Number(match[1])}`;
  const name = match[2]?.trim() ?? "";
  return !name || /^episode\s+\d+$/iu.test(name) ? { number } : { number, name };
}
