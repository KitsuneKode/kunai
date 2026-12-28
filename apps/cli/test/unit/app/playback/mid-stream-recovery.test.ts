import { describe, expect, test } from "bun:test";

import { createPlaybackSessionState } from "@/app/playback/playback-session-controller";
import { planStartupFailover } from "@/app/playback/playback-source-failover";
import {
  recoveryStartIntent,
  secondsPlayedFrom,
  startAtResumePoint,
  startEpisodeNavigation,
  startFromBeginning,
} from "@/app/playback/playback-start-intent";
import { resolvePlaybackResultDecision } from "@/app/playback/policies/playback-result-policy";
import { showSourceAsked } from "@/app/playback/source-asking-feedback";
import type { PhaseContext } from "@/app/session/Phase";

describe("mid-stream death and multi-hop recovery", () => {
  test("a mid-stream error without file_error still triggers source recovery", () => {
    const decision = resolvePlaybackResultDecision({
      result: {
        watchedSeconds: 612,
        duration: 2400,
        endReason: "error",
        lastReliableProgressSeconds: 612,
        lastNonZeroPositionSeconds: 612,
      },
      controlAction: null,
      session: createPlaybackSessionState({ autoNextEnabled: true }),
    });

    expect(decision.shouldRefreshSource).toBe(true);
    expect(decision.shouldTreatAsInterrupted).toBe(false);
  });

  test("failover keeps hopping to another provider after a prior hop while budget remains", () => {
    expect(
      planStartupFailover({
        sourceIds: ["s1"],
        currentSourceId: "s1",
        triedSourceIds: new Set(["s1"]),
        hasFallbackProvider: true,
        failoverAttempts: 2,
        providerHopUsed: true,
      }),
    ).toEqual({ kind: "fallback-provider" });

    // Still bounded by MAX_AUTO_SOURCE_RECOVER_ATTEMPTS (4).
    expect(
      planStartupFailover({
        sourceIds: ["s1"],
        currentSourceId: "s1",
        triedSourceIds: new Set(["s1"]),
        hasFallbackProvider: true,
        failoverAttempts: 4,
        providerHopUsed: true,
      }),
    ).toEqual({ kind: "give-up" });
  });

  test("a stream that dies at its resume point did not play, so it earns no new retries", () => {
    expect(secondsPlayedFrom(startAtResumePoint(1200), 1200)).toBe(0);
    expect(secondsPlayedFrom(startEpisodeNavigation({ targetResumeSeconds: 1200 }), 1201)).toBe(1);
    expect(secondsPlayedFrom(startEpisodeNavigation({ targetResumeSeconds: 1200 }), 0)).toBe(0);
    expect(secondsPlayedFrom(startAtResumePoint(1200), 1500)).toBe(300);
    expect(secondsPlayedFrom(startFromBeginning(), 45)).toBe(45);
  });

  test("rewinding from a resume point and dying mid-stream resumes at the rewound second", () => {
    // User resumed at 900s, rewound to 300s, and the stream died at 300s.
    // Because playback actually ran past startup, pendingStart is NOT reset to
    // the pre-play 900s intent, so recoveryStartIntent continues at 300s.
    const nextStart = recoveryStartIntent(300, startFromBeginning());
    expect(nextStart).toEqual(startAtResumePoint(300, { suppressResumePrompt: true }));
  });

  test("hedged providers that started but were aborted do not get marked tried before settling", () => {
    const dispatched: Array<{ type: string; providerIds?: readonly string[] }> = [];
    // SAFETY: test stub supplies the exact container fields showSourceAsked reads for these events.
    const context: PhaseContext = {
      container: {
        providerRegistry: {
          get: (id: string) => ({ metadata: { id, name: id } }),
        },
        stateManager: {
          dispatch: (action: { type: string; providerIds?: readonly string[] }) => {
            dispatched.push(action);
          },
        },
      },
    } as never;

    // Provider A and hedged Provider B both start; A wins and B is aborted.
    showSourceAsked(context, {
      type: "provider-attempt-started",
      providerId: "site-a",
      attempt: 1,
      at: new Date().toISOString(),
    });
    showSourceAsked(context, {
      type: "provider-attempt-started",
      providerId: "site-b",
      attempt: 1,
      at: new Date().toISOString(),
    });
    showSourceAsked(context, {
      type: "provider-attempt-succeeded",
      providerId: "site-a",
      attempt: 1,
      at: new Date().toISOString(),
      elapsedMs: 1200,
    });

    const recorded = dispatched
      .filter((a) => a.type === "RECORD_FALLBACK_TRIED_PROVIDERS")
      .flatMap((a) => a.providerIds ?? []);
    expect(recorded).toEqual(["site-a"]);
    expect(recorded).not.toContain("site-b");
  });
});
