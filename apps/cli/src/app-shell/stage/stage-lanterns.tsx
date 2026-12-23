// Sources as paper lanterns on a line
//
// A lantern is lit when its source works, dim when it often fails, and an empty
// frame when it is down or has never been tried. Lit ones carry the seconds the
// source needs, so the quickest is the one you can read off the row.

import { Box, Text } from "ink";
import type { ReactNode } from "react";

import { MouseTarget } from "../mouse/MouseRegions";
import { plainModeEnabled } from "../plain-mode";
import { useFrameTick } from "../primitives/SakuraPetal";
import { measureColumns, truncateLine } from "../shell-text";
import { onAccent, palette } from "../shell-theme";
import type { StagePageSpace } from "./stage-page";

export type LanternLight = "lit" | "low" | "out" | "unlit" | "checking";

export type Lantern = {
  readonly id: string;
  readonly name: string;
  readonly light: LanternLight;
  /** What is under the name, longest wording first. */
  readonly said: readonly string[];
  readonly resolveMs?: number;
  readonly inUse: boolean;
};

const TILE_MIN = 14;
const TILE_MAX = 26;
/** A lantern's drawing goes between the line it hangs from and its name and state. */
const AROUND = 3;

type Shape = {
  readonly width: number;
  readonly rows: number;
  /** Paper above and below the row with the seconds. */
  readonly over: readonly string[];
  readonly under: readonly string[];
  readonly frame: readonly string[];
  readonly capped: boolean;
};

const SMALL: Shape = {
  width: 7,
  rows: 3,
  over: [" ▄▄▄▄▄ "],
  under: [" ▀▀▀▀▀ "],
  frame: ["╭─────╮", "│     │", "╰─────╯"],
  capped: false,
};

const LARGE: Shape = {
  width: 11,
  rows: 8,
  over: [" ▄███████▄ ", "███████████"],
  under: ["███████████", " ▀███████▀ "],
  frame: [" ╭───────╮ ", "╭╯       ╰╮", "│         │", "╰╮       ╭╯", " ╰───────╯ "],
  capped: true,
};

export type LanternRack = {
  readonly columns: number;
  readonly tile: number;
  readonly lines: number;
  readonly large: boolean;
};

/** How the lanterns hang, or null when they don't fit and a list reads better. */
export function lanternRack(
  space: Pick<StagePageSpace, "width" | "rows">,
  count: number,
  below: number,
): LanternRack | null {
  if (count === 0 || plainModeEnabled()) return null;
  const most = Math.max(1, Math.floor(space.width / TILE_MIN));
  const lines = Math.ceil(count / most);
  // An even split looks hung on purpose: 8 is two rows of 4, not 7 and 1.
  const columns = Math.ceil(count / lines);
  if (columns < 3 && count > 2) return null;
  const fits = (shape: Shape) => lines * (shape.rows + AROUND + 1) + below <= space.rows;
  if (!fits(SMALL)) return null;
  const tile = Math.min(TILE_MAX, Math.floor(space.width / columns));
  return { columns, lines, tile, large: fits(LARGE) };
}

/** Where an arrow key goes from `index`, staying on the rack. */
export function moveOnRack(
  index: number,
  direction: "up" | "down" | "left" | "right",
  count: number,
  columns: number,
): number {
  if (count === 0) return 0;
  if (direction === "left") return (index - 1 + count) % count;
  if (direction === "right") return (index + 1) % count;
  const next = index + (direction === "up" ? -columns : columns);
  if (next < 0) return index;
  // The last line can be short. Going down onto it lands on its last lantern.
  if (next >= count) {
    const lastLine = Math.floor((count - 1) / columns);
    return Math.floor(index / columns) < lastLine ? count - 1 : index;
  }
  return next;
}

function centered(text: string, width: number): string {
  const cut = truncateLine(text, width);
  const left = Math.floor((width - measureColumns(cut)) / 2);
  return " ".repeat(left) + cut + " ".repeat(Math.max(0, width - left - measureColumns(cut)));
}

function seconds(ms: number | undefined): string {
  if (!ms) return "";
  return ms < 9_950 ? `${(ms / 1_000).toFixed(1)} s` : `${Math.round(ms / 1_000)} s`;
}

