import { afterEach, beforeEach, expect, test } from "bun:test";

import { fadedPoster } from "@/app-shell/prepared-poster-cache";
import { stageArtBeside } from "@/app-shell/stage/stage-art";
import { __testing as capabilityTesting } from "@/image/capability";
import { decodePng } from "@/image/decode";
import { encodePng } from "@/image/encode-png";

const KEYS = ["KUNAI_IMAGE_PROTOCOL", "KUNAI_PLAIN", "TERM", "TMUX", "KITTY_WINDOW_ID"] as const;
const saved = new Map(KEYS.map((key) => [key, process.env[key]]));

const { isStdoutTty } = capabilityTesting.runtime;

beforeEach(() => {
  capabilityTesting.runtime.isStdoutTty = () => true;
  for (const key of KEYS) delete process.env[key];
  process.env.TERM = "xterm-256color";
  process.env.KUNAI_IMAGE_PROTOCOL = "sixel";
});
afterEach(() => {
  capabilityTesting.runtime.isStdoutTty = isStdoutTty;
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("the picture takes the right of the page and leaves the words the rest", () => {
  const { columns, rows, textWidth } = stageArtBeside("a.jpg", 130, 30);
  expect(textWidth + columns).toBeLessThan(130);
  expect(textWidth).toBeGreaterThan(50);
  // A cell is twice as tall as it is wide.
  expect(columns / (rows * 2)).toBeCloseTo(16 / 9, 1);
});

test("the words keep the whole page when a picture has no room or is not there", () => {
  expect(stageArtBeside("a.jpg", 60, 30)).toMatchObject({ rows: 0, textWidth: 60 });
  expect(stageArtBeside("a.jpg", 130, 6)).toMatchObject({ rows: 0, textWidth: 130 });
  expect(stageArtBeside(undefined, 130, 30)).toMatchObject({ rows: 0, textWidth: 130 });
  process.env.KUNAI_IMAGE_PROTOCOL = "none";
  expect(stageArtBeside("a.jpg", 130, 30)).toMatchObject({ rows: 0, textWidth: 130 });
});

test("artwork ends in the page colour, with nothing drawn over the page", async () => {
  const [width, height] = [64, 36];
  const bytes = encodePng({ width, height, rgba: new Uint8Array(width * height * 4).fill(255) });
  const ground = [8, 8, 8];
  const faded = await fadedPoster(
    { bytes, identity: "white" },
    { bounds: { maxWidthPx: 32, maxHeightPx: 18 }, renderer: "iterm-inline" },
    "#080808",
  );
  const picture = faded && decodePng(faded.png);
  expect(faded?.ground?.slice()).toEqual(ground);
  expect([picture?.width, picture?.height]).toEqual([32, 18]);
  const at = (x: number, y: number) => picture?.rgba.slice((y * 32 + x) * 4, (y * 32 + x) * 4 + 4);
  // Clear beside the words and above the shelf, whole at the corner by the margin.
  expect(at(0, 9)?.[3]).toBe(0);
  expect(at(20, 17)?.[3]).toBe(0);
  expect(at(31, 0)?.[0]).toBeGreaterThan(150);
  expect(at(31, 0)?.[3]).toBe(255);
});
