import { describe, expect, test } from "bun:test";

import {
  changeSources,
  readSources,
  resetSourceHealth,
  type PhoneSourcesContainer,
} from "@/app/serve/phone-sources";
import { DEFAULT_CONFIG } from "@/services/persistence/ConfigStore";
import type { ProviderHealth } from "@kunai/types";

type RawConfig = ReturnType<PhoneSourcesContainer["config"]["getRaw"]>;

function createSourcesHarness() {
  let raw: RawConfig = {
    ...structuredClone(DEFAULT_CONFIG),
    provider: "alpha",
    providerPriority: ["beta", "gamma"],
    animeProvider: "ani1",
    animeProviderPriority: ["ani2"],
    disabledProviders: [],
  };
  const health = new Map<string, ProviderHealth>();
  const deletedHealth: string[] = [];
  const deletedEndpoints: string[] = [];
  const priorities: unknown[] = [];

  const providers = [
    { metadata: { id: "alpha", name: "Alpha", isAnimeProvider: false, isYoutubeProvider: false } },
    { metadata: { id: "beta", name: "Beta", isAnimeProvider: false, isYoutubeProvider: false } },
    { metadata: { id: "gamma", name: "Gamma", isAnimeProvider: false, isYoutubeProvider: false } },
    { metadata: { id: "ani1", name: "Ani One", isAnimeProvider: true, isYoutubeProvider: false } },
    { metadata: { id: "ani2", name: "Ani Two", isAnimeProvider: true, isYoutubeProvider: false } },
  ];

  const container: PhoneSourcesContainer = {
    config: {
      getRaw: () => raw,
      update: async (patch) => {
        raw = { ...raw, ...patch };
      },
      save: async () => {},
    },
    providerRegistry: {
      getCompatible: () => providers,
      getAllRegistered: () => providers,
      setPriority: (opts) => {
        priorities.push(opts);
      },
    },
    providerHealth: {
      get: (id) => health.get(id),
      deleteMany: (ids) => {
        deletedHealth.push(...ids);
        for (const id of ids) health.delete(id);
        return ids.length;
      },
    },
    endpointHealth: {
      deleteByProvider: (id) => {
        deletedEndpoints.push(id);
        return 1;
      },
    },
  };

  return { container, raw: () => raw, health, deletedHealth, deletedEndpoints, priorities };
}

describe("phone sources management", () => {
  test("reads both lanes in terminal config order with failure status", () => {
    const { container, health } = createSourcesHarness();
    health.set("beta", {
      providerId: "beta",
      status: "down",
      consecutiveFailures: 3,
      checkedAt: new Date().toISOString(),
    });
    const data = readSources(container);
    expect(data.lanes.map((l) => l.lane)).toEqual(["screen", "anime"]);
    expect(data.lanes[0]!.items.map((i) => [i.id, i.default, i.failing])).toEqual([
      ["alpha", true, false],
      ["beta", false, true],
      ["gamma", false, false],
    ]);
    expect(data.lanes[1]!.items.map((i) => [i.id, i.default])).toEqual([
      ["ani1", true],
      ["ani2", false],
    ]);
  });

  test("reorders, sets default, and syncs live registry priority", async () => {
    const { container, raw, priorities } = createSourcesHarness();
    const reordered = await changeSources(container, {
      lane: "screen",
      order: ["gamma", "alpha", "beta"],
    });
    expect(reordered.ok).toBe(true);
    expect(raw().provider).toBe("gamma");
    expect(raw().providerPriority).toEqual(["alpha", "beta"]);
    expect(priorities.length).toBe(1);

    const defaulted = await changeSources(container, {
      lane: "anime",
      defaultId: "ani2",
    });
    expect(defaulted.ok).toBe(true);
    expect(raw().animeProvider).toBe("ani2");
    expect(raw().animeProviderPriority).toEqual(["ani1"]);
  });

  test("toggling off promotes a new default and refuses disabling the last source", async () => {
    const { container, raw } = createSourcesHarness();
    const off1 = await changeSources(container, { lane: "anime", id: "ani1", enabled: false });
    expect(off1.ok).toBe(true);
    expect(raw().disabledProviders).toEqual(["ani1"]);
    expect(raw().animeProvider).toBe("ani2");

    const offLast = await changeSources(container, { lane: "anime", id: "ani2", enabled: false });
    expect(offLast.ok).toBe(false);
    if (!offLast.ok) expect(offLast.error).toContain("at least one");
    expect(raw().disabledProviders).toEqual(["ani1"]);

    const defaultDisabled = await changeSources(container, {
      lane: "anime",
      defaultId: "ani1",
    });
    expect(defaultDisabled.ok).toBe(false);
  });

  test("rejects unknown source ids and invalid payloads", async () => {
    const { container, raw } = createSourcesHarness();
    const before = structuredClone(raw());
    expect((await changeSources(container, { lane: "youtube", order: [] })).ok).toBe(false);
    expect((await changeSources(container, { lane: "screen", order: ["nope"] })).ok).toBe(false);
    expect(
      (await changeSources(container, { lane: "screen", id: "nope", enabled: false })).ok,
    ).toBe(false);
    expect((await changeSources(container, { lane: "screen", defaultId: "ani1" })).ok).toBe(false);
    expect(raw()).toEqual(before);
  });

  test("forgets source failures for a lane or all sources", () => {
    const { container, health, deletedHealth, deletedEndpoints } = createSourcesHarness();
    health.set("beta", {
      providerId: "beta",
      status: "down",
      consecutiveFailures: 3,
      checkedAt: new Date().toISOString(),
    });
    health.set("ani1", {
      providerId: "ani1",
      status: "degraded",
      consecutiveFailures: 2,
      checkedAt: new Date().toISOString(),
    });
    expect(resetSourceHealth(container, { lane: "youtube" })).toBeNull();
    const afterScreen = resetSourceHealth(container, { lane: "screen" });
    expect(afterScreen?.lanes[0]!.items.every((i) => !i.failing)).toBe(true);
    expect(afterScreen?.lanes[1]!.items[0]!.failing).toBe(true);
    expect(deletedHealth).toEqual(["alpha", "beta", "gamma"]);
    expect(deletedEndpoints).toEqual(["alpha", "beta", "gamma"]);

    const afterAll = resetSourceHealth(container, {});
    expect(afterAll?.lanes[1]!.items.every((i) => !i.failing)).toBe(true);
  });
});
