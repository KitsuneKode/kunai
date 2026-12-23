import { describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { measureColumns } from "@/domain/text-display";

const CAPTURE_DIR = path.join(import.meta.dir, "../../__captures__");

/**
 * Surfaces this PR owns and regenerated from real components. The per-line width
 * gate applies only here: unrelated historical captures were produced by earlier
 * harnesses and their overflow is not this change's contract to enforce.
 */
const PR4_CAPTURE_FAMILIES = [
  "calendar-daystrip",
  "calendar-rows",
  "list-downloads",
  "list-empty",
  "list-history",
  // A row that overflows does not truncate in Ink: it wraps, which breaks the
  // columns and puts blank lines between rows.
  "page-count-install",
  "page-machine-check",
  "page-player-missing",
] as const;

/**
 * Captures carry their own width in the header the harness writes:
 * `# <surface> · <width> (<cols>×<rows>)`. Reading it back is what makes the
 * gate honest — a capture is checked against the width it CLAIMS, so a harness
 * that renders at a fixed 96 columns and files the frame as "narrow" fails.
 */
function captureWidthFromHeader(content: string): number {
  const header = content.split("\n", 1)[0] ?? "";
  const match = header.match(/\((\d+)×\d+\)/);
  expect(match, `capture header must declare its width: ${header}`).not.toBeNull();
  return Number(match?.[1]);
}

/** Committed layout goldens — must stay non-empty; refresh via harness capture scripts. */
describe("committed layout goldens", () => {
  test("every __captures__ file is non-empty text", async () => {
    const files = (await readdir(CAPTURE_DIR)).filter((name) => name.endsWith(".txt"));
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = await readFile(path.join(CAPTURE_DIR, file), "utf8");
      expect(content.trim().length, `${file} should not be empty`).toBeGreaterThan(0);
    }
  });

  test("capture triplets include narrow, medium, and wide widths", async () => {
    const files = (await readdir(CAPTURE_DIR)).filter((name) => name.endsWith(".txt"));
    const bases = new Map<string, Set<string>>();

    for (const file of files) {
      const match = file.match(/^(.+)\.(narrow|medium|wide)\.txt$/);
      if (!match) continue;
      const [, base, width] = match;
      const widths = bases.get(base!) ?? new Set();
      widths.add(width!);
      bases.set(base!, widths);
    }

    for (const [base, widths] of bases) {
      expect(widths.has("narrow"), `${base} missing narrow`).toBe(true);
      expect(widths.has("medium"), `${base} missing medium`).toBe(true);
      expect(widths.has("wide"), `${base} missing wide`).toBe(true);
    }
  });
});

describe("PR 4 capture width budget", () => {
  test("every owned capture line fits the width its header names", async () => {
    const files = (await readdir(CAPTURE_DIR)).filter((name) =>
      PR4_CAPTURE_FAMILIES.some((family) => name.startsWith(`${family}.`)),
    );
    expect(files.length).toBe(PR4_CAPTURE_FAMILIES.length * 3);

    for (const file of files) {
      const content = await readFile(path.join(CAPTURE_DIR, file), "utf8");
      const width = captureWidthFromHeader(content);
      const [, ...body] = content.split("\n");
      for (const line of body) {
        // Frames are already ANSI-stripped by the harness, and terminal columns
        // (not JS string length) are what a wide glyph actually costs.
        expect(
          measureColumns(line),
          `${file}: "${line}" exceeds ${width} columns`,
        ).toBeLessThanOrEqual(width);
      }
    }
  });

  test("each owned family has all three widths and non-empty content", async () => {
    const files = await readdir(CAPTURE_DIR);
    for (const family of PR4_CAPTURE_FAMILIES) {
      for (const width of ["narrow", "medium", "wide"] as const) {
        const name = `${family}.${width}.txt`;
        expect(files, `${name} missing`).toContain(name);
        const content = await readFile(path.join(CAPTURE_DIR, name), "utf8");
        expect(content.split("\n").slice(1).join("").trim().length).toBeGreaterThan(0);
      }
    }
  });

  test("only the wide list has room for the actions beside it", async () => {
    const read = (width: string) =>
      readFile(path.join(CAPTURE_DIR, `list-history.${width}.txt`), "utf8");
    expect(await read("narrow")).not.toContain("Remove from history");
    expect(await read("wide")).toContain("Remove from history");
  });

  test("a film is never given an episode", async () => {
    for (const width of ["narrow", "medium", "wide"] as const) {
      const content = await readFile(path.join(CAPTURE_DIR, `list-downloads.${width}.txt`), "utf8");
      const film = content.split("\n").find((line) => line.includes("Dune: Part Two"));
      expect(film).toBeDefined();
      expect(film).not.toMatch(/S\d/);
    }
  });

  test("width-filling surfaces actually widen with the terminal budget", async () => {
    // A harness that renders at a FIXED width (the old calendar `width={96}`)
    // produces near-identical frames under all three names, and merely wraps
    // rather than overflowing — so the per-line gate alone cannot catch it.
    // Real width reactivity shows up as a strictly growing widest line.
    const widest = async (name: string) => {
      const content = await readFile(path.join(CAPTURE_DIR, name), "utf8");
      return Math.max(
        0,
        ...content
          .split("\n")
          .slice(1)
          .map((line) => measureColumns(line.replace(/\s+$/, ""))),
      );
    };

    for (const family of ["calendar-rows", "list-downloads", "list-history"] as const) {
      const narrow = await widest(`${family}.narrow.txt`);
      const medium = await widest(`${family}.medium.txt`);
      const wide = await widest(`${family}.wide.txt`);
      expect(medium, `${family}: medium must be wider than narrow`).toBeGreaterThan(narrow);
      expect(wide, `${family}: wide must be wider than medium`).toBeGreaterThan(medium);
    }
  });
});
