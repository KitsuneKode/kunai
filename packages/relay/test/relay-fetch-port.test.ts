import { expect, test } from "bun:test";

import { createRelayFetchPort } from "../src/create-relay-fetch-port";
import { handleRpcRequest, relayError } from "../src/handler";
import { normalizeRelayBaseUrl } from "../src/normalize-relay-base-url";
import { buildProviderRelayRegistry } from "../src/registry";
import { RELAY_ERROR_CODE_HEADER, type RelayErrorCode } from "../src/types";

const registry = buildProviderRelayRegistry([
  {
    providerId: "allanime",
    manifest: {
      relaySafe: true,
      relayProfile: {
        upstreamHosts: ["api.allanime.day"],
      },
    },
  },
  {
    providerId: "videasy",
    manifest: {
      relaySafe: false,
      relayProfile: {
        upstreamHosts: ["api.videasy.to"],
      },
    },
  },
] as never);

test("createRelayFetchPort routes allowlisted provider requests through RPC", async () => {
  let rpcEnvelope: unknown;
  const port = createRelayFetchPort({
    relayConfig: {
      baseUrl: "https://relay.example/",
      token: "secret",
    },
    registry,
    async fetch(input, init) {
      expect(String(input)).toBe("https://relay.example/rpc/allanime");
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer secret");
      rpcEnvelope = JSON.parse(String(init?.body));
      return Response.json({ ok: true });
    },
  });

  const response = await port.fetch("https://api.allanime.day/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: '{"query":"x"}',
  });

  expect(await response.json()).toEqual({ ok: true });
  expect(rpcEnvelope).toMatchObject({
    method: "POST",
    upstreamUrl: "https://api.allanime.day/api",
    body: '{"query":"x"}',
  });
});

test("createRelayFetchPort keeps a relay base URL's sub-path", async () => {
  // `new URL("/rpc/x", base)` read the leading slash as absolute and dropped
  // `/prod`, so a self-hosted relay behind a path prefix 404ed and every request
  // fell back to direct — silently, and for as long as the relay stayed configured.
  let called = "";
  const port = createRelayFetchPort({
    relayConfig: { baseUrl: "https://relay.example/prod" },
    registry,
    async fetch(input) {
      called = String(input);
      return Response.json({ ok: true });
    },
  });

  await port.fetch("https://api.allanime.day/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: '{"query":"x"}',
  });

  expect(called).toBe("https://relay.example/prod/rpc/allanime");
});

test("createRelayFetchPort uses direct fetch when relay is not configured", async () => {
  let direct = false;
  const port = createRelayFetchPort({
    relayConfig: {},
    registry,
    async fetch(input) {
      direct = String(input) === "https://api.allanime.day/api";
      return Response.json({ direct: true });
    },
  });

  await port.fetch("https://api.allanime.day/api");
  expect(direct).toBe(true);
});

test("createRelayFetchPort falls back to direct when relay network fails", async () => {
  const calls: string[] = [];
  const port = createRelayFetchPort({
    relayConfig: { baseUrl: "https://relay.example" },
    registry,
    async fetch(input) {
      calls.push(String(input));
      // `startsWith` would also match https://relay.example.evil.test — compare origins.
      if (new URL(String(input)).origin === "https://relay.example") {
        throw new Error("relay down");
      }
      return Response.json({ direct: true });
    },
  });

  const response = await port.fetch("https://api.allanime.day/api");
  expect(await response.json()).toEqual({ direct: true });
  expect(calls).toEqual(["https://relay.example/rpc/allanime", "https://api.allanime.day/api"]);
});

