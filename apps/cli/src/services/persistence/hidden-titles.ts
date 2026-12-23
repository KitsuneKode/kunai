import { readFileSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { writeAtomicJson } from "@/infra/fs/atomic-write";
import { errorCode } from "@/infra/fs/errno";
import {
  CONFIG_LOCK_ACQUIRE_TIMEOUT_MS,
  withConfigLockTransition,
} from "@/infra/storage/config-lock";
import { kunaiConfigDir } from "@/infra/storage/kunai-paths";
import { dbgErr } from "@/logger";
import { isJsonObject, isJsonString } from "@kunai/types";

/** Enough for years of "not interested"; the oldest go first. */
const MAX_HIDDEN = 500;

type HiddenTitle = { readonly title: string; readonly keys: readonly string[] };

function parseHidden(raw: string): readonly HiddenTitle[] {
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error("Invalid hidden titles data");
  return parsed.filter(
    (entry): entry is HiddenTitle =>
      isJsonObject(entry) &&
      isJsonString(entry.title) &&
      Array.isArray(entry.keys) &&
      entry.keys.every(isJsonString),
  );
}

/** Titles someone asked not to be shown in picks again. Search still finds them. */
export function createHiddenTitlesStore(
  resolveFile: () => string = () => join(kunaiConfigDir(), "hidden-titles.json"),
) {
  let loaded: { file: string; entries: readonly HiddenTitle[] } | undefined;
  let version = 0;
  let queue: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();

  const current = () => {
    const file = resolveFile();
    if (loaded?.file === file) return loaded;
    let entries: readonly HiddenTitle[] = [];
    try {
      entries = parseHidden(readFileSync(file, "utf8"));
    } catch {
      // Nothing hidden yet, or an unreadable file: picks still work.
    }
    loaded = { file, entries };
    return loaded;
  };

  return {
    version: () => version,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    has(keys: readonly string[]): boolean {
      const wanted = new Set(keys);
      return current().entries.some((entry) => entry.keys.some((key) => wanted.has(key)));
    },
    set(title: string, keys: readonly string[], hidden: boolean): void {
      const wanted = new Set(keys);
      const apply = (entries: readonly HiddenTitle[]) => {
        const rest = entries.filter((entry) => !entry.keys.some((key) => wanted.has(key)));
        return hidden ? [{ title, keys }, ...rest].slice(0, MAX_HIDDEN) : rest;
      };
      const { file, entries } = current();
      loaded = { file, entries: apply(entries) };
      version += 1;
      for (const listener of listeners) listener();
      const persist = async (): Promise<void> => {
        await mkdir(dirname(file), { recursive: true });
        await withConfigLockTransition(
          `${file}.lock`,
          Date.now() + CONFIG_LOCK_ACQUIRE_TIMEOUT_MS,
          {},
          async () => {
            // Another Kunai may have written since this one read the file.
            const raw = await readFile(file, "utf8").catch((error) => {
              if (errorCode(error) === "ENOENT") return "[]";
              throw error;
            });
            await writeAtomicJson(file, apply(parseHidden(raw)));
          },
        );
      };
      queue = queue.then(persist).catch((error) => {
        dbgErr("HiddenTitles", "persist failed", error);
      });
    },
    flush: (): Promise<void> => queue,
  };
}

export const hiddenTitles = createHiddenTitlesStore();
