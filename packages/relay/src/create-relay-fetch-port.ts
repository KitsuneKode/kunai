import { RELAYED_RESPONSE_HEADER, relayErrorCodeFromResponse } from "@kunai/types";

import { createDohFetch } from "./doh-transport";
import { resolveEffectiveProviderRelayConfig } from "./resolve-relay-config";
import { RELAY_SERVER_HEADER, type RelayRpcRequest } from "./types";
import type { RelayFetch, RelayFetchPort, RelayFetchPortOptions } from "./types";

type RelayHeadersInit = ConstructorParameters<typeof Headers>[0];

export function createRelayFetchPort(options: RelayFetchPortOptions): RelayFetchPort {
  const systemFetch: RelayFetch = options.fetch ?? ((input, init) => fetch(input, init));
  // Metadata resolves through DoH when the caller supplies a resolver (the
  // user's `providerDns` setting). Probes never do: the player resolves media
  // hosts with system DNS, so a probe that used DoH could pass a stream the
  // player then cannot reach.
  const metadataFetch: RelayFetch = options.dohResolver
    ? createDohFetch({ resolver: options.dohResolver, baseFetch: systemFetch })
    : systemFetch;
  const relay = resolveEffectiveProviderRelayConfig(options.relayConfig, options.env);
  const baseUrl = relay.baseUrl;
  const fallbackToDirect = relay.fallbackToDirect ?? true;
  let deploymentDeathReported = false;

  // The synchronous half of the relay decision — everything except the
  // request-body decode. A URL that would not relay resolves its name on this
  // machine, so probes re-validate its DNS answers; a URL that would relay
  // resolves on the relay's side, where local answers mean nothing.
  const wouldRelay = (upstreamUrl: string): boolean => {
    if (!baseUrl) return false;
    const entry = options.providerId
      ? options.registry.get(options.providerId)
      : options.registry.findByUpstreamUrl(upstreamUrl);
    if (!entry) return false;
    if (relay.providers?.[entry.providerId]?.enabled === false) return false;
    if (entry.manifest.relaySafe !== true) return false;
    return options.registry.isHostAllowed(entry.providerId, upstreamUrl, "metadata");
  };

  const makeFetch =
    (fetchImpl: RelayFetch): RelayFetch =>
    async (input, init) => {
      if (!baseUrl) return fetchImpl(input, init);

      const requestInfo = await toRelayRequest(input, init);
      if (!requestInfo) return fetchImpl(input, init);
      const entry = options.providerId
        ? options.registry.get(options.providerId)
        : options.registry.findByUpstreamUrl(requestInfo.upstreamUrl);
      if (!entry) return fetchImpl(input, init);

      const providerConfig = relay.providers?.[entry.providerId];
      if (providerConfig?.enabled === false) return fetchImpl(input, init);
      if (entry.manifest.relaySafe !== true) return fetchImpl(input, init);
      if (!options.registry.isHostAllowed(entry.providerId, requestInfo.upstreamUrl, "metadata")) {
        return fetchImpl(input, init);
      }

      // Appended, not resolved against the base: `new URL("/rpc/x", base)`
      // treats a leading slash as absolute and drops the base's own path, so a
      // relay hosted under a sub-path (`https://host/prod`) was called at
      // `/rpc/x` and 404ed into permanent direct fallback. `normalizeRelayBaseUrl`
      // deliberately preserves that path, so it is a supported deployment.
      const relayUrl = new URL(`${baseUrl}/rpc/${encodeURIComponent(entry.providerId)}`);
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (relay.token) {
        headers.Authorization = `Bearer ${relay.token}`;
      }

      try {
        const response = await fetchImpl(relayUrl, {
          method: "POST",
          headers,
          body: JSON.stringify(requestInfo),
          signal: init?.signal,
        });
        if (fallbackToDirect && isRelayLocalRefusal(response)) {
          return fetchImpl(input, init);
        }
        if (fallbackToDirect && isDeploymentDeathResponse(response)) {
          // A 5xx from the relay URL without relay provenance never ran the
          // relay software — a crashed serverless deployment, a platform
          // error page, a wrong host. That is infrastructure failure in the
          // same sense as an unreachable socket, which the catch below
          // already falls back on; treating it as a final upstream verdict
          // hard-poisons every relay-routed provider while the deployment
          // stays dead.
          if (!deploymentDeathReported) {
            deploymentDeathReported = true;
            try {
              options.onDeploymentDeath?.({
                providerId: entry.providerId,
                upstreamUrl: requestInfo.upstreamUrl,
                status: response.status,
              });
            } catch {
              // Diagnostics must never break resolution.
            }
          }
          return fetchImpl(input, init);
        }
        return markRelayedResponse(response);
      } catch (error) {
        if (!fallbackToDirect) throw error;
        return fetchImpl(input, init);
      }
    };

  return {
    runtime: "direct-http",
    resolvesLocally: (url) => !wouldRelay(url),
    fetch: makeFetch(metadataFetch),
    probeFetch: makeFetch(systemFetch),
  };
}

