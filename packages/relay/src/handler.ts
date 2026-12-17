import { timingSafeEqual } from "node:crypto";

import { createDeadlineSignal } from "@kunai/core";

import { filterForwardHeaders, mergeRelayHeaders, RelayValidationError } from "./forward-headers";
import {
  createPinnedRelayTransport,
  isPublicRelayAddress,
  writeRelayDiagnostic,
} from "./pinned-transport";
import { parseHttpUrl } from "./registry";
import {
  DEFAULT_MAX_REDIRECTS,
  DEFAULT_MAX_REQUEST_BODY_BYTES,
  DEFAULT_MAX_RESPONSE_BODY_BYTES,
  DEFAULT_RELAY_TIMEOUT_MS,
  RELAY_ERROR_CODE_HEADER,
  RELAY_SERVER_HEADER,
  type RelayErrorCode,
  type RelayHandlerOptions,
  type RelayRpcErrorBody,
  type RelayRpcRequest,
  type RelayMethod,
  type RelayTransport,
} from "./types";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const CROSS_ORIGIN_SENSITIVE_HEADERS = [
  "authorization",
  "cookie",
  "proxy-authorization",
  "x-aa-boot",
  "x-session-token",
] as const;
const REQUEST_BODY_HEADERS = [
  "content-encoding",
  "content-language",
  "content-length",
  "content-location",
  "content-type",
] as const;
const RELAY_RESPONSE_HEADERS = [
  "content-type",
  "content-length",
  "cache-control",
  "x-obfuscated",
] as const;

export async function handleRpcRequest(
  request: Request,
  options: RelayHandlerOptions,
): Promise<Response> {
  const corsOrigin = resolveAllowedCorsOrigin(
    request.headers.get("origin"),
    options.corsAllowedOrigins,
  );
  if (request.method === "OPTIONS") return corsPreflightResponse(corsOrigin);
  const response = await dispatchRpcRequest(request, options);
  if (corsOrigin) {
    response.headers.set("Access-Control-Allow-Origin", corsOrigin);
    if (corsOrigin !== "*") response.headers.append("Vary", "Origin");
  }
  return response;
}

