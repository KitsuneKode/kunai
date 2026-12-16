import { isRelayedResponse } from "@kunai/types";
import type { ProviderRuntimeContext } from "@kunai/types";

import { providerFetch } from "../runtime/fetch";
import { scrubbedChildEnv } from "../shared/child-env";
import { curlArgvHead, curlTransportArgs, resolveCurlCandidate } from "../shared/curl-impersonate";

const MOVY_CURL_STATUS_MARKER = "\n__MOVY_HTTP_STATUS__:";
const DEFAULT_MOVY_REFERER = "https://www.movy.sx/";
const DEFAULT_MOVY_ORIGIN = "https://www.movy.sx";
const SEED_CACHE_MAX = 64;
const SEED_EXPIRY_HEADROOM_MS = 5_000;
const seedCache = new Map<string, { seed: string; expiresAt: number }>();
let preferCurlForMovy = false;

export function getMovyCachedSeed(cacheKey: string, now = Date.now()): string | undefined {
  const cached = seedCache.get(cacheKey);
  return cached && cached.expiresAt - SEED_EXPIRY_HEADROOM_MS > now ? cached.seed : undefined;
}

export function setMovyCachedSeed(cacheKey: string, seed: string, ttlMs: number): void {
  seedCache.delete(cacheKey);
  seedCache.set(cacheKey, { seed, expiresAt: Date.now() + ttlMs });
  while (seedCache.size > SEED_CACHE_MAX) {
    const oldest = seedCache.keys().next();
    if (oldest.done) break;
    seedCache.delete(oldest.value);
  }
}

export function invalidateMovyCachedSeed(cacheKey: string): void {
  seedCache.delete(cacheKey);
}

export function resetMovyTransportForTest(): void {
  preferCurlForMovy = false;
  seedCache.clear();
}

function canUseLocalCurl(context: ProviderRuntimeContext, url: string): boolean {
  if (!context.fetch) return true;
  if (typeof context.fetch.resolvesLocally !== "function") return false;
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
    "12",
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
    stderr: "pipe",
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
    const markerIndex = stdout.lastIndexOf(MOVY_CURL_STATUS_MARKER);
    if (exitCode !== 0 || markerIndex === -1) return null;
    const status = Number.parseInt(
      stdout.slice(markerIndex + MOVY_CURL_STATUS_MARKER.length).trim(),
      10,
    );
    if (!Number.isFinite(status) || status <= 0) return null;
    const body = stdout.slice(0, markerIndex);
    return new Response(body, { status });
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
  const allowCurl = canUseLocalCurl(context, url);
  if (allowCurl && preferCurlForMovy) {
    const curlResponse = await fetchMovyViaCurl(url, headers, signal);
    if (curlResponse) return curlResponse;
  }
  const response = await providerFetch(context, url, { headers, signal });
  if (response.status === 403 && !isRelayedResponse(response) && allowCurl) {
    const curlResponse = await fetchMovyViaCurl(url, headers, signal);
    if (curlResponse) {
      if (curlResponse.status !== 403) preferCurlForMovy = true;
      await response.body?.cancel().catch(() => undefined);
      return curlResponse;
    }
  }
  return response;
}