export { normalizeRelayBaseUrl } from "./normalize-relay-base-url";

/**
 * Mark responses that really came through the relay so a provider cannot
 * silently re-request the same URL direct (issue #460). Responses produced by
 * the port's own direct-fallback branches stay unmarked on purpose — the user
 * already opted into that bypass via `fallbackToDirect`.
 */
function markRelayedResponse(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set(RELAYED_RESPONSE_HEADER, "1");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Codes the relay emits for requests it refused itself, as opposed to
 * `upstream-error`/`upstream-timeout`, which report that the relay proxied the
 * request and upstream failed — that is a real upstream verdict and stays
 * marked-final. A local refusal reaching a provider as a bare status is how a
 * stale deployment's `unknown-provider` 404 got misread as "title missing"
 * upstream, so under `fallbackToDirect` these fall back instead.
 */
const RELAY_LOCAL_REFUSAL_CODES: ReadonlySet<string> = new Set([
  "unknown-provider",
  "provider-not-relayable",
  "host-not-allowed",
  "protocol-not-allowed",
  "method-not-allowed",
  "headers-rejected",
  "body-too-large",
  "response-too-large",
  "redirect-not-allowed",
  "relay-not-configured",
  "unauthorized",
  "bad-request",
]);

/**
 * True when a response from the relay URL cannot have been produced by the
 * relay software at all: server-class status, yet none of the provenance the
 * relay stamps on everything it emits. A healthy relay forwarding even an
 * upstream 500 carries the provenance header, so this never misfires on a
 * genuine relayed verdict.
 */
function isDeploymentDeathResponse(response: Response): boolean {
  return response.status >= 500 && response.headers.get(RELAY_SERVER_HEADER) === null;
}

function isRelayLocalRefusal(response: Response): boolean {
  // Header only — never the body. At this boundary an untrusted upstream body
  // must not control the fallback decision: a payload spoofing the refusal
  // shape would otherwise force a direct bypass the user did not ask for.
  // Body-level compat for stale relays lives in `relayLocalErrorCode` on the
  // provider side, where it only reclassifies — it cannot trigger a bypass.
  const code = relayErrorCodeFromResponse(response);
  return code !== null && RELAY_LOCAL_REFUSAL_CODES.has(code);
}

async function toRelayRequest(
  input: string | URL | Request,
  init: RequestInit | undefined,
): Promise<RelayRpcRequest | null> {
  const request = input instanceof Request ? input : undefined;
  const upstreamUrl =
    input instanceof Request ? input.url : input instanceof URL ? input.toString() : input;
  const method = normalizeMethod(init?.method ?? request?.method ?? "GET");
  if (!method) return null;
  const headers = mergeHeaders(request?.headers, init?.headers);
  const body = method === "GET" || method === "HEAD" ? undefined : await bodyToString(input, init);

  return {
    method,
    upstreamUrl,
    headers,
    ...(body !== undefined ? { body } : null),
  };
}

function normalizeMethod(method: string): RelayRpcRequest["method"] | null {
  const upper = method.toUpperCase();
  if (upper === "GET" || upper === "POST" || upper === "HEAD") return upper;
  return null;
}

function mergeHeaders(base: RelayHeadersInit | undefined, override: RelayHeadersInit | undefined) {
  const merged: Record<string, string> = {};
  new Headers(base).forEach((value, key) => {
    merged[key] = value;
  });
  if (override) {
    new Headers(override).forEach((value, key) => {
      merged[key] = value;
    });
  }
  return merged;
}

async function bodyToString(
  input: string | URL | Request,
  init: RequestInit | undefined,
): Promise<string | undefined> {
  if (typeof init?.body === "string") return init.body;
  if (init?.body instanceof URLSearchParams) return init.body.toString();
  if (init?.body instanceof ArrayBuffer) return new TextDecoder().decode(init.body);
  if (ArrayBuffer.isView(init?.body)) return new TextDecoder().decode(init.body);
  if (init?.body) return new Response(init.body).text();
  if (input instanceof Request) return input.clone().text();
  return undefined;
}
