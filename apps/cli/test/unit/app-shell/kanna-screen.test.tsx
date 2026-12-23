import { afterEach, describe, expect, test } from "bun:test";

import { readScreen, screenLedges } from "@/app-shell/kanna/screen";
import { StageTitle } from "@/app-shell/stage/stage-title";
import { __testing as probeTesting } from "@/image/probe";
import { Box, Text, type DOMElement } from "ink";
import type { ReactElement } from "react";

import { render } from "../../harness/render-capture";

const COLUMNS = 80;
const ROWS = 24;
const CELL = { width: 10, height: 20 };
const SIZE = 60;

/** Draw a screen, then read it back the way she does. */
function read(content: ReactElement) {
  let anchor: DOMElement | null = null;
  const drawn = render(
    <Box flexDirection="column" width={COLUMNS} height={ROWS} backgroundColor="#101011">
      <Box
        ref={(node) => {
          anchor = node ?? anchor;
        }}
        position="absolute"
        width={0}
        height={0}
      />
      {content}
    </Box>,
    { columns: COLUMNS },
  );
  // SAFETY: Ink called the ref above, which control flow cannot see.
  let root = anchor as DOMElement | null;
  while (root?.parentNode) root = root.parentNode;
  if (!root) throw new Error("nothing was drawn");
  const screen = readScreen(root, COLUMNS, ROWS);
  drawn.unmount();
  const at = (column: number, row: number) => screen.taken[row * COLUMNS + column] === 1;
  const spots = () => screenLedges(screen, CELL, SIZE).map(({ y }) => y / CELL.height);
  return { screen, at, spots, ledges: () => screenLedges(screen, CELL, SIZE) };
}

afterEach(() => probeTesting.reset());

describe("reading a screen", () => {
  test("words are taken, the air beside them is not", () => {
    const { at } = read(<Text>{"Frieren      9 episodes"}</Text>);
    expect(at(0, 0)).toBe(true);
    expect(at(6, 0)).toBe(true);
    expect(at(9, 0)).toBe(false);
    expect(at(13, 0)).toBe(true);
    expect(at(40, 0)).toBe(false);
  });

  test("she never stands in front of the row being chosen", () => {
    const row = (mark: string) => read(<Text>{`${mark} Andor                    2022`}</Text>);
    expect(row(" ").at(15, 0)).toBe(false);
    expect(row("▌").at(15, 0)).toBe(true);
  });

  test("wide letters take two cells", () => {
    const { at } = read(<Text>葬送</Text>);
    expect(at(3, 0)).toBe(true);
    expect(at(4, 0)).toBe(false);
  });

  test("panels are full, borders are lines, and the ground is empty", () => {
    const { at } = read(
      <Box flexDirection="column">
        <Box width={20} height={4} backgroundColor="#202028" />
        <Box width={20} height={4} borderStyle="round" />
        <Box width={20} height={4} backgroundColor="#101011" />
      </Box>,
    );
    expect(at(10, 2)).toBe(true);
    expect(at(10, 4)).toBe(true);
    expect(at(10, 5)).toBe(false);
    expect(at(10, 9)).toBe(false);
  });

  test("words cut off by their box do not count", () => {
    const { at } = read(
      <Box height={2} overflow="hidden" flexDirection="column">
        <Box flexShrink={0} flexDirection="column">
          {["one", "two", "three", "four"].map((word) => (
            <Text key={word}>{word}</Text>
          ))}
        </Box>
      </Box>,
    );
    expect(at(0, 1)).toBe(true);
    expect(at(0, 2)).toBe(false);
  });

  test("finds the selected row by its bar and the selected poster by its line", () => {
    const row = read(
      <Box flexDirection="column">
        <Text> Andor</Text>
        <Text>▌ Frieren</Text>
      </Box>,
    );
    expect(row.screen.selected).toEqual({ column: 9, row: 1 });
    const poster = read(<Text>━━━━━━━━</Text>);
    expect(poster.screen.selected).toEqual({ column: 4, row: 0 });
  });
});

describe("where she may stand", () => {
  const Page = ({ children }: { readonly children?: ReactElement }) => (
    <Box flexDirection="column" height={ROWS}>
      <Text>Kunai</Text>
      <Box flexGrow={1} flexDirection="column" paddingTop={6}>
        {children ?? null}
      </Box>
      <Text>Enter play</Text>
    </Box>
  );

  test("the bottom of the screen, beside what the footer says", () => {
    const { ledges } = read(<Page />);
    const floor = ledges().at(-1);
    expect(floor?.y).toBe(ROWS * CELL.height);
    expect(floor?.left).toBeGreaterThan(10 * CELL.width);
    expect(floor?.right).toBeGreaterThan((COLUMNS - 3) * CELL.width);
  });

  test("on top of a footer that leaves no room beside it", () => {
    const { ledges } = read(
      <Box flexDirection="column" height={ROWS}>
        <Text>Kunai</Text>
        <Box flexGrow={1} />
        <Text>{"Enter play   Space details     ".repeat(3).slice(0, COLUMNS)}</Text>
      </Box>,
    );
    expect(ledges().at(-1)?.y).toBe((ROWS - 1) * CELL.height);
  });

  test("on top of a line of words, but only as far as the words go", () => {
    const { ledges } = read(
      <Page>
        <Text>Nothing to continue yet, search for something</Text>
      </Page>,
    );
    const shelf = ledges().find((ledge) => ledge.y === 7 * CELL.height);
    expect(shelf?.left).toBeGreaterThan(0);
    expect(shelf?.right).toBeLessThan(45 * CELL.width);
  });

  test("not in front of a title drawn larger than Ink knows", () => {
    const title = <StageTitle title="Frieren" width={40} size={3} />;
    expect(read(title).at(2, 2)).toBe(false);
    probeTesting.setProbed({ sixel: false, kittyGraphics: true, textSizing: true });
    const { at } = read(title);
    expect(at(20, 2)).toBe(true);
    expect(at(21, 2)).toBe(false);
    expect(at(2, 3)).toBe(false);
  });

  test("never where she would cover a word", () => {
    const { screen, ledges } = read(
      <Page>
        <Box flexDirection="column">
          <Text>A title that is long enough to stand on</Text>
          <Text> </Text>
          <Text>Another line, with too little air above it</Text>
        </Box>
      </Page>,
    );
    for (const ledge of ledges()) {
      const row = ledge.y / CELL.height - 1;
      for (let x = ledge.left; x <= ledge.right; x += CELL.width) {
        for (let up = 0; up < 2; up++) {
          const cell = (row - up) * COLUMNS + Math.floor(x / CELL.width);
          expect(screen.taken[cell]).toBe(0);
        }
      }
    }
    expect(ledges().map((ledge) => ledge.y)).not.toContain(9 * CELL.height);
  });

  test("nowhere at all on a screen that is full", () => {
    const { ledges } = read(<Box width={COLUMNS} height={ROWS} backgroundColor="#202028" />);
    expect(ledges()).toEqual([]);
  });
});
