import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { ProviderCachePort, ProviderRuntimeContext } from "@kunai/types";

import {
  buildRivestreamCycleCandidates,
  clearRivestreamCachesForTest,
  demoteRivestreamDeadBackends,
  isRivestreamDemotedBackend,
  RIVESTREAM_DEMOTED_BACKENDS,
  RIVESTREAM_STATIC_PROVIDER_SERVICES,
  rivestreamProviderModule,
} from "../src/rivestream/direct";

// Discovery order from the 2026-10-14 Breaking Bad smoke. primevids returned
// sources again on 2026-11-12, so it keeps its discovery slot. savannah,
// prometheus, quasar, and solstice stay demoted.
const LIVE_SERVICES = [
  "apogee",
  "vanguard",
  "mirage",
  "velocity",
  "ignite",
  "tampa",
  "meridian",
  "savannah",
  "prometheus",
  "quasar",
  "solstice",
  "primevids",
  "citadel",
  "apollo",
  "asiacloud",
];

describe("rivestream dead-backend prune", () => {
  test("demoted backends trail the walk in discovery order", () => {
    expect(demoteRivestreamDeadBackends(LIVE_SERVICES)).toEqual([
      "apogee",
      "vanguard",
      "mirage",
      "velocity",
      "ignite",
      "tampa",
      "meridian",
      "primevids",
      "citadel",
      "apollo",
      "asiacloud",
      "savannah",
      "prometheus",
      "quasar",
      "solstice",
    ]);
  });

  test("nothing is dropped — a recovered mirror still resolves as last resort", () => {
    const demoted = demoteRivestreamDeadBackends(LIVE_SERVICES);
    expect([...demoted].sort()).toEqual([...LIVE_SERVICES].sort());
  });

  test("a list with no dead backends keeps its order", () => {
    const healthy = ["citadel", "apollo", "asiacloud"];
    expect(demoteRivestreamDeadBackends(healthy)).toEqual(healthy);
  });

  test("empty stays empty", () => {
    expect(demoteRivestreamDeadBackends([])).toEqual([]);
  });

  test("matching is case-insensitive; discovery casing is upstream-controlled", () => {
    expect(isRivestreamDemotedBackend("Prometheus")).toBe(true);
    expect(isRivestreamDemotedBackend("CITADEL")).toBe(false);
    expect(demoteRivestreamDeadBackends(["citadel", "Prometheus"])).toEqual([
      "citadel",
      "Prometheus",
    ]);
  });

  test("an explicitly pinned demoted source still outranks the order", () => {
    const providers = demoteRivestreamDeadBackends(["citadel", "prometheus"]);
    const pinned = buildRivestreamCycleCandidates(providers, undefined, undefined).find(
      (candidate) => candidate.serverId === "prometheus",
    );
    const order = [...buildRivestreamCycleCandidates(providers, pinned?.sourceId, undefined)]
      .sort((a, b) => a.priority - b.priority)
      .map((candidate) => String(candidate.serverId));
    expect(order[0]).toBe("prometheus");
  });

  test("the static fallback carries no demoted backend", () => {
    for (const service of RIVESTREAM_STATIC_PROVIDER_SERVICES) {
      expect(RIVESTREAM_DEMOTED_BACKENDS.has(service.toLowerCase())).toBe(false);
    }
    // The working fallback the prune must not remove.
    expect(RIVESTREAM_STATIC_PROVIDER_SERVICES).toContain("citadel");
  });
});

