import { describe, expect, spyOn, test } from "bun:test";

import { providerCycleCandidateTimeoutMs } from "@kunai/core";
import type { ProviderRuntimeContext } from "@kunai/types";

import { ALLMANGA_CANDIDATE_TIMEOUT_MS } from "../src/allmanga/direct";
import {
  RIVESTREAM_CANDIDATE_TIMEOUT_MS,
  RIVESTREAM_RESOLVE_GATE_TIMEOUT_MS,
} from "../src/rivestream/direct";
import { resolveGateBudgetMs } from "../src/shared/resolve-gate";
import { STREAM_HEALTH_DEFAULTS } from "../src/shared/stream-health";

/**
 * A resolve gate that cannot finish is worse than no gate.
 *
 * An HLS gate is three sequential round trips — master playlist, variant
 * playlist, first segment. Measured against a live dead mirror on 2026-09-08
 * those totalled 2.1-2.9s. A probe cut short reports `timeout`, and
 * `isStreamReachableForResolve` deliberately treats a timeout as "not proven
 * dead" so a slow CDN is not mistaken for a broken one — which means an
 * under-budgeted gate does not fail loudly, it silently passes dead streams,
 * and it does so intermittently.
 *
 * Rivestream demonstrated exactly that at the old 3s default: the same
 * candidate was rejected on one run and accepted on the next.
 */
const OBSERVED_THREE_HOP_PROBE_MS = 2_900;

describe("resolve gate budgets", () => {
  test("the shared gate outlasts a three-hop HLS probe with headroom", () => {
    // Headroom, not a hair over: the old 3s default cleared the measured 2.9s
    // by 100ms and still flipped its verdict between consecutive runs. Anything
    // this close to the observed cost is a coin toss on a slower link.
    expect(STREAM_HEALTH_DEFAULTS.resolveGateTimeoutMs).toBeGreaterThanOrEqual(
      OBSERVED_THREE_HOP_PROBE_MS * 2,
    );
  });

  test("there is one gate budget, not a per-provider copy to drift", () => {
    // Videasy used to carry its own 2.5s budget — tighter than the shared
    // default and tighter than a probe can complete in.
    expect(STREAM_HEALTH_DEFAULTS).not.toHaveProperty("vidkingResolveGateTimeoutMs");
  });

  test.each([
    ["rivestream", RIVESTREAM_RESOLVE_GATE_TIMEOUT_MS, RIVESTREAM_CANDIDATE_TIMEOUT_MS],
    ["allmanga", STREAM_HEALTH_DEFAULTS.resolveGateTimeoutMs, ALLMANGA_CANDIDATE_TIMEOUT_MS],
  ])("%s's gate fits inside its candidate timeout", (_provider, gateMs, candidateMs) => {
    // A gate that cannot finish inside its own candidate's budget is cut short,
    // reports `timeout`, and is let through — so an under-sized candidate
    // timeout silently disables the gate rather than failing loudly.
    expect(gateMs).toBeLessThan(candidateMs);
  });

  test("the preflight budget stays lenient and separate", () => {
    // Preflight is the last-chance check before mpv and is deliberately
    // permissive; it is not a cycling decision, so it does not need the
    // headroom a resolve gate does.
    expect(STREAM_HEALTH_DEFAULTS.preflightTimeoutMs).toBeGreaterThan(0);
  });

  test.each(["fast", "balanced", "quality-first"] as const)(
    "the gate still fits after the attempt budget clamps the candidate on %s",
    (startupPriority) => {
      // `providerCycleCandidateTimeoutMs` caps a provider's chosen candidate
      // timeout at 80% of the attempt budget, and on `fast` that is 4.8s — below
      // the 6s gate. A gate sized against the provider's *unclamped* number is
      // cut short by its own candidate on the fastest profile, which is the
      // regime most likely to be in use.
      for (const preferred of [RIVESTREAM_CANDIDATE_TIMEOUT_MS, ALLMANGA_CANDIDATE_TIMEOUT_MS]) {
        const candidateMs = providerCycleCandidateTimeoutMs(startupPriority, preferred);
        expect(resolveGateBudgetMs(candidateMs)).toBeLessThan(candidateMs);
      }
    },
  );

  test("the gate never grows past the shared budget, however long the candidate is", () => {
    expect(resolveGateBudgetMs(60_000)).toBe(STREAM_HEALTH_DEFAULTS.resolveGateTimeoutMs);
  });

  test.each(["fast", "balanced", "quality-first"] as const)(
    "a candidate can afford two gate probes on %s",
    (startupPriority) => {
      // `runStreamHealthCheck` probes again when the first attempt reached no
      // verdict. Sizing the budget for a single probe lets the retry run past
      // the candidate timeout, which aborts the candidate while the gate is
      // still deciding — the candidate is then reported dead on a verdict
      // nobody ever reached.
      for (const preferred of [RIVESTREAM_CANDIDATE_TIMEOUT_MS, ALLMANGA_CANDIDATE_TIMEOUT_MS]) {
        const candidateMs = providerCycleCandidateTimeoutMs(startupPriority, preferred);
        expect(resolveGateBudgetMs(candidateMs) * 2).toBeLessThan(candidateMs);
      }
    },
  );

  test("a candidate too small for any probe still yields a positive budget", () => {
    // Better a short probe than a negative timeout that throws or never fires.
    expect(resolveGateBudgetMs(200)).toBeGreaterThan(0);
  });
});

describe("resolve gate retry budget", () => {
  test("the second strict probe gets the same planned timeout, not a floor", async () => {
    const { verifyCandidateStream } = await import("../src/shared/resolve-gate");
    const recorded: number[] = [];
    const spy = spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => {
      recorded.push(ms);
      return new AbortController().signal;
    });
    try {
      const context: ProviderRuntimeContext = {
        now: () => new Date().toISOString(),
        fetch: {
          runtime: "direct-http",
          fetch: async () => new Response("busy", { status: 500 }),
        },
      };
      const verdict = await verifyCandidateStream({
        stream: { url: "https://cdn.example/movie.mp4", headers: {} },
        context,
        requireVerifiedMedia: true,
        timeoutMs: resolveGateBudgetMs(2_200),
      });
      expect(recorded).toEqual([850, 850]);
      // Strict mode: a non-definitive 500 is not positive media evidence.
      expect(verdict).toMatchObject({ accepted: false });
    } finally {
      spy.mockRestore();
    }
  });
});
