import { describe, expect, test } from "bun:test";

import {
  computeProviderHealthUpdate,
  nextFailureRate,
  nextObservations,
} from "@/services/playback/provider-health-observation";
import { resolveEffectiveProviderHealth } from "@/services/playback/provider-health-policy";
import type { ProviderHealth } from "@kunai/types";

describe("nextFailureRate", () => {
  test("a first-ever failure is not reported as total failure", () => {
    // The old seed was 1.0, which made one bad night look identical to a
    // permanently dead provider.
    expect(nextFailureRate(undefined, true)).toBeCloseTo(0.3, 5);
  });

  test("a first-ever success is zero", () => {
    expect(nextFailureRate(undefined, false)).toBe(0);
  });

  test("sustained failure climbs toward one without reaching it early", () => {
    let rate = nextFailureRate(undefined, true);
    const seen = [rate];
    for (let i = 0; i < 4; i++) {
      rate = nextFailureRate(rate, true);
      seen.push(rate);
    }
    // Strictly increasing, and still below the degrade threshold after two
    // failures — evidence has to accumulate.
    expect(seen[1]).toBeGreaterThan(seen[0] ?? 0);
    expect(seen[1]).toBeLessThan(0.75);
    expect(rate).toBeGreaterThan(0.75);
    expect(rate).toBeLessThanOrEqual(1);
  });

  test("recovery pulls the rate back down", () => {
    let rate = 0.9;
    for (let i = 0; i < 5; i++) rate = nextFailureRate(rate, false);
    expect(rate).toBeLessThan(0.25);
  });

  test("stays inside [0, 1] even with corrupt stored input", () => {
    expect(nextFailureRate(42, true)).toBeLessThanOrEqual(1);
    expect(nextFailureRate(-13, false)).toBeGreaterThanOrEqual(0);
    expect(nextFailureRate(Number.NaN, true)).toBeCloseTo(0.3, 5);
  });
});

describe("nextObservations", () => {
  test("counts up from absent", () => {
    expect(nextObservations(undefined)).toBe(1);
    expect(nextObservations(4)).toBe(5);
  });

  test("treats corrupt stored input as no history", () => {
    expect(nextObservations(Number.NaN)).toBe(1);
    expect(nextObservations(-3)).toBe(1);
  });
});

