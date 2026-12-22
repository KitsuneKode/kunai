import { describe, expect, test } from "bun:test";

import type { ProviderResolveInput, ProviderRuntimeContext } from "@kunai/types";

import { resolveMultiSourceProvider } from "../src/shared/multi-source-resolver";

function createContext(): ProviderRuntimeContext {
  return {
    providerId: "vidbolt",
    now: () => "2026-12-22T00:00:00.000Z",
    fetch: {
      runtime: "direct-http",
      fetch: async () => new Response("ok"),
    },
  };
}

function createInput(): ProviderResolveInput {
  return {
    mediaKind: "movie",
    intent: "play",
    title: {
      id: "tmdb:550",
      kind: "movie",
      title: "Fight Club",
      externalIds: { tmdbId: "550" },
    },
    allowedRuntimes: ["direct-http"],
    qualityPreference: "best",
    startupPriority: "balanced",
  };
}

describe("resolveMultiSourceProvider", () => {
  test("classifies AbortError and TimeoutError as timeout instead of network-error", async () => {
    for (const err of [
      new DOMException("The operation was aborted.", "AbortError"),
      new DOMException("Deadline reached.", "TimeoutError"),
    ]) {
      const result = await resolveMultiSourceProvider({
        providerId: "vidbolt",
        label: "VidBolt",
        input: createInput(),
        context: createContext(),
        supportedMediaKinds: ["movie", "series"],
        unsupportedMessage: "unsupported",
        fetchPayload: async () => {
          throw err;
        },
      });
      expect(result.status).toBe("exhausted");
      expect(result.failures.at(-1)?.code).toBe("timeout");
    }
  });
});
