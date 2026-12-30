import { describe, expect, test } from "bun:test";

import { runLiveChecks, type LiveCheckDependencies } from "@/services/update/doctor/live-checks";
import { DEFAULT_CONFIG } from "@kunai/config";
import { createResolveTrace } from "@kunai/core";
import { PROVIDER_ROSTER } from "@kunai/providers/roster";

const modules = await Promise.all(PROVIDER_ROSTER.map((entry) => entry.load()));

const cachePolicy = { ttlClass: "stream-manifest", scope: "local", keyParts: [] } as const;

/** An engine where only the named sources have the video. */
function engineWith(
  working: readonly string[],
  asked: string[] = [],
): LiveCheckDependencies["engine"] {
  return {
    resolve: async (_input, id) => {
      asked.push(id);
      if (!working.includes(id)) throw new Error("no answer");
      return {
        status: "resolved",
        providerId: id,
        streams: [{ id: "one", providerId: id, protocol: "hls", confidence: 1, cachePolicy }],
        subtitles: [],
        trace: createResolveTrace({ title: { id: "one", kind: "movie", title: "One" } }),
        failures: [],
      };
    },
  };
}

function check(overrides: Partial<LiveCheckDependencies> = {}) {
  return runLiveChecks({
    config: DEFAULT_CONFIG,
    modules,
    engine: engineWith([DEFAULT_CONFIG.provider, DEFAULT_CONFIG.animeProvider]),
    filmCatalog: async () => ({}),
    animeCatalog: async () => ({}),
    now: () => 0,
    ...overrides,
  });
}

const down = async (): Promise<object> => {
  throw new Error("down");
};

describe("the live half of kunai doctor", () => {
  test("names the source that had the video", async () => {
    const [catalogs, films, anime] = await check();
    expect(catalogs?.state).toBe("ok");
    expect(films).toMatchObject({ state: "ok", detail: "iMovies found a video in 0.1 s" });
    expect(anime?.detail).toStartWith("Aniclover");
  });

  test("a backup counts when the first source is down", async () => {
    const asked: string[] = [];
    const [, films] = await check({ engine: engineWith(["vidrock"], asked) });
    expect(asked.filter((id) => id === "imovies" || id === "vidrock")).toEqual([
      "imovies",
      "vidrock",
    ]);
    expect(films).toMatchObject({ state: "ok" });
    expect(films?.detail).toStartWith("VidRock");
  });

  test("follows the user's order and skips sources they turned off", async () => {
    const asked: string[] = [];
    await check({
      config: {
        ...DEFAULT_CONFIG,
        provider: "vidlink",
        disabledProviders: [DEFAULT_CONFIG.provider],
      },
      engine: engineWith([], asked),
    });
    expect(asked).toContain("vidlink");
    expect(asked).not.toContain(DEFAULT_CONFIG.provider);
  });

  test("one dead lane points at the Sources page", async () => {
    const [, films, anime] = await check({ engine: engineWith([DEFAULT_CONFIG.provider]) });
    expect(films?.state).toBe("ok");
    expect(anime).toMatchObject({ state: "problem" });
    expect(anime?.fix).toContain("/sources");
  });

  test("says which catalog is silent", async () => {
    const [catalogs] = await check({ filmCatalog: down });
    expect(catalogs).toMatchObject({ state: "problem", detail: "TMDB did not answer" });
  });

  test("nothing answering is one problem, the connection", async () => {
    const checks = await check({ engine: engineWith([]), filmCatalog: down, animeCatalog: down });
    expect(checks.map(({ state }) => state)).toEqual(["problem", "problem", "problem"]);
    expect(checks.flatMap(({ fix }) => fix ?? [])).toEqual([
      "Check your internet connection, then run kunai doctor again.",
    ]);
  });

  test("offline mode asks nobody", async () => {
    const asked: string[] = [];
    const checks = await check({
      config: { ...DEFAULT_CONFIG, offlineMode: true },
      engine: engineWith([], asked),
      filmCatalog: down,
    });
    expect(asked).toEqual([]);
    expect(new Set(checks.map(({ state }) => state))).toEqual(new Set(["skipped"]));
  });
});
