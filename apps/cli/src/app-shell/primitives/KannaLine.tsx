import { Text } from "ink";
import { useSyncExternalStore } from "react";

import { companionFallbackGlyph } from "../companion-policy";
import { kannaRoams, subscribeKannaRoams } from "../kanna/roaming";
import { measureColumns, truncateLine } from "../shell-text";
import { palette } from "../shell-theme";
import { useShellDimensions } from "../use-viewport-policy";
import { useFrameTick } from "./SakuraPetal";

/**
 * How a line is delivered.
 *
 * - `resting` — she is waiting on you. One ear twitch, then stillness.
 * - `working` — she is doing something. The tail flicks once as the line lands.
 * - `settled` — it worked. The mark goes still and mint, like a finished petal.
 */
export type KannaLineTone = "resting" | "working" | "settled";

/**
 * The cell beside the glyph. One column in every frame, so nothing reflows.
 *
 * The marks are braille dots, the same family every terminal spinner uses, and
 * for the same reason: one cell wide in every font, and a single dot reads as a
 * flicker of movement rather than as punctuation. An apostrophe in this cell
 * turned her line into a quotation.
 */
const AT_REST = " ";
/** One dot, high: an ear. */
const EAR = "⠁";
/** Dots low in the cell, sweeping: a tail. */
const TAIL = ["⠄", "⠤", "⠠", AT_REST] as const;
const SETTLED = "·";

const TWITCH_INTERVAL_MS = 300;
const TWITCH_BEAT = 8;
const TAIL_INTERVAL_MS = 90;

/**
 * One line from the companion, with the small motion that makes it hers.
 *
 * This is the reaction tier, and it lives in character cells on purpose: a
 * terminal that cannot host an image gets the same reaction. The whole line
 * arrives immediately and only the mark moves. Reduced motion keeps it still.
 *
 * `showGlyph` is off where the illustrated fox stands beside the line, and it
 * stays off while she walks about on this screen: one fox, never her picture and
 * her emoji together.
 */
export function KannaLine({
  line,
  tone = "resting",
  showGlyph: mayShowGlyph = true,
  maxWidth,
}: {
  readonly line: string;
  readonly tone?: KannaLineTone;
  readonly showGlyph?: boolean;
  /** Columns available to the whole line, glyph and motion mark included. */
  readonly maxWidth?: number;
}) {
  const { cols } = useShellDimensions();
  const roams = useSyncExternalStore(subscribeKannaRoams, kannaRoams);
  const showGlyph = mayShowGlyph && !roams;
  const twitch = useFrameTick(tone === "resting", TWITCH_INTERVAL_MS, TWITCH_BEAT + 1);
  const flick = useFrameTick(tone === "working", TAIL_INTERVAL_MS, TAIL.length - 1);

  const prefixColumns = (showGlyph ? measureColumns(companionFallbackGlyph()) : 0) + 1;
  // Never let a reaction wrap into the footer grammar: at 40 columns a full
  // sentence otherwise becomes a second row exactly where the compact footer
  // is already wrapping its chips.
  const width = Math.max(8, (maxWidth ?? cols) - prefixColumns - 1);
  const fitted = truncateLine(line, width);
  const mark =
    tone === "settled"
      ? SETTLED
      : tone === "working"
        ? (TAIL[flick] ?? AT_REST)
        : twitch === TWITCH_BEAT
          ? EAR
          : AT_REST;

  return (
    <Text color={palette.dim}>
      {showGlyph ? companionFallbackGlyph() : ""}
      <Text color={tone === "settled" ? palette.ok : palette.dim}>{mark}</Text>
      {fitted}
    </Text>
  );
}
