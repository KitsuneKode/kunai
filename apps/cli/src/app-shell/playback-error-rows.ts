// The failed screen's content, as rows of segments
//
// Pure, so what a failure says can be tested without drawing it.

import type { ErrorScenario } from "@/domain/playback/playback-problem";

import type { ErrorDebugExcerpt } from "./error-debug-excerpt";
import type { ErrorNextStep } from "./playback-error-next-step";
import type { PlaybackFailureWaterfallModel } from "./playback-failure-waterfall";
import { sanitizeTerminalText, truncateLine, wrapText } from "./shell-text";

export type ErrorRowTone = "danger" | "accent" | "text" | "ok" | "muted" | "dim";

export type ErrorRowSegment = { readonly text: string; readonly tone: ErrorRowTone };
export type ErrorRow = { readonly segments: readonly ErrorRowSegment[] };

const BLANK: ErrorRow = { segments: [] };

// Segment text is provider/mpv-controlled (failure details, scenario titles) —
// sanitize at row construction so the per-cell renderer never sees raw escapes.
const row = (text: string, tone: ErrorRowTone): ErrorRow => ({
  segments: [{ text: sanitizeTerminalText(text), tone }],
});

/** The plain text of a row — what the renderer measures and tests assert on. */
export function rowText(input: ErrorRow): string {
  return input.segments.map((segment) => segment.text).join("");
}

function scenarioRows(scenario: ErrorScenario, textWidth: number | undefined): readonly ErrorRow[] {
  // What to press is the next step's job; these rows say what happened.
  const said = (text: string) => textRows(text, "text", textWidth, MESSAGE_MAX_LINES);
  switch (scenario.kind) {
    case "provider-timeout":
      return said(`${scenario.providerName} did not answer in ${scenario.elapsedSec} s.`);
    case "stream-broken":
      return said(`The stream stopped, attempt ${scenario.attempt} of ${scenario.maxAttempts}.`);
    case "network-offline":
      return [...said("You're offline."), row("/library has your downloads", "accent")];
    case "provider-session":
      return said(`${scenario.providerName} needs you to sign in.`);
    case "title-unavailable":
      return said(`${scenario.title?.trim() || "This title"} was not found.`);
  }
}

function waterfallRows(model: PlaybackFailureWaterfallModel): readonly ErrorRow[] {
  const heading = `${model.title}${model.truncated ? ", more in /diagnostics" : ""}`;
  const rows: ErrorRow[] = [BLANK, row(heading, "dim")];

  for (const entry of model.rows) {
    const marker = entry.status === "succeeded" ? "✓" : entry.status === "failed" ? "x" : "·";
    const tone: ErrorRowTone =
      entry.status === "succeeded" ? "ok" : entry.status === "failed" ? "danger" : "dim";
    // SAFETY: serverId/message are provider-controlled and unwrapped — truncate
    // so long unbreakable tokens clip at a word edge instead of mid-panel.
    const segments: ErrorRowSegment[] = [
      { text: `${marker} ${sanitizeTerminalText(truncateLine(entry.label, 60))}`, tone },
    ];
    if (entry.detail)
      segments.push({
        text: `  ${sanitizeTerminalText(truncateLine(entry.detail, 100))}`,
        tone: "dim",
      });
    rows.push({ segments });
  }

  return rows;
}

/**
 * A free-text row, wrapped to the panel's text column when the caller knows
 * it. The renderer clips cells at the panel edge — without wrapping, the one
 * sentence that says *what failed* was cut mid-word.
 */
function textRows(
  text: string,
  tone: ErrorRowTone,
  textWidth: number | undefined,
  maxLines: number,
): readonly ErrorRow[] {
  if (textWidth === undefined || textWidth <= 0) return [row(text, tone)];
  return wrapText(text, textWidth, maxLines).map((line) => row(line, tone));
}

const NEXT_MAX_LINES = 3;

/** The single next step, then the install command when there is one. */
function nextStepRows(next: ErrorNextStep, textWidth: number | undefined): readonly ErrorRow[] {
  const text = `${next.text.charAt(0).toUpperCase()}${next.text.slice(1)}.`;
  return [
    BLANK,
    ...textRows(text, "text", textWidth, NEXT_MAX_LINES),
    ...next.extra.flatMap((extra) =>
      textRows(
        extra.text,
        extra.kind === "command" ? "accent" : "muted",
        textWidth,
        NEXT_MAX_LINES,
      ),
    ),
  ];
}

const MESSAGE_MAX_LINES = 3;
const DEBUG_MAX_LINES = 2;

function debugRows(excerpt: ErrorDebugExcerpt, textWidth?: number): readonly ErrorRow[] {
  const rows: ErrorRow[] = [
    BLANK,
    row("debug", "dim"),
    ...textRows(excerpt.message, "muted", textWidth, DEBUG_MAX_LINES),
  ];
  if (excerpt.topFrame) rows.push(...textRows(excerpt.topFrame, "dim", textWidth, DEBUG_MAX_LINES));
  return rows;
}

export function buildErrorRows(input: {
  readonly message: string;
  readonly scenario?: ErrorScenario;
  readonly waterfall?: PlaybackFailureWaterfallModel | null;
  readonly debugExcerpt?: ErrorDebugExcerpt | null;
  /** The one thing to do now. Absent only for callers that have no problem model. */
  readonly nextStep?: ErrorNextStep | undefined;
  /** Text width in columns; free text wraps to it instead of clipping. */
  readonly textWidth?: number;
  /** A failed start, not a missing player: say that the episode is still unwatched. */
  readonly recoveryAffordance?: boolean;
}): readonly ErrorRow[] {
  const { textWidth } = input;
  const rows: ErrorRow[] = input.scenario
    ? [...scenarioRows(input.scenario, textWidth)]
    : [...textRows(input.message, "text", textWidth, MESSAGE_MAX_LINES)];
  if (input.recoveryAffordance) rows.push(row("Not marked as watched.", "muted"));
  if (input.nextStep) rows.push(...nextStepRows(input.nextStep, textWidth));
  // Attempts that all worked do not explain a failure.
  if (input.waterfall?.rows.some((entry) => entry.status !== "succeeded"))
    rows.push(...waterfallRows(input.waterfall));
  if (input.debugExcerpt) rows.push(...debugRows(input.debugExcerpt, textWidth));
  return rows;
}
