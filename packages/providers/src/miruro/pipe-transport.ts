import { combineAbortSignals, setBoundedMapEntry } from "@kunai/core";
import type { ProviderRuntimeContext } from "@kunai/types";

import { scrubbedChildEnv } from "../shared/child-env";
import {
  curlArgvHead,
  curlTransportArgs,
  isCloudflareBlockBody,
  isCloudflareChallengeText,
  parseCurlStatusOutput,
  resolveCurlCandidate,
} from "../shared/curl-impersonate";
import { sleepAbortable } from "../shared/timeout-signal";
import { CHROME_124_USER_AGENT } from "../shared/user-agent";

/** Canonical site origin (browser uses www; bare host redirects). */
export const MIRURO_REFERER = "https://www.miruro.bz/";

const USER_AGENT = CHROME_124_USER_AGENT;

let miruroPipeRetrySleepImpl: (ms: number, signal?: AbortSignal) => Promise<void> = sleepAbortable;

const miruroPipeRetrySleep = (ms: number, signal?: AbortSignal) =>
  miruroPipeRetrySleepImpl(ms, signal);

export function setMiruroPipeRetrySleepForTest(
  sleep: ((ms: number, signal?: AbortSignal) => Promise<void>) | null,
): void {
  miruroPipeRetrySleepImpl = sleep ?? sleepAbortable;
}

// Keyed by binary path so PATH changes do not reuse another curl binary's probe.
const CURL_HTTP2_PROBE_MAX_ENTRIES = 16;
const curlHttp2Probes = new Map<string, Promise<boolean>>();

function detectCurlHttp2Support(curlPath: string): Promise<boolean> {
  let probe = curlHttp2Probes.get(curlPath);
  if (probe === undefined) {
    probe = probeCurlHttp2Support(curlPath);
    setBoundedMapEntry(curlHttp2Probes, curlPath, probe, CURL_HTTP2_PROBE_MAX_ENTRIES);
  }
  return probe;
}