describe("computeProviderHealthUpdate", () => {
  const at = "2026-07-28T00:00:00.000Z";

  test("records how many outcomes back the rate", () => {
    const first = computeProviderHealthUpdate(undefined, {
      providerId: "vidlink",
      outcome: "failure",
      at,
    });
    expect(first.observations).toBe(1);
    expect(first.recentFailureRate).toBeCloseTo(0.3, 5);

    const second = computeProviderHealthUpdate(first, {
      providerId: "vidlink",
      outcome: "failure",
      at,
    });
    expect(second.observations).toBe(2);
  });

  test("a single failure no longer reports a total failure rate", () => {
    const update = computeProviderHealthUpdate(undefined, {
      providerId: "vidlink",
      outcome: "failure",
      at,
    });
    // The old seed was 1.0, which is why vidlink read as 100% broken after
    // one bad attempt.
    expect(update.recentFailureRate).toBeLessThan(0.5);
  });

  test("keeps the existing consecutive-failure status thresholds", () => {
    let current = computeProviderHealthUpdate(undefined, {
      providerId: "p",
      outcome: "failure",
      at,
    });
    expect(current.status).toBe("healthy");
    current = computeProviderHealthUpdate(current, { providerId: "p", outcome: "failure", at });
    expect(current.status).toBe("degraded");
    for (let i = 0; i < 3; i++) {
      current = computeProviderHealthUpdate(current, { providerId: "p", outcome: "failure", at });
    }
    expect(current.status).toBe("down");
  });

  test("a success resets consecutive failures and heals status immediately", () => {
    let current = computeProviderHealthUpdate(undefined, {
      providerId: "p",
      outcome: "failure",
      at,
    });
    current = computeProviderHealthUpdate(current, { providerId: "p", outcome: "failure", at });
    expect(current.status).toBe("degraded");

    const healed = computeProviderHealthUpdate(current, {
      providerId: "p",
      outcome: "success",
      at,
    });
    expect(healed.consecutiveFailures).toBe(0);
    expect(healed.status).toBe("healthy");
  });

  test("a stall resets consecutive failures but still counts against the rate", () => {
    // Preserved from the original implementation. The asymmetry is deliberate
    // here only in the sense that changing it is a separate decision.
    const stalled = computeProviderHealthUpdate(undefined, {
      providerId: "p",
      outcome: "stalled",
      at,
    });
    expect(stalled.consecutiveFailures).toBe(0);
    expect(stalled.recentFailureRate).toBeGreaterThan(0);
  });

  test("carries the resolve latency through", () => {
    const update = computeProviderHealthUpdate(undefined, {
      providerId: "p",
      outcome: "success",
      at,
      resolveMs: 1234,
    });
    expect(update.medianResolveMs).toBe(1234);
    expect(update.recentResolveMsSamples).toEqual([1234]);
    expect(update.checkedAt).toBe(at);
  });

  test("aggregates a rolling median so a single spike does not overwrite latency", () => {
    let current = computeProviderHealthUpdate(undefined, {
      providerId: "p",
      outcome: "success",
      at,
      resolveMs: 100,
    });
    current = computeProviderHealthUpdate(current, {
      providerId: "p",
      outcome: "success",
      at,
      resolveMs: 100,
    });
    current = computeProviderHealthUpdate(current, {
      providerId: "p",
      outcome: "timeout",
      at,
      resolveMs: 10_000,
    });
    expect(current.medianResolveMs).toBe(100);
    expect(current.recentResolveMsSamples).toEqual([100, 100, 10_000]);

    // An outcome without resolveMs retains prior median instead of wiping it.
    const noTiming = computeProviderHealthUpdate(current, {
      providerId: "p",
      outcome: "failure",
      at,
    });
    expect(noTiming.medianResolveMs).toBe(100);
    expect(noTiming.recentResolveMsSamples).toEqual([100, 100, 10_000]);
  });

  test("caps rolling resolve samples at 7 entries and seeds from legacy medianResolveMs", () => {
    let current = computeProviderHealthUpdate(
      {
        providerId: "p",
        status: "healthy",
        checkedAt: at,
        medianResolveMs: 500,
      },
      { providerId: "p", outcome: "success", at, resolveMs: 900 },
    );
    expect(current.medianResolveMs).toBe(700);
    for (const ms of [200, 210, 220, 230, 240, 250, 260]) {
      current = computeProviderHealthUpdate(current, {
        providerId: "p",
        outcome: "success",
        at,
        resolveMs: ms,
      });
    }
    expect(current.recentResolveMsSamples).toEqual([200, 210, 220, 230, 240, 250, 260]);
    expect(current.medianResolveMs).toBe(230);
  });
});

test("checks that succeed don't keep old player failures alive", () => {
  const minute = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
  let health: ProviderHealth = {
    providerId: "p",
    status: "healthy",
    checkedAt: minute(1),
    streamSurvivalRate: 0.35,
    streamObservedAt: minute(1),
  };
  const checkAt = (n: number) => {
    health = computeProviderHealthUpdate(health, {
      providerId: "p",
      outcome: "success",
      at: minute(n),
    });
    return resolveEffectiveProviderHealth(health, new Date(minute(n)))?.effectiveStatus;
  };
  expect(checkAt(31)).toBe("degraded");
  expect(health.streamSurvivalRate).toBe(0.35);
  expect(checkAt(61)).toBe("healthy");
  expect(health.streamSurvivalRate).toBeUndefined();
});