async function dispatchRpcRequest(
  request: Request,
  options: RelayHandlerOptions,
): Promise<Response> {
  if (request.method !== "POST") {
    return relayError("method-not-allowed", options.providerId, "RPC route requires POST", 405);
  }

  if (options.authorization.mode === "bearer") {
    const token = options.authorization.token.trim();
    if (!token) {
      return relayError(
        "relay-not-configured",
        options.providerId,
        "Relay authorization is not configured",
        503,
      );
    }
    if (!isRelayBearerAuthorized(request.headers.get("authorization"), token)) {
      return relayError("unauthorized", options.providerId, "Relay token is required", 401);
    }
  }

  const provider = options.registry.get(options.providerId);
  if (!provider) {
    return relayError("unknown-provider", options.providerId, "Unknown provider", 404);
  }
  if (!provider.profile || provider.manifest.relaySafe !== true) {
    return relayError(
      "provider-not-relayable",
      options.providerId,
      "Provider is not relayable",
      403,
    );
  }

  let rpc: RelayRpcRequest;
  try {
    rpc = await readRpcRequest(request, options.timeoutMs ?? DEFAULT_RELAY_TIMEOUT_MS);
  } catch (error) {
    return relayError(
      error instanceof RelayValidationError ? error.code : "bad-request",
      options.providerId,
      error instanceof Error ? error.message : "Invalid relay request",
      error instanceof RelayValidationError ? error.status : 400,
    );
  }

  const upstreamUrl = parseHttpUrl(rpc.upstreamUrl);
  if (!upstreamUrl) {
    return relayError(
      "protocol-not-allowed",
      options.providerId,
      "Only HTTP(S) upstream URLs are allowed",
      400,
    );
  }
  if (isUnsafeHostname(upstreamUrl.hostname)) {
    return relayError("host-not-allowed", options.providerId, "Unsafe host rejected", 403);
  }
  if (!options.registry.isHostAllowed(options.providerId, upstreamUrl, "metadata")) {
    return relayError(
      "host-not-allowed",
      options.providerId,
      "Target host is not allowed for provider",
      403,
    );
  }

  const allowedMethods = provider.profile.allowedMethods ?? ["GET", "POST", "HEAD"];
  if (!allowedMethods.includes(rpc.method)) {
    return relayError("method-not-allowed", options.providerId, "Method is not allowed", 405);
  }

  const maxBodyBytes = provider.profile.maxRequestBodyBytes ?? DEFAULT_MAX_REQUEST_BODY_BYTES;
  if (rpc.body && byteLength(rpc.body) > maxBodyBytes) {
    return relayError("body-too-large", options.providerId, "Relay request body is too large", 413);
  }

  let headers: Record<string, string>;
  try {
    headers = mergeRelayHeaders(
      provider.profile.defaultHeaders,
      filterForwardHeaders(rpc.headers, "metadata"),
    );
  } catch (error) {
    return relayError(
      error instanceof RelayValidationError ? error.code : "headers-rejected",
      options.providerId,
      error instanceof Error ? error.message : "Headers rejected",
      error instanceof RelayValidationError ? error.status : 400,
    );
  }

  try {
    const maxResponseBodyBytes =
      provider.profile.maxResponseBodyBytes ?? DEFAULT_MAX_RESPONSE_BODY_BYTES;
    const upstream = await fetchWithValidatedRedirects({
      fetchImpl:
        options.transport ??
        createPinnedRelayTransport({
          providerId: options.providerId,
          diagnostics: options.diagnostics ?? writeRelayDiagnostic,
          maxRequestBodyBytes: maxBodyBytes,
          maxResponseBodyBytes,
        }),
      providerId: options.providerId,
      registry: options.registry,
      url: upstreamUrl,
      init: {
        method: rpc.method,
        headers,
        body: rpc.method === "GET" || rpc.method === "HEAD" ? undefined : rpc.body,
      },
      timeoutMs: options.timeoutMs ?? DEFAULT_RELAY_TIMEOUT_MS,
      maxRedirects: options.maxRedirects ?? DEFAULT_MAX_REDIRECTS,
    });

    return await relayUpstreamResponse(
      upstream,
      maxResponseBodyBytes,
      options.providerId,
      rpc.method,
      options.timeoutMs ?? DEFAULT_RELAY_TIMEOUT_MS,
    );
  } catch (error) {
    if (error instanceof RelayValidationError) {
      return relayError(error.code, options.providerId, error.message, error.status);
    }
    if (isAbortLike(error)) {
      return relayError("upstream-timeout", options.providerId, "Upstream request timed out", 504);
    }
    return relayError(
      "upstream-error",
      options.providerId,
      error instanceof Error ? error.message : "Upstream request failed",
      502,
    );
  }
}

async function readRpcRequest(request: Request, timeoutMs: number): Promise<RelayRpcRequest> {
  const contentLength = request.headers.get("content-length");
  if (contentLength && Number(contentLength) > DEFAULT_MAX_REQUEST_BODY_BYTES) {
    // Start the cancel without waiting: a source whose cancel never settles
    // must not hold back the 413.
    void request.body?.cancel().catch(() => undefined);
    throw new RelayValidationError("body-too-large", "Relay envelope is too large", 413);
  }
  const text = await readRequestTextCapped(request, timeoutMs);

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new RelayValidationError("bad-request", "Relay request body must be JSON", 400);
  }
  if (!isRelayRpcRequest(parsed)) {
    throw new RelayValidationError("bad-request", "Relay request body is invalid", 400);
  }
  return parsed;
}

function isRelayRpcRequest(value: unknown): value is RelayRpcRequest {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<RelayRpcRequest>;
  return (
    isRelayMethod(candidate.method) &&
    typeof candidate.upstreamUrl === "string" &&
    (candidate.headers === undefined || isStringRecord(candidate.headers)) &&
    (candidate.body === undefined || typeof candidate.body === "string")
  );
}

function isRelayMethod(value: unknown): value is RelayMethod {
  return value === "GET" || value === "POST" || value === "HEAD";
}

function isStringRecord(value: unknown): value is Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.values(value).every((entry) => typeof entry === "string");
}

