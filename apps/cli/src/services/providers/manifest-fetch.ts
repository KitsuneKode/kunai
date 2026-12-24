import { isSafeManifestHttpsUrl } from "@kunai/providers";

import { backupUrlFor } from "./provider-manifest-pin";

export type ManifestFetch = (input: string, init?: RequestInit) => Promise<Response>;

async function releaseUnreadBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

const MAX_MANIFEST_REDIRECTS = 5;
/** Some networks swallow requests to one host. The other gets its turn after this much silence. */
const FIRST_HOST_MS = 5_000;

export type PublishedFile =
  | { readonly ok: true; readonly bytes: Uint8Array<ArrayBuffer> }
  | { readonly ok: false; readonly status: number };

/**
 * Read a published file, from the backup host when the first one fails or goes
 * silent, whether that is before it answers or halfway through the file.
 */
export async function readPublishedFile(
  fetchFn: ManifestFetch,
  url: string,
  signal: AbortSignal,
  maxBytes: number,
  firstHostMs = FIRST_HOST_MS,
): Promise<PublishedFile> {
  const read = async (from: string, until: AbortSignal, onBytes?: () => void) => {
    const response = await followRedirects(fetchFn, from, until);
    if (response.ok) {
      const bytes = await readResponseBytesBounded(response, maxBytes, onBytes);
      return { ok: true, bytes } as const;
    }
    await releaseUnreadBody(response);
    return { ok: false, status: response.status } as const;
  };
  const backup = backupUrlFor(url);
  if (!backup) return read(url, signal);
  const silent = new AbortController();
  const listen = () => setTimeout(() => silent.abort(), firstHostMs);
  let timer = listen();
  let refused: PublishedFile | undefined;
  let failure: unknown;
  try {
    const file = await read(url, AbortSignal.any([signal, silent.signal]), () => {
      clearTimeout(timer);
      timer = listen();
    });
    // Not there is an answer: nothing has been published.
    if (file.ok || file.status === 404) return file;
    refused = file;
  } catch (error) {
    if (signal.aborted) throw error;
    failure = error;
  } finally {
    clearTimeout(timer);
  }
  const copy = await read(backup, signal);
  if (copy.ok || copy.status !== 404) return copy;
  // The backup lags behind the first host, so its "not there" settles nothing.
  if (refused) return refused;
  throw failure;
}

/**
 * Each hop is followed by hand and must pass the same HTTPS-and-public-target
 * guard as the original URL; the signature is still what decides trust.
 */
async function followRedirects(
  fetchFn: ManifestFetch,
  url: string,
  signal: AbortSignal,
): Promise<Response> {
  let current = url;
  for (let hop = 0; ; hop += 1) {
    const init: RequestInit = {
      headers: { Accept: "application/json" },
      redirect: "manual",
      signal,
    };
    const response = await fetchFn(current, init);
    if (response.status < 300 || response.status >= 400) return response;
    const location = response.headers.get("location");
    await releaseUnreadBody(response);
    if (!location) throw new Error(`HTTP ${response.status} without a Location`);
    if (hop >= MAX_MANIFEST_REDIRECTS) throw new Error("too many redirects");
    const next = new URL(location, current).toString();
    if (!isSafeManifestHttpsUrl(next)) throw new Error("redirect to an unsafe target");
    current = next;
  }
}

/** Read a body without ever holding more than `maxBytes` of it. */
async function readResponseBytesBounded(
  response: Response,
  maxBytes: number,
  onBytes?: () => void,
): Promise<Uint8Array<ArrayBuffer>> {
  const tooLarge = () => new Error(`Manifest exceeds maximum size (${maxBytes} bytes)`);
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    await releaseUnreadBody(response);
    throw tooLarge();
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      onBytes?.();
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw tooLarge();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}
