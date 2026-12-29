import { ask, onScriptBack, toBase64 } from "./bridge";

/**
 * The files Kunai thinks it has. They live in memory; the few worth keeping are
 * also kept by the script, in Scriptable's own folder on the phone.
 */
export const HOME = "/kunai";

type PersistentFile = {
  path: string;
  name: string;
  writing?: Promise<void>;
  dirty?: boolean;
};
const library: PersistentFile = {
  path: HOME + "/.local/share/kunai/kunai-data.sqlite",
  name: "library.sqlite",
};
const hidden: PersistentFile = {
  path: HOME + "/.config/kunai/hidden-titles.json",
  name: "hidden-titles.json",
};
const kept: PersistentFile[] = [
  library,
  { path: HOME + "/.config/kunai/config.json", name: "settings.json" },
  { path: HOME + "/.config/kunai/saved-filters.json", name: "saved-filters.json" },
  hidden,
  { path: HOME + "/.cache/kunai/kunai-cache.sqlite", name: "cache.sqlite" },
];
/** Losing it costs a slower next start, so a big one is not worth writing. */
const MAX_CACHE_BYTES = 6_000_000;

export const files = new Map<string, Uint8Array<ArrayBuffer>>();

export async function openDisk(): Promise<void> {
  await Promise.all(
    kept.map(async ({ path, name }) => {
      const { status, bytes } = await ask({ read: name });
      if (status === 404) return;
      if (status !== 200 || !bytes.length)
        throw new Error("A saved file could not be read. Reopen Kunai to try again.");
      files.set(path, bytes);
    }),
  );
}

// A large disposable cache must never hold up an explicit library save.
// Serialize per file and coalesce changes made while an earlier copy is in flight.
export function put(path: string, bytes: Uint8Array<ArrayBuffer>): void {
  files.set(path, bytes);
  const file = kept.find((entry) => entry.path === path);
  if (!file || (file.name === "cache.sqlite" && bytes.length > MAX_CACHE_BYTES)) return;
  file.dirty = true;
  send(file);
}

function send(file: PersistentFile) {
  if (file.writing || !file.dirty) return;
  file.writing = drain(file);
}

async function drain(file: PersistentFile) {
  try {
    while (file.dirty) {
      const latest = files.get(file.path);
      if (!latest) break;
      const answer = await ask({ write: file.name, data: toBase64(latest) });
      if (answer.status !== 200) break;
      if (files.get(file.path) === latest) file.dirty = false;
    }
  } catch {
    // Keep the newest bytes in memory until the host answers again.
  } finally {
    delete file.writing;
  }
}

export function retryWrites(): void {
  for (const file of kept) send(file);
}
onScriptBack(retryWrites);

export async function written(): Promise<void> {
  await Promise.all(kept.map((file) => file.writing));
}

export async function librarySaved(): Promise<boolean> {
  await library.writing;
  return !library.dirty;
}

export async function hiddenSaved(): Promise<boolean> {
  await hidden.writing;
  return files.has(hidden.path) && !hidden.dirty;
}