async function probeCurlHttp2Support(curlPath: string): Promise<boolean> {
  try {
    const proc = Bun.spawn([curlPath, "--version"], {
      stdout: "pipe",
      stderr: "ignore",
      env: scrubbedChildEnv(),
    });
    const [features, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    return exitCode === 0 && /\bHTTP2\b/i.test(features);
  } catch {
    return false;
  }
}

export function isMiruroObfuscatedPipeBody(body: string, xObfuscated: string | null): boolean {
  return body.startsWith("bh4YNPj7") || xObfuscated === "2";
}

function isHtmlBody(body: string): boolean {
  const head = body.slice(0, 200).toLowerCase();
  return head.includes("<!doctype html") || head.includes("<html");
}

/**
 * Upstream-unavailable statuses the mirror returns when one of its own backing
 * servers is down. These are per-server facts, never evidence about the mirror's
 * reachability, so they must not count toward the WAF fail-fast.
 */
const MIRURO_UPSTREAM_UNAVAILABLE_STATUSES = new Set([444, 502, 503, 504]);

export function describeMiruroPipeFailure(status: number, body: string): string {
  if (isCloudflareBlockBody(body)) return `HTTP ${status} (cloudflare html)`;
  if (MIRURO_UPSTREAM_UNAVAILABLE_STATUSES.has(status)) {
    return `HTTP ${status} (upstream server unavailable)`;
  }
  return `HTTP ${status}`;
}

export function buildMiruroPipeHeaders(baseUrl: string, referer?: string) {
  const origin = baseUrl.replace(/\/$/, "");
  return {
    "User-Agent": USER_AGENT,
    Accept: "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    Referer: referer?.trim() || `${origin}/`,
    Origin: origin,
    "sec-ch-ua": '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"Windows"',
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-origin",
  };
}

const MIRURO_CURL_STATUS_MARKER = "\n__KUNAI_CURL_STATUS__:";
const MIRURO_CURL_STATUS_WRITE_OUT = "\n__KUNAI_CURL_STATUS__:%{http_code}";
/** Abort only when throughput collapses below this for `STALL_SECONDS`. */
const MIRURO_CURL_MIN_BYTES_PER_SECOND = 1024;
const MIRURO_CURL_STALL_SECONDS = 5;
/** Backstop only; the engine's attempt timeout is the real bound. */
const MIRURO_CURL_MAX_SECONDS = 25;
const MIRURO_CURL_CONNECT_SECONDS = 5;

/**
 * Read one curl invocation's outcome.
 *
 * curl writes its `-w` status line even when the transfer aborts part-way, so
 * the presence of the marker is **not** proof of a complete body. Trusting it
 * let a truncated multi-megabyte episode catalog through as a healthy HTTP 200,
 * and the decoder then reported that transport failure as `pipe-xor-gunzip-failed`.
 * A non-zero exit means the body is partial — refuse it.
 */
type MiruroCurlResult = { readonly status: number; readonly text: string };

export function interpretMiruroCurlResult(input: {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}): MiruroCurlResult {
  if (input.exitCode !== 0) {
    throw new Error(input.stderr.trim() || `curl exit ${input.exitCode}`);
  }

  const parsed = parseCurlStatusOutput(input.stdout, MIRURO_CURL_STATUS_MARKER);
  if (!parsed.ok) {
    throw new Error(
      input.stderr.trim() ||
        (parsed.reason === "missing-marker"
          ? "curl returned without an HTTP response"
          : "curl returned without an HTTP status"),
    );
  }
  return { status: parsed.status, text: parsed.body };
}

/**
 * Bun/Node fetch often gets CF 403 HTML on /api/secure/pipe while the same URL works
 * with curl --http2 (browser network capture on www.miruro.bz). Prefer native fetch,
 * then fall back to curl HTTP/2 when available.
 *
 * When `wafLikely` is set (prior mirror already returned CF HTML), skip the long curl
 * wait — curl rarely clears a region-wide WAF block and burns the resolve budget.
 */
export async function fetchMiruroPipeBody(
  url: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
  fetchPort?: ProviderRuntimeContext["fetch"],
  options: { readonly wafLikely?: boolean } = {},
): Promise<{
  readonly status: number;
  readonly text: string;
  readonly xObfuscated: string | null;
  readonly cloudflareHtml: boolean;
}> {
  const requester = fetchPort?.fetch.bind(fetchPort) ?? fetch;
  // Always bound the fetch, even when the caller passes a signal — a stalled
  // pipe connection must not hang the whole resolve. The signal bounds the
  // whole leg including the single CF-challenge retry below.
  const timeoutSignal = AbortSignal.timeout(options.wafLikely ? 3_000 : 8_000);
  const requestSignal = signal ? combineAbortSignals([signal, timeoutSignal]) : timeoutSignal;

  // The pipe's managed challenge is intermittent — a challenged response on an
  // otherwise-healthy window clears on a plain refetch often enough to be
  // worth one cheap retry before paying for a curl subprocess. wafLikely
  // means a sibling mirror already saw a challenge, so don't re-poll.
  let response: Response | undefined;
  let responseText = "";
  const attempts = options.wafLikely ? 1 : 2;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    response = await requester(url, { signal: requestSignal, headers });
    responseText = await response.text();
    const challenged = response.status === 403 || isCloudflareChallengeText(responseText);
    if (!challenged || attempt === attempts) break;
    await miruroPipeRetrySleep(400 + Math.floor(Math.random() * 400), requestSignal);
    if (requestSignal.aborted) break;
  }
  // An abort landing inside the retry sleep resolves it rather than rejecting
  // — without this check the challenged response would fall through to the
  // curl fallback, whose abort listener on an already-dead signal never fires
  // and the subprocess would run to --max-time after the caller walked away.
  if (requestSignal.aborted) {
    throw signal?.reason instanceof Error
      ? signal.reason
      : new DOMException("Aborted", "AbortError");
  }
  if (response === undefined) {
    throw new Error("Miruro pipe fetch did not produce a response");
  }
  if (
    response.ok &&
    isMiruroObfuscatedPipeBody(responseText, response.headers.get("x-obfuscated"))
  ) {
    return {
      status: response.status,
      text: responseText,
      xObfuscated: response.headers.get("x-obfuscated"),
      cloudflareHtml: false,
    };
  }
  // Curl is a response-level Cloudflare fallback, not a retry for transport
  // failures. Request exceptions propagate to pipeCall's next-mirror loop.
  if (
    response.ok &&
    !isHtmlBody(responseText) &&
    !isMiruroObfuscatedPipeBody(responseText, response.headers.get("x-obfuscated"))
  ) {
    return {
      status: response.status,
      text: responseText,
      xObfuscated: response.headers.get("x-obfuscated"),
      cloudflareHtml: false,
    };
  }

  const fetchWasCloudflare = isCloudflareBlockBody(responseText);

  // Region-wide WAF: do not spend 20s of curl on every remaining mirror.
  if (options.wafLikely && fetchWasCloudflare) {
    return {
      status: response.status || 403,
      text: responseText,
      xObfuscated: null,
      cloudflareHtml: true,
    };
  }

  const curl = resolveCurlCandidate();
  if (!curl) {
    return {
      status: response.status || 403,
      text: responseText,
      xObfuscated: null,
      cloudflareHtml: fetchWasCloudflare,
    };
  }

  const hasCurlHttp2 = await detectCurlHttp2Support(curl.path);
  const args = [
    ...curlArgvHead(curl),
    ...(await curlTransportArgs(curl, url, signal)),
    "-sS",
    ...(hasCurlHttp2 ? ["--http2"] : []),
    "-L",
    "--max-redirs",
    "3",
    "-A",
    headers["User-Agent"] ?? USER_AGENT,
    "-H",
    `Accept: ${headers.Accept ?? "*/*"}`,
    "-H",
    `Accept-Language: ${headers["Accept-Language"] ?? "en-US,en;q=0.9"}`,
    "-H",
    `Referer: ${headers.Referer ?? MIRURO_REFERER}`,
    "-H",
    `Origin: ${headers.Origin ?? "https://www.miruro.bz"}`,
    "-H",
    "sec-fetch-dest: empty",
    "-H",
    "sec-fetch-mode: cors",
    "-H",
    "sec-fetch-site: same-origin",
    "-w",
    MIRURO_CURL_STATUS_WRITE_OUT,
    // A long-running series' episode catalog is multiple megabytes, so a flat
    // wall-clock cap truncates a perfectly healthy transfer. Bound the stall
    // instead: abort only when throughput collapses. The engine's own attempt
    // timeout still caps total time, and the ceiling is a backstop.
    "--speed-limit",
    String(MIRURO_CURL_MIN_BYTES_PER_SECOND),
    "--speed-time",
    String(MIRURO_CURL_STALL_SECONDS),
    // The stall bound above starts counting only once bytes flow, so a mirror
    // whose TCP connect hangs would otherwise hold the whole `--max-time`. With
    // several mirrors to get through, that is the difference between trying the
    // next one and losing the attempt budget to one unreachable host.
    "--connect-timeout",
    String(MIRURO_CURL_CONNECT_SECONDS),
    "--max-time",
    String(MIRURO_CURL_MAX_SECONDS),
    // Everything after `--` is an operand, never an option. The URL comes from
    // an upstream JSON payload, so without this a value beginning with `-`
    // would be read as curl flags rather than as the address to fetch.
    "--",
    url,
  ];

  // `signal` goes to Bun.spawn itself rather than an addEventListener after
  // spawn: an abort landing between the aborted-check above and a listener
  // registration would never fire, leaving curl to run out --max-time with no
  // caller. Bun kills the child the moment the signal aborts, whenever that is.
  const proc = Bun.spawn(args, {
    stdout: "pipe",
    stderr: "pipe",
    signal,
    env: scrubbedChildEnv(),
  });
  try {
    const raw = await new Response(proc.stdout).text();
    const stderr = await new Response(proc.stderr).text();
    const exit = await proc.exited;
    if (signal?.aborted) {
      // An AbortError-class throw is what the cycle classifier recognizes as
      // user cancellation — a plain Error("aborted") reads as candidate-unknown.
      throw signal.reason instanceof Error
        ? signal.reason
        : new DOMException("Aborted", "AbortError");
    }
    const { status, text } = interpretMiruroCurlResult({
      exitCode: exit,
      stdout: raw,
      stderr,
    });
    return {
      status,
      text,
      xObfuscated: isMiruroObfuscatedPipeBody(text, null) ? "2" : null,
      cloudflareHtml: isCloudflareBlockBody(text),
    };
  } catch (error) {
    try {
      proc.kill();
    } catch {
      // Already exited.
    }
    throw error;
  }
}
