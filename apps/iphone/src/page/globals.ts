/**
 * What the rest of Kunai expects to find around it. Imported before anything
 * else, because some of it is read while modules load.
 */
import { Buffer } from "node:buffer";

import { gunzipSync } from "fflate";

import { files, HOME } from "./disk";
import { fetchOutside } from "./network";

/** Answers the page's own addresses, once Kunai is ready. */
type Within = (request: Request) => Promise<Response>;
let answerWithin: Within | null = null;
export function answerWith(within: Within): void {
  answerWithin = within;
}

const file = (path: string) => ({
  exists: async () => files.has(path),
  text: async () => new TextDecoder().decode(files.get(path)),
  json: async () => JSON.parse(new TextDecoder().decode(files.get(path))),
});

/** Only ever used to name a stream or a subtitle, so any steady hash does (FNV-1a). */
function hash(value: string): bigint {
  let result = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(value))
    result = BigInt.asUintN(64, (result ^ BigInt(byte)) * 0x100000001b3n);
  return result;
}

function noPrograms(): never {
  throw new Error("the phone runs no other programs");
}

function fetchFromPage(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  // `Request` drops headers a page may not set, so they are read beside it.
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  const request = new Request(input, { ...init, headers: undefined });
  if (new URL(request.url).origin !== location.origin)
    return fetchOutside(request, headers, init?.redirect === "manual");
  if (answerWithin) return answerWithin(new Request(input, init));
  return Promise.resolve(new Response("not ready", { status: 503 }));
}

Object.assign(globalThis, {
  Buffer,
  global: globalThis,
  process: {
    argv: [],
    cwd: () => HOME,
    env: { HOME },
    exit: noPrograms,
    memoryUsage: () => ({ heapUsed: 0, rss: 0 }),
    nextTick: (act: (...given: readonly unknown[]) => void, ...given: readonly unknown[]) =>
      queueMicrotask(() => act(...given)),
    off() {},
    on() {},
    once() {},
    pid: 1,
    // Anything but Windows and macOS: files and paths then behave as on Linux.
    platform: "linux",
    stderr: { isTTY: false, write: (text: string) => console.warn(text) },
    stdout: { isTTY: false, write: (text: string) => console.log(text) },
    uptime: () => performance.now() / 1_000,
    versions: {},
  },
  Bun: {
    env: {},
    file,
    gunzipSync: (bytes: ArrayBuffer | Uint8Array) => gunzipSync(new Uint8Array(bytes)),
    hash,
    sleep: (time: number) => new Promise((done) => setTimeout(done, time)),
    spawn: noPrograms,
    spawnSync: noPrograms,
    which: () => null,
  },
  fetch: fetchFromPage,
});

// The last report before the page closes goes the same way as every other one.
navigator.sendBeacon = (address, body) => {
  void fetchFromPage(address, { method: "POST", body: body ?? null });
  return true;
};
