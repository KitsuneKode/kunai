import { setBoundedMapEntry } from "@kunai/core";
import type { ProviderRuntimeContext } from "@kunai/types";

import { providerFetch } from "../runtime/fetch";
import { scrubbedChildEnv } from "../shared/child-env";
import {
  curlArgvHead,
  curlTransportArgs,
  parseCurlStatusOutput,
  resolveCurlCandidate,
} from "../shared/curl-impersonate";

const MOVY_CURL_STATUS_MARKER = "\n__MOVY_HTTP_STATUS__:";
const DEFAULT_MOVY_REFERER = "https://www.movy.sx/";
const DEFAULT_MOVY_ORIGIN = "https://www.movy.sx";
const SEED_CACHE_MAX = 64;
const SEED_EXPIRY_HEADROOM_MS = 5_000;
const seedCache = new Map<string, { seed: string; expiresAt: number }>();
// Only lanes of the same request share cancellation and transport ownership.
const pendingByContext = new WeakMap<ProviderRuntimeContext, Map<string, Promise<string>>>();
export function getMovyCachedSeed(cacheKey: string, now = Date.now()): string | undefined {
  const cached = seedCache.get(cacheKey);
  return cached && cached.expiresAt - SEED_EXPIRY_HEADROOM_MS > now ? cached.seed : undefined;
}

export function coalesceMovySeedFetch(
  context: ProviderRuntimeContext,
  cacheKey: string,
  fetcher: () => Promise<string>,
): Promise<string> {
  const inFlightSeeds = pendingByContext.get(context) ?? new Map<string, Promise<string>>();
  pendingByContext.set(context, inFlightSeeds);
  const existing = inFlightSeeds.get(cacheKey);
  if (existing) return existing;
  const promise = fetcher().finally(() => {
    if (inFlightSeeds.get(cacheKey) === promise) inFlightSeeds.delete(cacheKey);
  });
  inFlightSeeds.set(cacheKey, promise);
  return promise;
}

export function setMovyCachedSeed(cacheKey: string, seed: string, ttlMs: number): void {
  setBoundedMapEntry(seedCache, cacheKey, { seed, expiresAt: Date.now() + ttlMs }, SEED_CACHE_MAX);
}

export function invalidateMovyCachedSeed(cacheKey: string): void {
  seedCache.delete(cacheKey);
}

export function resetMovyTransportForTest(): void {
  seedCache.clear();
}

function canUseLocalCurl(context: ProviderRuntimeContext, url: string): boolean {
  if (!context.fetch) return true;
  if (!context.fetch.resolvesLocally) return false;
  return context.fetch.resolvesLocally(url);
}

async function fetchMovyViaCurl(
  url: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<Response | null> {
  const curl = resolveCurlCandidate();
  if (!curl || !curl.impersonates) return null;
  if (signal?.aborted) {
    throw signal.reason instanceof Error
      ? signal.reason
      : new DOMException("Aborted", "AbortError");
  }
  const args = [
    ...curlArgvHead(curl),
    ...(await curlTransportArgs(curl, url, signal)),
    "-sS",
    "--max-time",
    "8",
    "-H",
    `Referer: ${headers.Referer ?? DEFAULT_MOVY_REFERER}`,
    "-H",
    `Origin: ${headers.Origin ?? DEFAULT_MOVY_ORIGIN}`,
    ...(headers.Accept ? ["-H", `Accept: ${headers.Accept}`] : []),
    "-w",
    `${MOVY_CURL_STATUS_MARKER}%{http_code}`,
    "--",
    url,
  ];
  const proc = Bun.spawn(args, {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    env: scrubbedChildEnv(),
  });
  const onAbort = () => {
    try {
      proc.kill();
    } catch {
      // Process already exited.
    }
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const [stdout, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    if (signal?.aborted) {
      throw signal.reason instanceof Error
        ? signal.reason
        : new DOMException("Aborted", "AbortError");
    }
    if (exitCode === 28) {
      throw new DOMException("Movy request timed out", "TimeoutError");
    }
    if (exitCode !== 0) return null;
    const parsed = parseCurlStatusOutput(stdout, MOVY_CURL_STATUS_MARKER);
    if (!parsed.ok) return null;
    return new Response(parsed.body, { status: parsed.status });
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

export async function movyApiFetch(
  context: ProviderRuntimeContext,
  url: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<Response> {
  // Avoid the cold-start 403 on local connections. Relays and injected
  // transports own their requests, including refusals.
  if (canUseLocalCurl(context, url)) {
    const response = await fetchMovyViaCurl(url, headers, signal);
    if (response) return response;
  }
  return providerFetch(context, url, { headers, signal });
}