test.each([
  ["relay-not-configured", 503],
  ["unauthorized", 401],
] as const)(
  "createRelayFetchPort falls back to direct for relay authorization failure %s",
  async (code, status) => {
    const calls: string[] = [];
    const port = createRelayFetchPort({
      relayConfig: { baseUrl: "https://relay.example", fallbackToDirect: true },
      registry,
      async fetch(input) {
        calls.push(String(input));
        if (new URL(String(input)).origin === "https://relay.example") {
          return relayError(
            code satisfies RelayErrorCode,
            "allanime",
            "Relay authorization failed",
            status,
          );
        }
        return Response.json({ direct: true });
      },
    });

    const response = await port.fetch("https://api.allanime.day/api");

    expect(await response.json()).toEqual({ direct: true });
    expect(calls).toEqual(["https://relay.example/rpc/allanime", "https://api.allanime.day/api"]);
  },
);

test("an upstream cannot control fallback even with a forged relay-error body", async () => {
  // Security invariant: the relay stamps provenance when it forwards, so an
  // upstream-verdict response always arrives WITH the header — the upstream
  // cannot strip what the relay adds afterwards, and a body smuggling a fake
  // relay-error code controls nothing. What remains genuinely ambiguous is a
  // stale (pre-provenance) relay deployment; there a 5xx reads as deployment
  // death, an accepted documented skew since fallbackToDirect is the user's
  // own opt-in and the alternative is permanent resolution failure.
  const calls: string[] = [];
  const port = createRelayFetchPort({
    relayConfig: { baseUrl: "https://relay.example", fallbackToDirect: true },
    registry,
    async fetch(input) {
      calls.push(String(input));
      return Response.json(
        {
          error: {
            code: "relay-not-configured",
            message: "Untrusted upstream body must not control fallback",
          },
        },
        { status: 503, headers: { "X-Kunai-Relay": "1" } },
      );
    },
  });

  const response = await port.fetch("https://api.allanime.day/api");

  expect(response.status).toBe(503);
  expect(calls).toEqual(["https://relay.example/rpc/allanime"]);
});

test("an upstream relay-error marker is stripped before client fallback policy sees it", async () => {
  const calls: string[] = [];
  const port = createRelayFetchPort({
    relayConfig: { baseUrl: "https://relay.example", fallbackToDirect: true },
    registry,
    providerId: "allanime",
    async fetch(input, init) {
      calls.push(String(input));
      if (new URL(String(input)).origin !== "https://relay.example") {
        return Response.json({ direct: true });
      }

      return handleRpcRequest(new Request(String(input), init), {
        providerId: "allanime",
        registry,
        authorization: { mode: "local-loopback" },
        async transport() {
          return new Response("upstream unavailable", {
            status: 503,
            headers: { [RELAY_ERROR_CODE_HEADER]: "relay-not-configured" },
          });
        },
      });
    },
  });

  const response = await port.fetch("https://api.allanime.day/api");

  expect(response.status).toBe(503);
  expect(response.headers.get(RELAY_ERROR_CODE_HEADER)).toBeNull();
  expect(await response.text()).toBe("upstream unavailable");
  expect(calls).toEqual(["https://relay.example/rpc/allanime"]);
});

test("createRelayFetchPort stays on direct fetch when the manifest is not relay-safe", async () => {
  const calls: string[] = [];
  const port = createRelayFetchPort({
    relayConfig: { baseUrl: "https://relay.example" },
    registry,
    providerId: "videasy",
    async fetch(input) {
      calls.push(String(input));
      return Response.json({ direct: true });
    },
  });

  const response = await port.fetch("https://api.videasy.to/api");
  expect(await response.json()).toEqual({ direct: true });
  expect(calls).toEqual(["https://api.videasy.to/api"]);
});

test("normalizeRelayBaseUrl accepts HTTPS and local HTTP only", () => {
  expect(normalizeRelayBaseUrl("https://relay.example/")).toBe("https://relay.example");
  expect(normalizeRelayBaseUrl("http://127.0.0.1:8787/")).toBe("http://127.0.0.1:8787");
  expect(normalizeRelayBaseUrl("http://relay.example")).toBeUndefined();
});

