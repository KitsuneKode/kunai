import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import recording from "../lib/generated-recording.json";

const STAGE = path.resolve(import.meta.dir, "../public/stage");

describe("the recording on the home page", () => {
  test("every file is the one the manifest was made for", () => {
    const files = Object.entries(recording.files);
    expect(files.length).toBe(8);
    for (const [name, hash] of files) {
      const bytes = fs.readFileSync(path.join(STAGE, name));
      const found = createHash("sha256").update(bytes).digest("hex").slice(0, hash.length);
      // Replaced a file by hand? Run `bun run recording <wide> [tall]` instead: it makes every
      // size and the poster from one clip, and writes the date and length the page shows.
      expect(found, name).toBe(hash);
    }
  });

  test("the first paint stays light", () => {
    // The poster is what a visitor waits for, so it is held to a size a slow phone can take.
    expect(fs.statSync(path.join(STAGE, "recording-tall.webp")).size).toBeLessThan(45_000);
    expect(fs.statSync(path.join(STAGE, "recording-tall.avif")).size).toBeLessThan(30_000);
    expect(fs.statSync(path.join(STAGE, "recording.webp")).size).toBeLessThan(80_000);
  });
});