/** Lit while it is being tried, brighter and dimmer in turn like a flame that is catching. */
const FLAME = ["accentDim", "accentDeep", "accent", "accentDeep"] as const;

function paperColor(light: LanternLight, tick: number): string {
  if (light === "checking") return palette[FLAME[tick % FLAME.length] ?? "accentDeep"];
  if (light === "lit") return palette.accent;
  if (light === "low") return palette.warnDim;
  return light === "out" ? palette.dangerText : palette.line;
}

function Paper({
  light,
  resolveMs,
  shape,
  tick,
}: Pick<Lantern, "light" | "resolveMs"> & { readonly shape: Shape; readonly tick: number }) {
  const { width, capped } = shape;
  const color = paperColor(light, tick);
  // Asked of the light and not of the colour: without colours there is none.
  const papered = light !== "out" && light !== "unlit";
  const wood = papered ? palette.accentDeep : palette.line;
  const inside = light === "checking" ? "" : seconds(resolveMs) || "✿";
  return (
    <>
      {capped ? <Text color={wood}>{centered("▄▄▄▄▄", width)}</Text> : null}
      {papered ? (
        <>
          <Text color={color}>{shape.over.join("\n")}</Text>
          <Text bold {...onAccent(color)}>
            {centered(inside, width)}
          </Text>
          <Text color={color}>{shape.under.join("\n")}</Text>
        </>
      ) : (
        <Text color={color}>{shape.frame.join("\n")}</Text>
      )}
      {capped ? (
        <>
          <Text color={wood}>{centered("▀▀▀▀▀", width)}</Text>
          <Text color={wood}>{centered("┊", width)}</Text>
        </>
      ) : null}
    </>
  );
}

function stateColor(lantern: Lantern): string {
  if (lantern.inUse) return palette.accent;
  if (lantern.light === "low") return palette.warn;
  if (lantern.light === "out") return palette.dangerText;
  return palette.muted;
}

/** The longest wording that fits, or the shortest one cut. */
function fitting(said: readonly string[], width: number): string {
  return said.find((words) => measureColumns(words) <= width) ?? said.at(-1) ?? "";
}

export function StageLanterns({
  lanterns,
  index,
  rack,
  active,
  onPick,
  children,
}: {
  readonly lanterns: readonly Lantern[];
  readonly index: number;
  readonly rack: LanternRack;
  readonly active: boolean;
  readonly onPick?: (index: number) => void;
  /** Goes under the rack. */
  readonly children?: ReactNode;
}) {
  const { columns, tile, lines } = rack;
  const shape = rack.large ? LARGE : SMALL;
  const tick = useFrameTick(lanterns.some(({ light }) => light === "checking"));
  const half = Math.floor(tile / 2);
  return (
    <Box flexDirection="column" flexShrink={0}>
      {Array.from({ length: lines }, (_, line) => {
        const start = line * columns;
        return (
          <Box key={lanterns[start]?.id ?? line} marginBottom={1}>
            {lanterns.slice(start, start + columns).map((lantern, offset) => {
              const at = start + offset;
              const selected = at === index;
              return (
                <MouseTarget
                  key={lantern.id}
                  id={`source-lantern:${lantern.id}`}
                  lift
                  active={active && onPick !== undefined}
                  flexShrink={0}
                  onClick={() => onPick?.(at)}
                >
                  <Box flexDirection="column" width={tile}>
                    <Text color={palette.line}>
                      {`${"─".repeat(half)}┬${"─".repeat(tile - half - 1)}`}
                    </Text>
                    <Box flexDirection="column" marginLeft={half - Math.floor(shape.width / 2)}>
                      <Paper
                        light={lantern.light}
                        resolveMs={lantern.resolveMs}
                        shape={shape}
                        tick={tick}
                      />
                    </Box>
                    <Text
                      bold={selected}
                      color={selected ? palette.text : palette.textDim}
                      backgroundColor={selected ? palette.surfaceActive : undefined}
                    >
                      {centered(lantern.name, tile)}
                    </Text>
                    <Text
                      color={stateColor(lantern)}
                      backgroundColor={selected ? palette.surfaceActive : undefined}
                    >
                      {centered(fitting(lantern.said, tile - 2), tile)}
                    </Text>
                  </Box>
                </MouseTarget>
              );
            })}
          </Box>
        );
      })}
      {children}
    </Box>
  );
}
