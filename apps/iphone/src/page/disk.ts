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
const queued = new Set<string>();

export function put(path: string, bytes: Uint8Array<ArrayBuffer>): void {
  files.set(path, bytes);
  const name = KEPT.get(path);
  if (!name || queued.has(path)) return;
  // Queue a path once, never a captured database image. A change during the
  // handoff queues one more save behind the one already in flight.
  queued.add(path);
  writing = writing.then(async () => {
    queued.delete(path);
    unkept.delete(path);
    const latest = files.get(path);
    if (!latest || (name === "cache.sqlite" && latest.length > MAX_CACHE_BYTES)) return;
    try {
      await ask({ write: name, data: toBase64(latest) });
    } catch {
      unkept.add(path);
    }
    return undefined;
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
