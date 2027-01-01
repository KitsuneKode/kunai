import { describe, expect, test } from "bun:test";

import type {
  EffectiveProviderHealth,
  EffectiveProviderHealthStatus,
} from "@/services/playback/provider-health-policy";
import {
  orderAfterFailedStart,
  orderProviderCandidates,
} from "@/services/playback/provider-ordering";

function health(
  providerId: string,
  effectiveStatus: EffectiveProviderHealthStatus,
  medianResolveMs?: number,
): EffectiveProviderHealth {
  return {
    providerId: providerId,
    stored:
      medianResolveMs === undefined
        ? undefined
        : {
            providerId: providerId,
            status: "healthy",
            checkedAt: "2026-07-28T12:00:00.000Z",
            medianResolveMs,
          },
    effectiveStatus,
    checkedAt: "2026-07-28T12:00:00.000Z",
    consecutiveFailures: 0,
    recentFailureRate: undefined,
    healedByTtl: false,
    streakAgedOut: false,
  };
}

describe("orderProviderCandidates", () => {
  test("configured priority is preserved when health is equal", () => {
    const order = orderProviderCandidates(["c", "a", "b"], {
      a: health("a", "healthy"),
      b: health("b", "healthy"),
      c: health("c", "healthy"),
    });

    // The user's list is authoritative. This must not become a speed sort.
    expect(order).toEqual(["c", "a", "b"]);
  });

  test("degraded providers sink below healthy ones", () => {
    const order = orderProviderCandidates(["slowbut", "fine"], {
      slowbut: health("slowbut", "degraded"),
      fine: health("fine", "healthy"),
    });

    expect(order).toEqual(["fine", "slowbut"]);
  });

  test("latency breaks a tie between equally healthy providers", () => {
    const order = orderProviderCandidates(["slow", "fast"], {
      slow: health("slow", "healthy", 9_000),
      fast: health("fast", "healthy", 800),
    });

    expect(order).toEqual(["fast", "slow"]);
  });

  test("unknown latency never outranks a measured fast provider", () => {
    const order = orderProviderCandidates(["unmeasured", "fast"], {
      unmeasured: health("unmeasured", "healthy"),
      fast: health("fast", "healthy", 500),
    });

    expect(order[0]).toBe("fast");
  });

  test("health outranks latency", () => {
    const order = orderProviderCandidates(["quickbutbroken", "steady"], {
      quickbutbroken: health("quickbutbroken", "degraded", 100),
      steady: health("steady", "healthy", 5_000),
    });

    expect(order).toEqual(["steady", "quickbutbroken"]);
  });

  test("providers with no health entry keep their configured position", () => {
    const order = orderProviderCandidates(["a", "b"], {});
    expect(order).toEqual(["a", "b"]);
  });

  test("an unmeasured provider is not demoted below a degraded one", () => {
    // No data is not evidence of being broken.
    const order = orderProviderCandidates(["broken", "unmeasured"], {
      broken: health("broken", "degraded", 10),
    });

    expect(order).toEqual(["unmeasured", "broken"]);
  });

  test("ordering is stable for equal health and equal latency", () => {
    const order = orderProviderCandidates(["b", "a"], {
      a: health("a", "healthy", 1_000),
      b: health("b", "healthy", 1_000),
    });

    expect(order).toEqual(["b", "a"]);
  });

  test("does not mutate the input list", () => {
    const candidates = ["slow", "fast"];
    orderProviderCandidates(candidates, {
      slow: health("slow", "healthy", 9_000),
      fast: health("fast", "healthy", 100),
    });

    expect(candidates).toEqual(["slow", "fast"]);
  });

  test("demotes providers with live title-specific failures behind clean alternatives", () => {
    const order = orderProviderCandidates(
      ["failed-twice", "failed-once", "degraded-clean", "healthy-clean"],
      {
        "failed-twice": health("failed-twice", "healthy", 100),
        "failed-once": health("failed-once", "healthy", 100),
        "degraded-clean": health("degraded-clean", "degraded", 500),
        "healthy-clean": health("healthy-clean", "healthy", 900),
      },
      {
        "failed-twice": { consecutiveFailures: 2 },
        "failed-once": { consecutiveFailures: 1 },
      },
    );

    expect(order).toEqual(["healthy-clean", "degraded-clean", "failed-once", "failed-twice"]);
  });

  test("orderAfterFailedStart normalizes legacy provider aliases", () => {
    const ids = ["videasy", "other"];
    orderAfterFailedStart(ids, new Set(["vidking"]));
    expect(ids).toEqual(["other", "videasy"]);
  });
});
