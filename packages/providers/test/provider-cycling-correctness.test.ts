import { describe, expect, test } from "bun:test";

import type {
  EndpointHealthPort,
  ProviderResolveInput,
  ProviderRuntimeContext,
} from "@kunai/types";

import {
  createMiruroPipeRequestUrls,
  MIRURO_PIPE_BASE_URLS,
  MIRURO_WAF_FAIL_FAST_THRESHOLD,
} from "../src/miruro/direct";
import { clearRivestreamCachesForTest, rivestreamProviderModule } from "../src/rivestream/direct";

const SERVICES = ["deadmirror", "goodmirror"] as const;

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function buildFetch(requested: string[]): ProviderRuntimeContext["fetch"] {
  return {
    runtime: "direct-http",
    fetch: (async (url: string | URL | Request) => {
      const href = String(url);
      requested.push(href);
      if (href.includes("/api/providers")) {
        return jsonResponse({ data: [...SERVICES] });
      }
      if (href.includes("provider=deadmirror")) {
        return jsonResponse({ data: [] });
      }
      // The resolve gate probes the candidate's own URL — a masterless media
      // playlist plus a real segment body, or the probe reads the JSON below
      // as a playlist and blocks the candidate outright.
      if (href.endsWith(".m3u8")) {
        return new Response(
          "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\nseg0.ts\n#EXT-X-ENDLIST\n",
          { status: 200 },
        );
      }
      if (!href.includes("/api/")) {
        return new Response(new Uint8Array(2048), { status: 200 });
      }
      return jsonResponse({
        data: [{ url: "https://cdn.example/goodmirror/1080/index.m3u8", quality: "1080" }],
      });
    }) as NonNullable<ProviderRuntimeContext["fetch"]>["fetch"],
  } as ProviderRuntimeContext["fetch"];
}

function buildInput(): ProviderResolveInput {
  return {
    mediaKind: "movie",
    title: { id: "tmdb:27205", title: "Inception", tmdbId: 27205 },
    allowedRuntimes: ["direct-http"],
    qualityPreference: "best",
    startupPriority: "balanced",
  } as unknown as ProviderResolveInput;
}

function buildContext(
  endpointHealth: EndpointHealthPort,
  requested: string[],
): ProviderRuntimeContext {
  return {
    providerId: "rivestream",
    now: () => new Date().toISOString(),
    fetch: buildFetch(requested),
    endpointHealth,
  } as unknown as ProviderRuntimeContext;
}

