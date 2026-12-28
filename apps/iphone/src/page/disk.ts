import { ask, onScriptBack, toBase64 } from "./bridge";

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

let writing: Promise<unknown> = Promise.resolve();
/** What the script was stopped before it could keep. */
const unkept = new Set<string>();

export function put(path: string, bytes: Uint8Array<ArrayBuffer>): void {
  files.set(path, bytes);
  const name = KEPT.get(path);
  if (!name || (name === "cache.sqlite" && bytes.length > MAX_CACHE_BYTES)) return;
  // One after another, so an older copy never lands on a newer one.
  writing = writing.then(async () => {
    unkept.delete(path);
    await ask({ write: name, data: toBase64(files.get(path) ?? bytes) }).catch(() =>
      unkept.add(path),
    );
  });
}

onScriptBack(() => {
  for (const path of unkept) {
    const bytes = files.get(path);
    if (bytes) put(path, bytes);
  }
});

/** Done when everything handed over so far is on the phone. */
export const written = () => writing;
