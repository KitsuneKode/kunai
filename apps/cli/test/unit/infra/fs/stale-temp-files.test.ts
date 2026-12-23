import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { removeStaleTempFiles } from "@/infra/fs/stale-temp-files";

const NOW = 1_000_000_000_000;
const HOUR = 3_600_000;
let root = "";
let pictures = "";
let playback = "";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "stale-"));
  pictures = join(root, "tmp");
  playback = join(root, "tmp", "kunai");
  await mkdir(playback, { recursive: true });
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function age(path: string, hours: number): Promise<void> {
  const at = new Date(NOW - hours * HOUR);
  await utimes(path, at, at);
}

test("removes what an earlier run left and nothing else", async () => {
  const files = {
    "kunai-tty-graphics-protocol-12-abc-1.bin": 1,
    "kunai-tty-graphics-protocol-12-abc-2.bin": 0,
    "kitty-tty-graphics-protocol-9.bin": 100,
    "notes.bin": 100,
  };
  for (const [name, hours] of Object.entries(files)) {
    await writeFile(join(pictures, name), "x");
    await age(join(pictures, name), hours);
  }
  for (const [name, hours] of [
    ["kunai-subtitles-a1B2c3", 24 * 15],
    ["kunai-hls-a1B2c3", 24 * 5],
    ["my-notes", 500],
  ] as const) {
    await mkdir(join(playback, name));
    await writeFile(join(playback, name, "one.srt"), "x");
    await age(join(playback, name), hours);
  }

  expect(await removeStaleTempFiles({ now: NOW, pictures, playback })).toBe(2);
  expect((await readdir(pictures)).sort()).toEqual([
    "kitty-tty-graphics-protocol-9.bin",
    "kunai",
    "kunai-tty-graphics-protocol-12-abc-2.bin",
    "notes.bin",
  ]);
  expect((await readdir(playback)).sort()).toEqual(["kunai-hls-a1B2c3", "my-notes"]);
});

test.skipIf(process.platform === "win32")("leaves a link and what it points at", async () => {
  const kept = join(root, "kept");
  await mkdir(kept);
  await symlink(kept, join(playback, "kunai-subtitles-a1B2c3"));
  const later = Date.now() + 100 * HOUR;
  expect(await removeStaleTempFiles({ now: later, pictures, playback })).toBe(0);
  expect(await readdir(playback)).toEqual(["kunai-subtitles-a1B2c3"]);
});

test("a missing folder is nothing to do", async () => {
  const gone = join(root, "gone");
  expect(await removeStaleTempFiles({ now: NOW, pictures: gone, playback: gone })).toBe(0);
});
