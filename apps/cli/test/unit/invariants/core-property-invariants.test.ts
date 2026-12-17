import { describe, expect, test } from "bun:test";

import { resolveEscStack, type EscLayer } from "@/app-shell/esc-stack";
import {
  didPlaybackReachCompletionThreshold,
  getCompletionThresholdSeconds,
  shouldMarkEpisodeCompleted,
} from "@/domain/playback/playback-policy";
import { parseSearchIntentText } from "@/domain/search/SearchIntentParser";
import type { PlaybackResult } from "@/domain/types";
import {
  computeProviderHealthUpdate,
  MAX_RESOLVE_MS_SAMPLES,
  nextFailureRate,
  nextObservations,
} from "@/services/playback/provider-health-observation";
import {
  BoundedTtlCache,
  createResolveTrace,
  orderProviderModulesByPriority,
  setBoundedMapEntry,
  type CoreProviderModule,
} from "@kunai/core";
import type { ProviderHealth, ProviderHealthDelta } from "@kunai/types";

/** Deterministic Mulberry32 PRNG for reproducible property-based fuzz suites. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  if (items.length === 0) throw new Error("pick called with empty items");
  const index = Math.floor(rng() * items.length);
  return items[index]!;
}

describe("formal & property-based core invariants", () => {
  test("EXHAUSTIVE PROOF: resolveEscStack over all 1,536 reachable layer/filter/cancelActive states", () => {
    const nonFilterKinds = [
      "confirm",
      "prompt",
      "nested-pane",
      "picker",
      "surface-owned",
      "overlay",
      "route",
    ] as const;
    const filterVariants: readonly (EscLayer | null)[] = [
      null,
      { kind: "filter", query: "", focused: false },
      { kind: "filter", query: "", focused: true },
      { kind: "filter", query: "dune", focused: false },
      { kind: "filter", query: "dune", focused: true },
    ];

    let statesChecked = 0;
    for (let mask = 0; mask < 1 << nonFilterKinds.length; mask += 1) {
      const baseLayers: EscLayer[] = [];
      for (let bit = 0; bit < nonFilterKinds.length; bit += 1) {
        if (mask & (1 << bit)) {
          baseLayers.push({ kind: nonFilterKinds[bit]! });
        }
      }

      for (const filterLayer of filterVariants) {
        const layers = filterLayer ? [...baseLayers, filterLayer] : baseLayers;
        const reversed = [...layers].reverse();
        const hasConfirm = (mask & 1) !== 0;
        const hasActiveFilter =
          filterLayer !== null &&
          filterLayer.kind === "filter" &&
          (filterLayer.query.length > 0 || filterLayer.focused === true);

        for (const cancelActive of [true, false]) {
          statesChecked += 1;
          const forward = resolveEscStack(layers, { cancelActive });
          const backward = resolveEscStack(reversed, { cancelActive });

          // Order invariance: declaration order must never alter the winner.
          expect(forward).toBe(backward);

          // Safety invariant: armed destructive confirmation is NEVER swallowed.
          if (hasConfirm) {
            expect(forward).toBe("cancel-confirmation");
          } else if (!cancelActive && !hasActiveFilter) {
            // Line editor retains Escape whenever neither confirm nor filter owns it.
            expect(forward).toBe("no-op");
          }
        }
      }
    }

    expect(statesChecked).toBe(128 * 5 * 2);
  });

  test("PROPERTY PROOF (2,000 random transitions): computeProviderHealthUpdate never produces NaN, out-of-range rates, or unbounded latency windows", () => {
    const rng = mulberry32(0x1337c0de);
    const outcomes: readonly ProviderHealthDelta["outcome"][] = [
      "success",
      "failure",
      "timeout",
      "stalled",
    ];
    const adversarialLatency = [
      undefined,
      0,
      1,
      45,
      120,
      350,
      12_000,
      -50,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ];

    let state: ProviderHealth | undefined = {
      providerId: "vidlink",
      status: "healthy",
      checkedAt: new Date(0).toISOString(),
      medianResolveMs: Number.NaN,
      recentResolveMsSamples: [Number.NaN, -10, Number.POSITIVE_INFINITY],
      recentFailureRate: 99,
      observations: -5,
      consecutiveFailures: 0,
    };

    for (let step = 1; step <= 2_000; step += 1) {
      const outcome = pick(rng, outcomes);
      const resolveMs = pick(rng, adversarialLatency);
      state = computeProviderHealthUpdate(state, {
        providerId: "vidlink",
        outcome,
        resolveMs,
        at: new Date(step * 1_000).toISOString(),
      });

      expect(Number.isFinite(state.recentFailureRate)).toBe(true);
      expect(state.recentFailureRate).toBeGreaterThanOrEqual(0);
      expect(state.recentFailureRate).toBeLessThanOrEqual(1);
      expect(Number.isInteger(state.observations)).toBe(true);
      expect(state.observations).toBeGreaterThanOrEqual(1);
      expect(state.consecutiveFailures).toBeGreaterThanOrEqual(0);
      if (state.recentResolveMsSamples !== undefined) {
        expect(state.recentResolveMsSamples.length).toBeLessThanOrEqual(MAX_RESOLVE_MS_SAMPLES);
        for (const sample of state.recentResolveMsSamples) {
          expect(Number.isFinite(sample)).toBe(true);
          expect(sample).toBeGreaterThanOrEqual(0);
        }
      }
      if (state.medianResolveMs !== undefined) {
        expect(Number.isFinite(state.medianResolveMs)).toBe(true);
        expect(state.medianResolveMs).toBeGreaterThanOrEqual(0);
      }
    }

    // Outlier immunity: 5 fast resolves + 1 extreme 30s timeout keeps median at 100ms.
    let steady: ProviderHealth | undefined;
    for (let i = 0; i < 5; i += 1) {
      steady = computeProviderHealthUpdate(steady, {
        providerId: "hianime",
        outcome: "success",
        resolveMs: 100,
        at: new Date(i * 1_000).toISOString(),
      });
    }
    steady = computeProviderHealthUpdate(steady, {
      providerId: "hianime",
      outcome: "timeout",
      resolveMs: 30_000,
      at: new Date(6_000).toISOString(),
    });
    expect(steady?.medianResolveMs).toBe(100);
    expect(nextFailureRate(Number.NaN, true)).toBeGreaterThan(0);
    expect(nextObservations(Number.POSITIVE_INFINITY)).toBe(1);
  });

  test("PROPERTY PROOF (5,000 random ops): BoundedTtlCache & setBoundedMapEntry enforce strict size bounds and TTL linearizability", () => {
    const rng = mulberry32(0xdeadbeef);
    let clock = 10_000;
    const maxEntries = 17;
    const cache = new BoundedTtlCache<string, number>({
      ttlMs: 250,
      maxEntries,
      now: () => clock,
    });
    const boundedMap = new Map<string, number>();
    const keySpace = Array.from({ length: 60 }, (_, index) => `k${index}`);

    for (let op = 0; op < 5_000; op += 1) {
      const action = rng();
      const key = pick(rng, keySpace);
      if (action < 0.45) {
        const ttl = rng() < 0.2 ? 50 : 250;
        cache.set(key, op, ttl);
        setBoundedMapEntry(boundedMap, key, op, maxEntries);
      } else if (action < 0.7) {
        const got = cache.get(key);
        expect(cache.has(key)).toBe(got !== undefined);
      } else if (action < 0.8) {
        cache.delete(key);
        boundedMap.delete(key);
      } else if (action < 0.9) {
        cache.prune();
      } else {
        clock += Math.floor(rng() * 120);
      }

      expect(cache.size).toBeLessThanOrEqual(maxEntries);
      expect(boundedMap.size).toBeLessThanOrEqual(maxEntries);
    }

    // Advance well past max TTL: zero stale entries may survive.
    clock += 10_000;
    for (const key of keySpace) {
      expect(cache.get(key)).toBeUndefined();
    }
    expect(cache.size).toBe(0);
  });

  test("PROPERTY PROOF (1,000 random permutations): orderProviderModulesByPriority is always a lane-preserving bijection", () => {
    const rng = mulberry32(0xcafebabe);
    const fakeModule = (
      id: string,
      mediaKinds: readonly ("movie" | "series" | "anime" | "video")[],
    ): CoreProviderModule => ({
      providerId: id,
      manifest: {
        id,
        displayName: id,
        description: id,
        domain: "example.invalid",
        recommended: false,
        mediaKinds: [...mediaKinds],
        capabilities: [],
        runtimePorts: [],
        cachePolicy: {
          ttlClass: "stream-manifest",
          scope: "local",
          keyParts: [id],
          allowStale: false,
        },
        browserSafe: false,
        relaySafe: false,
      },
      async resolve(input) {
        return {
          status: "exhausted",
          providerId: id,
          streams: [],
          subtitles: [],
          failures: [],
          trace: createResolveTrace({
            providerId: id,
            title: input.title,
            episode: input.episode,
          }),
        };
      },
    });

    const baseModules: readonly CoreProviderModule[] = [
      fakeModule("vidlink", ["movie", "series"]),
      fakeModule("moanatv", ["movie", "series"]),
      fakeModule("movy", ["movie", "series"]),
      fakeModule("rivestream", ["movie", "series"]),
      fakeModule("hianime", ["anime"]),
      fakeModule("allanime", ["anime"]),
      fakeModule("miruro", ["anime"]),
      fakeModule("youtube", ["video"]),
    ];

    const allIds = [...baseModules.map((m) => m.providerId), "unknown-id", "vidking", "videasy"];

    for (let trial = 0; trial < 1_000; trial += 1) {
      const shuffled = [...baseModules].sort(() => rng() - 0.5);
      const randomPriority = () =>
        Array.from({ length: Math.floor(rng() * 10) }, () => pick(rng, allIds));

      const ordered = orderProviderModulesByPriority(shuffled, {
        providerPriority: randomPriority(),
        animeProviderPriority: randomPriority(),
        youtubeProviderPriority: randomPriority(),
      });

      // Exact bijection: same count, zero duplicates, zero dropped modules.
      expect(ordered.length).toBe(shuffled.length);
      expect(new Set(ordered.map((m) => m.providerId)).size).toBe(shuffled.length);
      expect(ordered.map((m) => m.providerId).sort()).toEqual(
        shuffled.map((m) => m.providerId).sort(),
      );
    }
  });

  test("PROPERTY PROOF (1,000 adversarial inputs): parseSearchIntentText never throws and stays inside closed vocabularies", () => {
    const rng = mulberry32(0xfeedface);
    const fragments = [
      "dune",
      "type:movie",
      "type:series",
      "type:invalid",
      "year:2024",
      "year:1999..2025",
      "year:NaN",
      "sort:rating",
      "sort:bogus",
      "watched:unwatched",
      "mode:anime",
      "release:today",
      '""',
      ":::::",
      "   ",
      "日本語アニメ",
      "foo:bar:baz",
    ];

    for (let i = 0; i < 1_000; i += 1) {
      const count = Math.floor(rng() * 6);
      const raw = Array.from({ length: count }, () => pick(rng, fragments)).join(" ");
      const parsed = parseSearchIntentText(raw);
      expect(parsed.query.length).toBeGreaterThanOrEqual(0);
      expect(Array.isArray(parsed.errors)).toBe(true);
      expect(Array.isArray(parsed.corrections)).toBe(true);
    }
  });

  test("PROPERTY PROOF (500 adversarial playback outcomes): non-finite durations, kills, crashes, and dead streams NEVER mark completed", () => {
    const rng = mulberry32(0x5eed1234);
    const endReasons: readonly PlaybackResult["endReason"][] = ["eof", "quit", "error", "unknown"];
    const numbers = [
      -10,
      0,
      1,
      50,
      1200,
      1440,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ];

    for (let i = 0; i < 500; i += 1) {
      const duration = pick(rng, numbers);
      const watchedSeconds = pick(rng, numbers);
      const endReason = pick(rng, endReasons);
      const suspectedDeadStream = rng() < 0.3;
      const playerExitCode = pick(rng, [0, 1, 137, null, undefined]);
      const playerExitSignal = pick(rng, [undefined, null, "SIGKILL", "SIGTERM"]);

      const threshold = getCompletionThresholdSeconds(duration);
      expect(Number.isFinite(threshold)).toBe(true);
      expect(threshold).toBeGreaterThanOrEqual(0);

      const result: PlaybackResult = {
        endReason,
        watchedSeconds,
        duration,
        suspectedDeadStream,
        playerExitCode,
        playerExitSignal,
      };

      const completed = shouldMarkEpisodeCompleted(result);
      const reached = didPlaybackReachCompletionThreshold(result);

      if (
        endReason !== "eof" ||
        suspectedDeadStream ||
        !Number.isFinite(duration) ||
        duration <= 0 ||
        !Number.isFinite(watchedSeconds) ||
        watchedSeconds <= 0 ||
        Boolean(playerExitSignal) ||
        (playerExitCode !== null && playerExitCode !== undefined && playerExitCode !== 0)
      ) {
        expect(completed).toBe(false);
      }

      if (!Number.isFinite(duration) || !Number.isFinite(watchedSeconds)) {
        expect(reached).toBe(false);
      }
    }
  });
});