async function fetchWithValidatedRedirects(input: {
  readonly fetchImpl: RelayTransport;
  readonly providerId: string;
  readonly registry: RelayHandlerOptions["registry"];
  readonly url: URL;
  readonly init: RequestInit;
  readonly timeoutMs: number;
  readonly maxRedirects: number;
}): Promise<Response> {
  let currentUrl = input.url;
  let method = input.init.method ?? "GET";
  let body = input.init.body;
  const headers = new Headers(input.init.headers);
  const deadline = createDeadlineSignal(undefined, input.timeoutMs, {
    reason: "relay upstream timeout",
  });

  try {
    for (let redirectCount = 0; redirectCount <= input.maxRedirects; redirectCount++) {
      const response = await input.fetchImpl(currentUrl, {
        ...input.init,
        method,
        body,
        headers,
        redirect: "manual",
        signal: deadline.signal,
      });
      if (!REDIRECT_STATUSES.has(response.status)) return response;
      // A redirect is never returned to the caller, so its body is never read:
      // release the connection now instead of at garbage collection. Not
      // awaited: a transport's cancel may never settle, and must not stall this.
      void response.body?.cancel().catch(() => undefined);

      const location = response.headers.get("location");
      if (!location || redirectCount >= input.maxRedirects) {
        throw new RelayValidationError(
          "redirect-not-allowed",
          "Upstream redirect is not allowed",
          502,
        );
      }
      let redirectUrl: URL;
      try {
        redirectUrl = new URL(location, currentUrl);
      } catch {
        throw new RelayValidationError(
          "redirect-not-allowed",
          "Upstream redirect has an invalid Location",
          502,
        );
      }
      if (currentUrl.protocol === "https:" && redirectUrl.protocol === "http:") {
        throw new RelayValidationError(
          "redirect-not-allowed",
          "HTTPS upstream cannot redirect to HTTP",
          502,
        );
      }
      if (
        isUnsafeHostname(redirectUrl.hostname) ||
        !input.registry.isHostAllowed(input.providerId, redirectUrl, "metadata")
      ) {
        throw new RelayValidationError(
          "redirect-not-allowed",
          "Upstream redirect target is not allowed",
          502,
        );
      }
      if (redirectUrl.origin !== currentUrl.origin) {
        for (const name of CROSS_ORIGIN_SENSITIVE_HEADERS) headers.delete(name);
      }
      currentUrl = redirectUrl;
      if (redirectRewritesToGet(response.status, method)) {
        method = "GET";
        body = undefined;
        for (const name of REQUEST_BODY_HEADERS) headers.delete(name);
      }
    }

    throw new RelayValidationError("redirect-not-allowed", "Too many upstream redirects", 502);
  } finally {
    deadline.release();
  }
}

function redirectRewritesToGet(status: number, method: string): boolean {
  return (
    ((status === 301 || status === 302) && method === "POST") ||
    (status === 303 && method !== "GET" && method !== "HEAD")
  );
}

async function relayUpstreamResponse(
  upstream: Response,
  maxResponseBytes: number,
  providerId: string,
  method: RelayMethod,
  bodyTimeoutMs: number,
): Promise<Response> {
  const headers = filteredResponseHeaders(upstream.headers);

  if (method === "HEAD" || !upstream.body) {
    return new Response(null, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers,
    });
  }

  const contentLength = upstream.headers.get("content-length");
  if (contentLength && Number(contentLength) > maxResponseBytes) {
    void upstream.body.cancel().catch(() => undefined);
    return relayError(
      "response-too-large",
      providerId,
      "Upstream metadata response is too large",
      502,
    );
  }

  // Read with a cap: without Content-Length, buffering the whole body before
  // checking its size would let an upstream exhaust the relay's memory.
  const body = await readBodyWithin(upstream.body, maxResponseBytes, bodyTimeoutMs);
  if (body === null) {
    return relayError(
      "response-too-large",
      providerId,
      "Upstream metadata response is too large",
      502,
    );
  }
  return new Response(body, { status: upstream.status, statusText: upstream.statusText, headers });
}

function filteredResponseHeaders(source: Headers): Headers {
  const headers = new Headers();
  for (const name of RELAY_RESPONSE_HEADERS) {
    const value = source.get(name);
    if (value && name !== "content-length") headers.set(name, value);
  }
  // Provenance: the port reads this to tell a healthy relay's forwarded
  // verdict apart from a dead deployment's platform error page.
  headers.set(RELAY_SERVER_HEADER, "1");
  return headers;
}

