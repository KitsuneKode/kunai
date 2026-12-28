import { describe, expect, test } from "bun:test";

import { loadProductionProviderModules } from "@/container/bootstrap-providers";
import { isAnimeOnlyProviderId } from "@/domain/media/content-kind";
import { RELAY_CAPABLE_PROVIDER_OPTIONS } from "@/domain/provider-relay-settings";
import { createProviderPrioritySnapshot } from "@/services/providers/provider-priority";
import { DEFAULT_CONFIG } from "@kunai/config";

import {
  PROBES as STATUS_SWEEP_PROBES,
  qualifiesForDefaultPlayback,
} from "../../../../../packages/providers/scripts/provider-status-sweep.ts";
import { relayRegistry } from "../../../../relay-server/src/provider-registry";

describe("production provider defaults", () => {
  test("the live provider aggregate covers the production roster without retired adapters", async () => {
    const cliPackage = await Bun.file(new URL("../../../package.json", import.meta.url)).json();
    const rootPackage = await Bun.file(
      new URL("../../../../../package.json", import.meta.url),
    ).json();
    const modules = await loadProductionProviderModules(
      createProviderPrioritySnapshot(DEFAULT_CONFIG),
    );
    const smokeIds = cliPackage.scripts["test:live:providers"]
      .split(" && ")
      .map((step: string) => step.match(/^bun run test:live:([a-z-]+)$/)?.[1]);
    expect(smokeIds.sort()).toEqual(modules.map((module) => module.providerId).sort());
    expect(cliPackage.scripts["test:live:anidb"]).toBeUndefined();
    expect(rootPackage.scripts["test:live:anidb"]).toBeUndefined();
  });

  test("a stored Videasy session token is never offered to a live provider", async () => {
    // Retirement means no production code path may read the legacy session
    // keys: the settings rows are gone, and the bootstrap wires no auth port
    // that answers for the retired family. Source-contract scan — the
    // behavioral half is that nothing live queries `context.auth` at all.
    const source = await Bun.file(
      new URL("../../../src/container/bootstrap-providers.ts", import.meta.url),
    ).text();
    expect(source).not.toContain("videasySessionToken");
    expect(source).not.toContain("KUNAI_VIDEASY_SESSION_TOKEN");
    expect(source).not.toContain("isVideasyFamilyProvider");
  });

  test("retired adapters stay out of the live production roster", async () => {
    const modules = await loadProductionProviderModules(
      createProviderPrioritySnapshot(DEFAULT_CONFIG),
    );
    const ids = modules.map((module) => module.providerId);
    expect(ids).not.toContain("anidb");
    expect(ids).not.toContain("videasy");
  });

  test("every configured lane default is a registered production module", async () => {
    const modules = await loadProductionProviderModules(
      createProviderPrioritySnapshot(DEFAULT_CONFIG),
    );
    const ids = modules.map((module) => module.providerId);

    expect(DEFAULT_CONFIG.provider).toBe("vidrock");
    // The anime lane default must be a provider that answers — search only
    // queries the configured default. AniLight answers from every network
    // vantage; HiAnime stays first fallback (2026-12-17 rotation, revision 16).
    expect(DEFAULT_CONFIG.animeProvider).toBe("hianime");
    expect(ids).toContain(DEFAULT_CONFIG.provider);
    expect(ids).toContain(DEFAULT_CONFIG.animeProvider);
    expect(ids).toContain(DEFAULT_CONFIG.youtubeProvider);
    // Every name in a default priority list must be a live module; ordering an
    // unregistered id is a silent no-op that nothing would ever report.
    for (const id of DEFAULT_CONFIG.animeProviderPriority) expect(ids).toContain(id);
    for (const id of DEFAULT_CONFIG.providerPriority) expect(ids).toContain(id);
  });

  test("the production lane leads and fallback order account for the default attempt budget", async () => {
    // Middle resolve time over the titles each source played on 2026-12-22
    // (revision 19). Sources that failed that day are left out.
    const resolved = [
      { id: "movy", streams: 3, ms: 6_655 },
      { id: "cineruv", streams: 3, ms: 5_615 },
      { id: "vidrock", streams: 6, ms: 4_352 },
      { id: "rivestream", streams: 1, ms: 9_338 },
      { id: "vidlink", streams: 1, ms: 5_240 },
      { id: "modiplay", streams: 1, ms: 5_409 },
      { id: "anilight", streams: 2, ms: 2_142 },
      { id: "anizone", streams: 1, ms: 4_193 },
      { id: "hianime", streams: 1, ms: 5_353 },
      { id: "anidap", streams: 4, ms: 8_618 },
      { id: "kickassanime", streams: 1, ms: 8_139 },
      // 2026-12-26 (revision 23).
      { id: "animegg", streams: 2, ms: 5_615 },
      // Dune reached 32 decoded frames in the revision 24 fallback check.
      { id: "imovies", streams: 1, ms: 5_233 },
    ];
    const qualified = new Set(
      resolved
        .filter(({ streams, ms }) => qualifiesForDefaultPlayback("resolved", streams, ms))
        .map(({ id }) => id),
    );
    const modules = await loadProductionProviderModules(
      createProviderPrioritySnapshot(DEFAULT_CONFIG),
    );
    for (const kind of ["movie", "series", "anime"] as const) {
      const lead = modules.find(({ manifest }) => manifest.mediaKinds.includes(kind));
      expect(qualified.has(lead?.providerId ?? "")).toBe(true);
    }
    // A lead miss falls through to a qualified provider first, in both lanes.
    const movie = modules.filter(({ manifest }) => manifest.mediaKinds.includes("movie"));
    expect(qualified.has(movie[1]?.providerId ?? "")).toBe(true);
    const anime = modules.filter(({ manifest }) => manifest.mediaKinds.includes("anime"));
    const fallbacks = anime.slice(1);
    const firstQualified = fallbacks.findIndex(({ providerId }) => qualified.has(providerId));
    if (firstQualified === -1) {
      // With no qualified fallback, prefer the only one that returned streams.
      const resolvedIds = new Set(resolved.map(({ id }) => id));
      expect(resolvedIds.has(fallbacks[0]?.providerId ?? "")).toBe(true);
    } else {
      expect(firstQualified).toBe(0);
    }
    expect(modules.find(({ manifest }) => manifest.mediaKinds.includes("video"))?.providerId).toBe(
      "youtube",
    );
  });

  test("the production roster is pinned — adding a module fails loudly here", async () => {
    const modules = await loadProductionProviderModules(
      createProviderPrioritySnapshot(DEFAULT_CONFIG),
    );
    // Reverse-parity pin: a provider registered here but absent from coverage
    // lists elsewhere (as happened to hianime in the resolve-gate coverage
    // test) is invisible. Every roster change is a deliberate edit of this list.
    // The allmanga module registers as "allanime" — its historical id, kept
    // so existing configs and cache keys keep resolving.
    expect(modules.map((module) => module.providerId).sort()).toEqual([
      "allanime",
      "anidap",
      "anilight",
      "animegg",
      "animelok",
      "animesalt",
      "anizone",
      "cineruv",
      "cyneva",
      "hianime",
      "imovies",
      "kaizoku",
      "kaizoku-films",
      "kickassanime",
      "koianime",
      "miruro",
      "modiplay",
      "movy",
      "piratexplay",
      "punkflix",
      "rivestream",
      "vidlink",
      "vidrock",
      "vumeto",
      "youtube",
    ]);
  });

  test("the status sweep probes every production module — an unprobed provider is invisible", async () => {
    const modules = await loadProductionProviderModules(
      createProviderPrioritySnapshot(DEFAULT_CONFIG),
    );
    const probed = STATUS_SWEEP_PROBES.map((probe) => probe.id).sort();
    const registered = modules.map((module) => module.providerId).sort();
    // The sweep sat at 8 of 12 probes while vidrock, movy, animegg and
    // kickassanime shipped — the board could not see them. This pin makes a
    // missing probe row a test failure instead of a silent gap.
    expect(probed).toEqual(registered);
  });

  test("the relay settings list covers every production provider that declares relayProfile", async () => {
    const modules = await loadProductionProviderModules(
      createProviderPrioritySnapshot(DEFAULT_CONFIG),
    );
    // A hand-maintained list drifted once: hianime was relay-routed by default
    // yet missing from Settings, so the user had no way to switch it off and
    // the "all relay-capable" summary line lied (#460). Derive the expectation
    // from the roster so a new relay-capable provider fails loudly here.
    // SAFETY: providerId is branded; widen to string for the plain-string comparison list.
    const expected = modules
      .filter((module) => module.manifest.relayProfile !== undefined)
      .map((module) => module.providerId as string)
      .sort();

    // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
    expect(RELAY_CAPABLE_PROVIDER_OPTIONS.map((option) => option.value as string).sort()).toEqual(
      expected,
    );
  });

  test("the deployed relay registers every relay-capable production module", async () => {
    const modules = await loadProductionProviderModules(
      createProviderPrioritySnapshot(DEFAULT_CONFIG),
    );
    const capable = modules.filter((module) => module.manifest.relayProfile !== undefined);
    expect(relayRegistry.providers.map((entry) => entry.providerId).sort()).toEqual(
      capable.map((module) => module.providerId).sort(),
    );
    for (const module of capable) {
      for (const host of module.manifest.relayProfile?.upstreamHosts ?? []) {
        expect(relayRegistry.isHostAllowed(module.providerId, `https://${host}/`, "metadata")).toBe(
          true,
        );
      }
    }
    expect(relayRegistry.get("youtube")).toBeUndefined();
    expect(relayRegistry.isHostAllowed("hianime", "https://foreign.example/", "metadata")).toBe(
      false,
    );
  });

  test("every declared capability has a runtime operation that implements it", async () => {
    const modules = await loadProductionProviderModules(
      createProviderPrioritySnapshot(DEFAULT_CONFIG),
    );
    // Capability names and runtime-operation names are different vocabularies
    // on purpose; this is the map. Capabilities absent from it (multi-source,
    // quality-ranked) describe behavior, not operations, and are exempt.
    const operationForCapability = {
      search: "search",
      "episode-list": "list-episodes",
      "source-resolve": "resolve-stream",
      "subtitle-resolve": "resolve-subtitles",
    } as const;

    for (const module of modules) {
      const operations = new Set(module.manifest.runtimePorts.flatMap((port) => port.operations));
      for (const capability of module.manifest.capabilities) {
        // SAFETY: deliberately partial test stub — the test only exercises the members it defines.
        const operation = operationForCapability[capability as keyof typeof operationForCapability];
        if (!operation) continue;
        expect(
          operations.has(operation),
          `${module.providerId} declares "${capability}" but no runtime port implements "${operation}"`,
        ).toBe(true);
      }
    }
  });

  test("every production source resolver keys the full request identity", async () => {
    const modules = await loadProductionProviderModules(
      createProviderPrioritySnapshot(DEFAULT_CONFIG),
    );
    const preferenceTokens = [
      "audio",
      "subtitle",
      "quality",
      "startup",
      "source",
      "stream",
    ] as const;

    for (const module of modules.filter(({ manifest }) =>
      manifest.capabilities.includes("source-resolve"),
    )) {
      const { keyParts } = module.manifest.cachePolicy;
      expect(keyParts).toContain("provider");
      expect(keyParts).toContain(module.providerId);
      expect(keyParts).toContain("title");
      for (const token of preferenceTokens) {
        expect(keyParts).toContain(token);
      }

      if (module.manifest.mediaKinds.some((kind) => kind !== "video")) {
        expect(keyParts).toContain("episode");
      }
    }
  });
});

describe("anime-only provider ids", () => {
  test("match every production module whose manifest serves only anime", async () => {
    // History stamps a title "anime" from its provider when no AniList/MAL id
    // resolved. A hand list that missed hianime/animegg/kickassanime/anidb
    // mis-stamped those plays "series" — so pin it to the manifests.
    const modules = await loadProductionProviderModules(
      createProviderPrioritySnapshot(DEFAULT_CONFIG),
    );
    const animeOnly = modules
      .filter(
        (module) =>
          module.manifest.mediaKinds.length > 0 &&
          module.manifest.mediaKinds.every((kind) => kind === "anime"),
      )
      .map((module) => module.providerId)
      .sort();

    expect(
      animeOnly.filter((id) => !isAnimeOnlyProviderId(id)),
      "anime-only manifest missing from ANIME_ONLY_PROVIDER_IDS",
    ).toEqual([]);
    expect(
      modules
        .map((module) => module.providerId)
        .filter(isAnimeOnlyProviderId)
        .sort(),
    ).toEqual(animeOnly);
  });
});