test("resolvesLocally tracks which side of the port answers a URL", () => {
  const relayed = createRelayFetchPort({
    relayConfig: { baseUrl: "https://relay.example", token: "t" },
    registry,
    fetch: async () => Response.json({}),
  });
  // Relayed upstreams resolve on the relay — local DNS answers mean nothing.
  expect(relayed.resolvesLocally?.("https://api.allanime.day/api")).toBe(false);
  // Everything else falls through to a local fetch — DNS validation applies.
  expect(relayed.resolvesLocally?.("https://unregistered.example/x")).toBe(true);
  expect(relayed.resolvesLocally?.("https://api.videasy.to/x")).toBe(true);

  const directOnly = createRelayFetchPort({
    relayConfig: { baseUrl: "" },
    registry,
    fetch: async () => Response.json({}),
  });
  expect(directOnly.resolvesLocally?.("https://api.allanime.day/api")).toBe(true);
});

test("a 5xx without relay provenance is deployment death, not an upstream verdict — falls back direct", async () => {
  // Vercel FUNCTION_INVOCATION_FAILED / platform 502s never ran the relay
  // software, so they carry none of its provenance. Treating them as final
  // relayed answers hard-poisons every relay-routed provider for as long as
  // the deployment stays dead — observed in production with a crashed
  // serverless deployment failing every anime resolve for days.
  const calls: string[] = [];
  const port = createRelayFetchPort({
    relayConfig: { baseUrl: "https://relay.example/" },
    registry,
    async fetch(input) {
      const url = String(input);
      calls.push(url);
      if (url.includes("/rpc/")) {
        // Platform death: an HTML error page, no relay provenance at all.
        return new Response("FUNCTION_INVOCATION_FAILED", { status: 500 });
      }
      return Response.json({ direct: true });
    },
  });

  const response = await port.fetch("https://api.allanime.day/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: '{"query":"x"}',
  });

  expect(await response.json()).toEqual({ direct: true });
  expect(calls).toEqual(["https://relay.example/rpc/allanime", "https://api.allanime.day/api"]);
});

test("deployment death reports once per port, not per request", async () => {
  const deaths: Array<{ status: number }> = [];
  const port = createRelayFetchPort({
    relayConfig: { baseUrl: "https://relay.example/" },
    registry,
    onDeploymentDeath: (info) => deaths.push({ status: info.status }),
    async fetch(input) {
      if (String(input).includes("/rpc/")) {
        return new Response("FUNCTION_INVOCATION_FAILED", { status: 500 });
      }
      return Response.json({ direct: true });
    },
  });

  await port.fetch("https://api.allanime.day/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  await port.fetch("https://api.allanime.day/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });

  expect(deaths).toEqual([{ status: 500 }]);
});

test("a 5xx WITH relay provenance is a genuine upstream verdict and stays final", async () => {
  // Issue #460 stands: re-asking direct what a healthy relay already answered
  // would silently bypass the deployment the user configured.
  const calls: string[] = [];
  const port = createRelayFetchPort({
    relayConfig: { baseUrl: "https://relay.example/" },
    registry,
    async fetch(input) {
      const url = String(input);
      calls.push(url);
      if (url.includes("/rpc/")) {
        return new Response("upstream cloudflare 500", {
          status: 500,
          headers: { "X-Kunai-Relay": "1" },
        });
      }
      return Response.json({ direct: true });
    },
  });

  const response = await port.fetch("https://api.allanime.day/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: '{"query":"x"}',
  });

  expect(response.status).toBe(500);
  expect(calls).toEqual(["https://relay.example/rpc/allanime"]);
});

test("deployment death still final when fallbackToDirect is off", async () => {
  const port = createRelayFetchPort({
    relayConfig: { baseUrl: "https://relay.example/", fallbackToDirect: false },
    registry,
    async fetch() {
      return new Response("FUNCTION_INVOCATION_FAILED", { status: 502 });
    },
  });

  const response = await port.fetch("https://api.allanime.day/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: '{"query":"x"}',
  });
  expect(response.status).toBe(502);
});