describe("rivestream demoted-backend prefetch", () => {
  function jsonResponse(body: unknown): Response {
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  beforeEach(() => {
    clearRivestreamCachesForTest();
  });
  afterEach(() => {
    clearRivestreamCachesForTest();
  });

  test("a working mirror ahead of demoted backends costs them zero requests", async () => {
    const requestedServices: string[] = [];
    const context: ProviderRuntimeContext = {
      now: () => "2026-10-14T00:00:00.000Z",
      signal: AbortSignal.timeout(30_000),
      emit: () => {},
      fetch: {
        runtime: "direct-http",
        fetch: async (input) => {
          const url = String(input);
          if (url.includes("/api/providers")) {
            return jsonResponse({ data: ["citadel", "savannah", "prometheus"] });
          }
          if (url.includes("/api/provider?")) {
            requestedServices.push(new URL(url).searchParams.get("provider") ?? "");
            if (url.includes("provider=citadel")) {
              return jsonResponse({
                data: {
                  sources: [{ url: "https://cdn.example/video.mp4", quality: "1080" }],
                  captions: [],
                },
              });
            }
            return jsonResponse({ data: { sources: [], captions: [] } });
          }
          return new Response("ok", { status: 200 });
        },
      },
    };

    const resolve = rivestreamProviderModule.resolve;
    if (!resolve) throw new Error("rivestream module must expose resolve");
    const result = await resolve(
      {
        title: { id: "1396", tmdbId: "1396", kind: "series", title: "Breaking Bad" },
        episode: { season: 1, episode: 1 },
        mediaKind: "series",
        startupPriority: "balanced",
        intent: "play",
        allowedRuntimes: ["direct-http"],
      },
      context,
    );

    expect(result.status).toBe("resolved");
    // Citadel is prefetched and wins; the demoted mirrors behind it are never
    // fetched — not by prefetch, and not by the cycle, which stops at success.
    expect(requestedServices).toEqual(["citadel"]);
    expect(
      (result.trace.events ?? []).some((event) =>
        event.message.includes("Demoted dead backends trail the cycle"),
      ),
    ).toBe(true);
  });

  test("promotes fast citadel and nomis ahead of kaizo and persists discovered services in context.cache", async () => {
    const requestedServices: string[] = [];
    let discoveryCalls = 0;
    const store = new Map<string, string>();
    const cache: ProviderCachePort = {
      read: async (ns, key) => {
        const raw = store.get(`${ns}:${key}`);
        return raw ? JSON.parse(raw) : null;
      },
      write: async (ns, key, value) => {
        store.set(`${ns}:${key}`, JSON.stringify(value));
      },
    };
    const makeContext = (): ProviderRuntimeContext => ({
      now: () => "2026-12-29T00:00:00.000Z",
      signal: AbortSignal.timeout(30_000),
      emit: () => {},
      cache,
      fetch: {
        runtime: "direct-http",
        fetch: async (input) => {
          const url = String(input);
          if (url.includes("/api/providers")) {
            discoveryCalls += 1;
            return jsonResponse({ data: ["kaizo", "fortress", "citadel", "nomis"] });
          }
          if (url.includes("/api/provider?")) {
            const name = new URL(url).searchParams.get("provider") ?? "";
            requestedServices.push(name);
            if (name === "nomis") {
              return jsonResponse({
                data: {
                  sources: [{ url: "https://cdn.example/video.mp4", quality: "1080" }],
                  captions: [],
                },
              });
            }
            return jsonResponse({ data: { sources: [], captions: [] } });
          }
          return new Response("ok", { status: 200 });
        },
      },
    });

    const input = {
      title: { id: "582", tmdbId: "582", kind: "movie" as const, title: "The Lives of Others" },
      mediaKind: "movie" as const,
      startupPriority: "balanced" as const,
      intent: "play" as const,
      allowedRuntimes: ["direct-http" as const],
    };

    const first = await rivestreamProviderModule.resolve(input, makeContext());
    expect(first.status).toBe("resolved");
    // citadel and nomis ran before kaizo (and slow fortress was demoted).
    expect(requestedServices).toEqual(["citadel", "nomis"]);
    expect(discoveryCalls).toBe(1);

    // Clearing in-memory cache still reuses context.cache without re-fetching /api/providers.
    clearRivestreamCachesForTest();
    const second = await rivestreamProviderModule.resolve(input, makeContext());
    expect(second.status).toBe("resolved");
    expect(discoveryCalls).toBe(1);
  });
});
