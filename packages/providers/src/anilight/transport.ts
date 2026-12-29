import { isRelayedResponse } from "@kunai/types";
import type { ProviderRuntimeContext } from "@kunai/types";

import { scrubbedChildEnv } from "../shared/child-env";
import {
  curlArgvHead,
  curlTransportArgs,
  isCloudflareBlockBody,
  parseCurlStatusOutput,
  resolveCurlCandidate,
} from "../shared/curl-impersonate";

const ANILIGHT_CURL_STATUS_MARKER = "\n__ANILIGHT_HTTP_STATUS__:";

export const ANILIGHT_FETCH_METADATA_HEADERS = {
  "Sec-Fetch-Site": "same-site",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Dest": "empty",
} as const;

let preferCurlForAnilight = false;

export function resetAnilightTransportForTest(): void {
  preferCurlForAnilight = false;
}

function canUseLocalCurl(context: ProviderRuntimeContext, url: string): boolean {
  if (!context.fetch?.resolvesLocally) return false;
  return context.fetch.resolvesLocally(url);
}

function headerEntries(headers: RequestInit["headers"]): [string, string][] {
  const merged = new Headers(headers);
  for (const [name, value] of Object.entries(ANILIGHT_FETCH_METADATA_HEADERS)) {
    if (!merged.has(name)) merged.set(name, value);
  }
  return [...merged.entries()];
}

function withFetchMetadata(init: RequestInit | undefined): RequestInit {
  const headers = new Headers(init?.headers);
  for (const [name, value] of Object.entries(ANILIGHT_FETCH_METADATA_HEADERS)) {
    if (!headers.has(name)) headers.set(name, value);
  }
  return { ...init, headers };
}

async function fetchAnilightViaCurl(
  url: string,
  init: RequestInit | undefined,
  signal: AbortSignal | undefined,
): Promise<Response | null> {
  const curl = resolveCurlCandidate();
  if (!curl || !curl.impersonates) return null;
  if (signal?.aborted) {
    throw signal.reason instanceof Error
      ? signal.reason
      : new DOMException("Aborted", "AbortError");
  }
  const method = (init?.method ?? "GET").toUpperCase();
  const body = typeof init?.body === "string" ? init.body : undefined;
  const args = [
    ...curlArgvHead(curl),
    ...(await curlTransportArgs(curl, url, signal)),
    "-sS",
    "--max-time",
    "12",
    ...(method !== "GET" ? ["-X", method] : []),
    ...(body !== undefined ? ["--data-raw", body] : []),
    ...headerEntries(init?.headers).flatMap(([name, value]) => ["-H", `${name}: ${value}`]),
    "-w",
    `${ANILIGHT_CURL_STATUS_MARKER}%{http_code}`,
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
    if (exitCode !== 0) return null;
    const parsed = parseCurlStatusOutput(stdout, ANILIGHT_CURL_STATUS_MARKER);
    if (!parsed.ok) return null;
    return new Response(parsed.body, { status: parsed.status });
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

export async function anilightApiFetch(
  context: ProviderRuntimeContext,
  input: string | URL | Request,
  init: RequestInit | undefined,
  doFetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>,
): Promise<Response> {
  const url = input instanceof URL ? input.href : input instanceof Request ? input.url : input;
  const signal = init?.signal ?? context.signal;
  const allowCurl = canUseLocalCurl(context, url);
  const requestInit = withFetchMetadata(init);

  if (allowCurl && preferCurlForAnilight) {
    const curlResponse = await fetchAnilightViaCurl(url, requestInit, signal);
    if (curlResponse) return curlResponse;
  }

  const response = await doFetch(input, requestInit);
  if (response.status === 403 && !isRelayedResponse(response) && allowCurl) {
    const cloneText = await response
      .clone()
      .text()
      .catch(() => "");
    // Only fall back to browser-like TLS when plain fetch got refused. Never
    // loop or bypass an interactive challenge that requires a human.
    const curlResponse = await fetchAnilightViaCurl(url, requestInit, signal);
    if (curlResponse) {
      if (curlResponse.ok) {
        preferCurlForAnilight = true;
      }
      if (curlResponse.status !== 403 || !isCloudflareBlockBody(cloneText)) {
        await response.body?.cancel().catch(() => undefined);
        return curlResponse;
      }
      await curlResponse.body?.cancel().catch(() => undefined);
    }
  }
  return response;
}