describe("provider cycling correctness", () => {
  test("miruro fail-fast budget stays capped at two mirror refusals", async () => {
    // One pipe URL per base; the fail-fast threshold deliberately does not
    // track the mirror count. Two different mirror domains returning CF HTML
    // is already evidence the block follows the client, and each extra mirror
    // would cost a full request to learn the same thing.
    expect(createMiruroPipeRequestUrls("probe").length).toBe(MIRURO_PIPE_BASE_URLS.length);
    expect(MIRURO_WAF_FAIL_FAST_THRESHOLD).toBe(2);
    expect(MIRURO_WAF_FAIL_FAST_THRESHOLD).toBeLessThan(MIRURO_PIPE_BASE_URLS.length);
  });

  test("rivestream consults endpoint health and skips a quarantined mirror", async () => {
    const { resolve: resolveStream } = rivestreamProviderModule;
    if (!resolveStream) throw new Error("rivestream module must expose resolve");

    const seen: string[] = [];
    const successes: string[] = [];
    const requested: string[] = [];
    const endpointHealth: EndpointHealthPort = {
      shouldTry: (_providerId, endpoint) => {
        seen.push(endpoint);
        return endpoint !== "deadmirror";
      },
      recordSuccess: (_providerId, endpoint) => {
        successes.push(endpoint);
      },
      recordFailure: () => {},
    };

    const result = await resolveStream(buildInput(), buildContext(endpointHealth, requested));
    expect(result.status).toBe("resolved");
    // Health was consulted for both mirrors, but the quarantined one was never
    // asked over HTTP: no prefetch, no source fetch — the cycle skipped it.
    expect(seen).toContain("deadmirror");
    expect(requested.some((href) => href.includes("provider=deadmirror"))).toBe(false);
    expect(successes).toEqual(["goodmirror"]);
    const events = result.trace?.events ?? [];
    expect(
      events.some(
        (event) => event.type === "source:skipped" && event.attributes?.endpoint === "deadmirror",
      ),
    ).toBe(true);
  });

  test("rivestream records nothing for a mirror that simply lacks the title", async () => {
    const { resolve: resolveStream } = rivestreamProviderModule;
    if (!resolveStream) throw new Error("rivestream module must expose resolve");

    const recorded: string[] = [];
    const endpointHealth: EndpointHealthPort = {
      // Quarantine nothing: both mirrors are tried in order.
      shouldTry: () => true,
      recordSuccess: () => {},
      recordFailure: (_providerId, endpoint) => {
        recorded.push(endpoint);
      },
    };

    const result = await resolveStream(buildInput(), buildContext(endpointHealth, []));
    expect(result.status).toBe("resolved");
    // `candidate-empty` is not endpoint evidence: a mirror lacking one title
    // must not be quarantined for every other title.
    expect(recorded).not.toContain("deadmirror");
  });

  test("an on-demand fetch does not outlive cancellation", async () => {
    const { resolve: resolveStream } = rivestreamProviderModule;
    if (!resolveStream) throw new Error("rivestream module must expose resolve");

    // Quarantined at prefetch time so the cycle must fetch on demand, then
    // eligible when the cycle reaches it. The first consult per endpoint is
    // the prefetch fan-out (skip it); the second is the cycle itself (try
    // it). Keyed by endpoint, so it holds for any discovery list length —
    // the discovery cache is module-level and shared across tests in file.
    const consulted = new Set<string>();
    const endpointHealth: EndpointHealthPort = {
      shouldTry: (_providerId, endpoint) => {
        if (consulted.has(endpoint)) return true;
        consulted.add(endpoint);
        return false;
      },
      recordSuccess: () => {},
      recordFailure: () => {},
    };

    const fetchedSignals: AbortSignal[] = [];
    const requested: string[] = [];
    const controller = new AbortController();
    const context = {
      providerId: "rivestream",
      now: () => new Date().toISOString(),
      signal: controller.signal,
      fetch: {
        runtime: "direct-http",
        fetch: (async (url: string | URL | Request, init?: RequestInit) => {
          const href = String(url);
          requested.push(href);
          if (href.includes("/api/providers")) {
            return jsonResponse({ data: ["goodmirror"] });
          }
          // Hang until cancelled: proves the request is bound to a signal
          // that observes cancellation instead of the 8s fetch timeout.
          const signal = init?.signal as AbortSignal | undefined;
          if (signal) fetchedSignals.push(signal);
          await new Promise<void>((_, reject) => {
            if (signal?.aborted) {
              reject(new DOMException("Aborted", "AbortError"));
              return;
            }
            signal?.addEventListener(
              "abort",
              () => reject(new DOMException("Aborted", "AbortError")),
              { once: true },
            );
          });
          throw new Error("unreachable");
        }) as NonNullable<ProviderRuntimeContext["fetch"]>["fetch"],
      },
      endpointHealth,
    } as unknown as ProviderRuntimeContext;

    const pending = resolveStream(buildInput(), context);
    await nextTurn();
    controller.abort();
    const result = await pending;

    expect(fetchedSignals.length).toBe(1);
    expect(fetchedSignals[0]?.aborted).toBe(true);
    // Settles via cancellation (promptly, not via the source fetch timeout):
    // the cycle reports cancelled and the terminal trace says so, even
    // though the collected per-attempt failures keep the raw abort cause.
    expect(result.status).toBe("exhausted");
    const messages = (result.trace?.events ?? []).map((event) => event.message ?? "");
    expect(messages.some((message) => message.includes("was cancelled"))).toBe(true);
  });

  test("consecutive scraper timeouts stop the walk instead of opening later services", async () => {
    clearRivestreamCachesForTest();
    const { resolve: resolveStream } = rivestreamProviderModule;
    if (!resolveStream) throw new Error("rivestream module must expose resolve");

    const requested: string[] = [];
    const context: ProviderRuntimeContext = {
      providerId: "rivestream",
      now: () => "2026-11-12T00:00:00.000Z",
      fetch: {
        runtime: "direct-http",
        fetch: async (url) => {
          const href = String(url);
          requested.push(href);
          if (href.includes("/api/providers")) {
            return jsonResponse({ data: ["hung1", "hung2", "hung3", "healthy"] });
          }
          if (href.includes("provider=hung")) {
            throw new DOMException("The operation timed out.", "TimeoutError");
          }
          if (href.endsWith(".m3u8")) {
            return new Response(
              "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\nseg0.ts\n#EXT-X-ENDLIST\n",
              { status: 200 },
            );
          }
          if (!href.includes("/api/")) {
            return new Response(new Uint8Array(2048), { status: 200 });
          }
          return jsonResponse({
            data: [{ url: "https://cdn.example/healthy/1080/index.m3u8", quality: "1080" }],
          });
        },
      },
    };

    const result = await resolveStream(buildInput(), context);
    expect(result.status).toBe("exhausted");
    expect(requested.filter((href) => href.includes("/api/provider?"))).toHaveLength(3);
    expect(requested.some((href) => href.includes("provider=hung1"))).toBe(true);
    expect(requested.some((href) => href.includes("provider=hung3"))).toBe(true);
    expect(requested.some((href) => href.includes("provider=healthy"))).toBe(false);
    expect(
      (result.trace?.events ?? []).some(
        (event) =>
          event.type === "source:failed" && event.attributes?.failureClass === "candidate-timeout",
      ),
    ).toBe(true);
    clearRivestreamCachesForTest();
  });
});

function nextTurn(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}