export function relayError(
  code: RelayErrorCode,
  providerId: string | undefined,
  message: string,
  status: number,
): Response {
  const body: RelayRpcErrorBody = {
    error: {
      code,
      providerId,
      message,
    },
  };
  return Response.json(body, {
    status,
    headers: {
      [RELAY_ERROR_CODE_HEADER]: code,
      [RELAY_SERVER_HEADER]: "1",
    },
  });
}

/**
 * Origins opt in through `corsAllowedOrigins`. `"*"` stays expressible for
 * deployments that genuinely serve browsers, but an absent request Origin or
 * an unlisted one emits nothing — browsers then refuse to expose the response.
 */
function resolveAllowedCorsOrigin(
  origin: string | null,
  allowedOrigins: readonly string[] | undefined,
): string | undefined {
  if (!allowedOrigins || allowedOrigins.length === 0) return undefined;
  if (allowedOrigins.includes("*")) return "*";
  return origin && allowedOrigins.includes(origin) ? origin : undefined;
}

function corsPreflightResponse(corsOrigin: string | undefined): Response {
  if (!corsOrigin) return new Response(null, { status: 204 });
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Origin": corsOrigin,
      "Access-Control-Max-Age": "600",
      ...(corsOrigin !== "*" ? { Vary: "Origin" } : null),
    },
  });
}

export function isRelayBearerAuthorized(
  authorization: string | null | undefined,
  token: string,
): boolean {
  if (!authorization) return false;
  const expected = `Bearer ${token}`;
  const given = Buffer.from(authorization, "utf8");
  const wanted = Buffer.from(expected, "utf8");
  // Lengths can only be equal or different; the constant-time compare runs on
  // equal-length buffers so header bytes never decide the branch order.
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

/** Reject literal targets before registry or DNS work; names are checked again after resolution. */
function isUnsafeHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  if (normalized === "localhost" || normalized.endsWith(".localhost")) return true;
  const literal =
    normalized.startsWith("[") && normalized.endsWith("]") ? normalized.slice(1, -1) : normalized;
  return isIPLiteral(literal) && !isPublicRelayAddress(literal);
}

function isIPLiteral(hostname: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || hostname.includes(":");
}

function isAbortLike(cause: unknown): boolean {
  if (!(cause instanceof Error)) return String(cause).toLowerCase().includes("timeout");
  const code = "code" in cause ? String(cause.code) : "";
  return (
    cause.name === "AbortError" ||
    code === "ABORT_ERR" ||
    cause.message.toLowerCase().includes("timeout")
  );
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

/** Cap the envelope while reading. `request.text()` would buffer it first. */
async function readRequestTextCapped(request: Request, timeoutMs: number): Promise<string> {
  const stream = request.body;
  if (!stream) {
    const text = await request.text();
    if (byteLength(text) > DEFAULT_MAX_REQUEST_BODY_BYTES) {
      throw new RelayValidationError("body-too-large", "Relay envelope is too large", 413);
    }
    return text;
  }
  let bytes: Uint8Array<ArrayBuffer> | null;
  try {
    bytes = await readBodyWithin(stream, DEFAULT_MAX_REQUEST_BODY_BYTES, timeoutMs);
  } catch (error) {
    // A client that stalls its own upload is not an upstream failure.
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new RelayValidationError("bad-request", "Relay request body timed out", 408);
    }
    throw error;
  }
  if (!bytes) {
    throw new RelayValidationError("body-too-large", "Relay envelope is too large", 413);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * The whole body, or null (and the stream cancelled) once it passes
 * `maxBytes`. The upstream deadline ends when headers arrive, so the body
 * carries its own: a response that stalls after its headers is cut off and
 * reported as a timeout instead of pinning the relay.
 */
async function readBodyWithin(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  timeoutMs: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void reader.cancel("relay body timeout").catch(() => undefined);
  }, timeoutMs);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    clearTimeout(timer);
  }
  if (timedOut) throw new DOMException("Upstream body timed out", "AbortError");
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}
