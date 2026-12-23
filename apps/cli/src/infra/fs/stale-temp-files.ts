// Files an earlier Kunai left in the temp folder
//
// Both kinds are removed as soon as they are done with. A closed terminal, a
// crash or a power cut skips that, and most systems only clear the folder at a
// restart.

import { lstat, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { getKunaiPaths } from "@kunai/storage";

const MINUTE_MS = 60_000;
/** A terminal reads a picture at once. */
const PICTURE_AGE_MS = 10 * MINUTE_MS;
/** Another Kunai may sit paused for days with one of these still to read. */
const PLAYBACK_AGE_MS = 14 * 24 * 60 * MINUTE_MS;

const PICTURE = /^kunai-tty-graphics-protocol-.+\.bin$/;
/** From `createPrivateTempDir`: a label, then the six characters `mkdtemp` adds. */
const PLAYBACK = /^kunai-[a-z-]+-[A-Za-z0-9]{6}$/;

async function removeOld(
  folder: string,
  wanted: { readonly name: RegExp; readonly directory: boolean; readonly before: number },
): Promise<number> {
  const names = await readdir(folder).catch(() => []);
  let removed = 0;
  for (const name of names) {
    if (!wanted.name.test(name)) continue;
    const path = join(folder, name);
    try {
      // `lstat`: a link someone else put here is never followed.
      const found = await lstat(path);
      const kind = wanted.directory ? found.isDirectory() : found.isFile();
      if (!kind || found.mtimeMs >= wanted.before) continue;
      await rm(path, { recursive: wanted.directory });
      removed += 1;
    } catch {
      // Gone already, or another user's.
    }
  }
  return removed;
}

export async function removeStaleTempFiles(
  options: {
    readonly now?: number;
    readonly pictures?: string;
    readonly playback?: string;
  } = {},
): Promise<number> {
  const now = options.now ?? Date.now();
  const removed = await Promise.all([
    removeOld(options.pictures ?? tmpdir(), {
      name: PICTURE,
      directory: false,
      before: now - PICTURE_AGE_MS,
    }),
    removeOld(options.playback ?? getKunaiPaths().tempDir, {
      name: PLAYBACK,
      directory: true,
      before: now - PLAYBACK_AGE_MS,
    }),
  ]);
  return removed[0] + removed[1];
}
