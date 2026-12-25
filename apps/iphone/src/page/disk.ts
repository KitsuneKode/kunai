import { ask, toBase64 } from "./bridge";

/**
 * The files Kunai thinks it has. They live in memory; the few worth keeping are
 * also kept by the script, in Scriptable's own folder on the phone.
 */
export const HOME = "/kunai";

const KEPT: ReadonlyMap<string, string> = new Map([
  [`${HOME}/.config/kunai/config.json`, "settings.json"],
  [`${HOME}/.local/share/kunai/kunai-data.sqlite`, "library.sqlite"],
  [`${HOME}/.cache/kunai/kunai-cache.sqlite`, "cache.sqlite"],
]);
/** Losing it costs a slower next start, so a big one is not worth writing. */
const MAX_CACHE_BYTES = 6_000_000;

export const files = new Map<string, Uint8Array<ArrayBuffer>>();

export async function openDisk(): Promise<void> {
  await Promise.all(
    [...KEPT].map(async ([path, name]) => {
      const { status, bytes } = await ask({ read: name });
      if (status === 200) files.set(path, bytes);
    }),
  );
}

const writing = new Map<string, Promise<unknown>>();

export function put(path: string, bytes: Uint8Array<ArrayBuffer>): void {
  files.set(path, bytes);
  const name = KEPT.get(path);
  if (!name || (name === "cache.sqlite" && bytes.length > MAX_CACHE_BYTES)) return;
  // One at a time per file, so an older copy never lands on a newer one.
  const before = writing.get(name) ?? Promise.resolve();
  const write = () => ask({ write: name, data: toBase64(files.get(path) ?? bytes) });
  writing.set(name, before.then(write, write));
}

/** Done when everything handed over so far is on the phone. */
export const written = () => Promise.all(writing.values());
