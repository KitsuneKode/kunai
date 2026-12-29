import { describe, expect, test } from "bun:test";

import { createInitialState } from "@/domain/session/SessionState";
import {
  buildDiagnosticsInsight,
  formatHealthRowDetail,
  type DiagnosticsHealthRow,
  formatRecommendedActionLabel,
  formatSessionVerdictLabel,
  type RecommendedAction,
} from "@/services/diagnostics/diagnostics-insight";
import type { RuntimeMemorySnapshot } from "@/services/diagnostics/runtime-memory";
import type { PresenceSnapshot } from "@/services/presence/PresenceService";

function baseState() {
  return createInitialState("vidking", "allanime", {
    anime: { audio: "original", subtitle: "en" },
    series: { audio: "original", subtitle: "en" },
    movie: { audio: "original", subtitle: "en" },
  });
}

/**
 * The memory row defaults to the live process. Under the full unit suite that
 * process can sit above the warning line or on swap, which turned a pure
 * verdict test into a host-memory test; a quiet snapshot keeps it about the
 * session.
 */
const quietMemory: RuntimeMemorySnapshot = {
  appRssBytes: 256 * 1024 ** 2,
  appHeapUsedBytes: 64 * 1024 ** 2,
  appHeapTotalBytes: 128 * 1024 ** 2,
  playbackChildRssBytes: 0,
  playbackChildSwapBytes: 0,
  playbackChildCount: 0,
  appSwapBytes: 0,
};

describe("buildDiagnosticsInsight", () => {
  test("healthy session reports healthy verdict and none action", () => {
    const state = {
      ...baseState(),
      playbackStatus: "playing" as const,
      stream: { url: "https://cdn.example/stream.m3u8", headers: {}, timestamp: 0 },
    };
    const insight = buildDiagnosticsInsight({
      state,
      memorySnapshot: quietMemory,
      recentEvents: [
        {
          timestamp: 1,
          level: "info",
          category: "provider",
          operation: "provider.resolve.timeline",
          message: "Provider resolve succeeded",
          context: { status: "succeeded", providerId: "vidking" },
        },
      ],
    });

    expect(insight.sessionVerdict.severity).toBe("healthy");
    expect(formatSessionVerdictLabel(insight.sessionVerdict.severity)).toBe("Healthy");
    expect(insight.sessionVerdict.primaryAction).toBe("none");
    expect(insight.blockingIssues).toHaveLength(0);
    expect(insight.degradedSubsystems).toHaveLength(0);
    expect(insight.healthRows.find((row) => row.subsystem === "playback")?.severity).toBe(
      "healthy",
    );
  });

  test("subtitles disabled by preference do not manufacture a retry action", () => {
    const state = {
      ...baseState(),
      seriesLanguageProfile: { audio: "original" as const, subtitle: "none" as const },
    };
    const insight = buildDiagnosticsInsight({
      state,
      memorySnapshot: quietMemory,
      recentEvents: [],
    });

    const subtitleRow = insight.healthRows.find((row) => row.subsystem === "subtitles");
    expect(subtitleRow?.reason).toBe("turned off in Settings");
    expect(subtitleRow?.recommendedAction).toBe("none");
    expect(insight.sessionVerdict.primaryAction).toBe("none");
    expect(formatHealthRowDetail(subtitleRow!)).not.toContain("Retry");
  });

  test("offline connectivity overrides optimistic playback network samples", () => {
    const state = {
      ...baseState(),
      playbackStatus: "playing" as const,
      stream: { url: "https://cdn.example/stream.m3u8", headers: {}, timestamp: 0 },
    };
    const insight = buildDiagnosticsInsight({
      state,
      networkAvailable: false,
      memorySnapshot: quietMemory,
      recentEvents: [
        {
          timestamp: 1,
          level: "info",
          category: "playback",
          operation: "playback",
          message: "MPV runtime event",
          context: { event: "network-sample", cacheSpeed: 1024 * 1024 },
        },
      ],
    });

    const networkRow = insight.healthRows.find((row) => row.subsystem === "network");
    expect(networkRow?.severity).toBe("blocked");
    expect(networkRow?.reason).toContain("offline");
    expect(networkRow?.reason).not.toContain("HLS active");
  });

  test("an injected memory snapshot drives the memory row", () => {
    const insight = buildDiagnosticsInsight({
      state: baseState(),
      memorySnapshot: { ...quietMemory, appSwapBytes: 1 },
      recentEvents: [],
    });

    expect(insight.healthRows.find((row) => row.subsystem === "memory")?.severity).toBe("degraded");
    expect(insight.degradedSubsystems).toContain("memory");
  });

  test("provider timeout is explainable with fallback-provider action", () => {
    const insight = buildDiagnosticsInsight({
      state: baseState(),
      recentEvents: [
        {
          timestamp: 1,
          level: "error",
          category: "provider",
          operation: "provider.resolve.timeline",
          message: "Provider resolve exhausted",
          providerId: "vidking",
          context: {
            status: "failed",
            failureClass: "timeout",
            primaryFailure: "provider-timeout",
            attempts: 3,
          },
        },
        {
          timestamp: 2,
          level: "error",
          category: "provider",
          operation: "provider.resolve.attempt",
          message: "Provider attempt failed",
          providerId: "vidking",
          context: { phase: "failed", failureCode: "timeout", elapsedMs: 30_000 },
        },
      ],
    });

    expect(insight.sessionVerdict.severity).toMatch(/blocked|recoverable/);
    expect(insight.likelyCause.toLowerCase()).toContain("vidking");
    expect(insight.likelyCause.toLowerCase()).toMatch(/timeout|timed out/);
    expect(insight.recommendedActions).toContain("fallback-provider");
    const providerRow = insight.healthRows.find((row) => row.subsystem === "provider");
    expect(providerRow?.severity).toMatch(/blocked|recoverable/);
    expect(formatHealthRowDetail(providerRow!)).toMatch(/Needs attention|Failed/);
    expect(formatHealthRowDetail(providerRow!)).toMatch(/next source/i);
  });

  test("network stall surfaces recover action", () => {
    const insight = buildDiagnosticsInsight({
      state: { ...baseState(), playbackStatus: "stalled" },
      recentEvents: [
        {
          timestamp: 1,
          level: "warn",
          category: "playback",
          operation: "playback",
          message: "MPV runtime event",
          context: {
            event: "stream-stalled",
            stallKind: "network-read-dead",
            secondsWithoutProgress: 45,
          },
        },
      ],
    });

    expect(insight.degradedSubsystems).toContain("network");
    const networkRow = insight.healthRows.find((row) => row.subsystem === "network");
    expect(networkRow?.severity).toMatch(/degraded|recoverable|blocked/);
    expect(insight.recommendedActions).toContain("recover");
    expect(insight.developerEvidence.networkEvents.length).toBeGreaterThan(0);
  });

  test("cache fallback is degraded not blocked", () => {
    const insight = buildDiagnosticsInsight({
      state: baseState(),
      recentEvents: [
        {
          timestamp: 1,
          level: "warn",
          category: "cache",
          operation: "resolve.refetch.failed.cached-fallback",
          message: "Fresh source unavailable; kept current playable stream",
        },
      ],
    });

    expect(insight.degradedSubsystems).toContain("cache");
    const cacheRow = insight.healthRows.find((row) => row.subsystem === "cache");
    expect(cacheRow?.severity).toBe("degraded");
    expect(formatHealthRowDetail(cacheRow!)).toMatch(/Needs attention/);
    expect(insight.recommendedActions).not.toContain("fallback-provider");
  });

  test("subtitle attach failure is recoverable", () => {
    const insight = buildDiagnosticsInsight({
      state: baseState(),
      recentEvents: [
        {
          timestamp: 1,
          level: "warn",
          category: "subtitle",
          operation: "subtitle.attach.outcome",
          message: "Subtitle attachment failed",
          context: { outcome: "failed", delivery: "wyzie-lookup" },
        },
      ],
    });

    const subtitleRow = insight.healthRows.find((row) => row.subsystem === "subtitles");
    expect(subtitleRow?.severity).toMatch(/degraded|recoverable/);
    expect(insight.currentPlaybackEvidence.subtitleOutcome).toMatch(/failed/i);
  });

  test("download failure recommends retry-download", () => {
    const insight = buildDiagnosticsInsight({
      state: baseState(),
      recentEvents: [],
      downloadSummary: { active: 0, completed: 1, failed: 2 },
    });

    const downloadRow = insight.healthRows.find((row) => row.subsystem === "downloads");
    expect(downloadRow?.severity).toMatch(/degraded|recoverable|blocked/);
    expect(downloadRow?.recommendedAction).toBe("retry-download");
    expect(formatRecommendedActionLabel("retry-download" as RecommendedAction)).toMatch(
      /retry|download/i,
    );
  });

  test("presence failure is degraded with open-settings or recover guidance", () => {
    const presenceSnapshot: PresenceSnapshot = {
      provider: "discord",
      status: "unavailable",
      privacy: "full",
      clientIdSource: "config",
      canConnect: false,
      detail: "Discord IPC unavailable",
    };
    const insight = buildDiagnosticsInsight({
      state: baseState(),
      recentEvents: [
        {
          timestamp: 1,
          level: "warn",
          category: "presence",
          operation: "presence.clear.failed",
          message: "Discord presence did not clear",
        },
      ],
      presenceSnapshot,
    });

    expect(insight.degradedSubsystems).toContain("discord");
    const discordRow = insight.healthRows.find((row) => row.subsystem === "discord");
    expect(discordRow?.severity).toMatch(/degraded|recoverable/);
  });

  test("export summary includes verdict and correlation", () => {
    const insight = buildDiagnosticsInsight({
      state: baseState(),
      recentEvents: [
        {
          timestamp: 1,
          level: "info",
          category: "provider",
          operation: "provider.resolve.timeline",
          message: "ok",
          sessionId: "sess-abc",
          playbackCycleId: "cycle-xyz",
          providerAttemptId: "attempt-123",
        },
      ],
    });

    expect(insight.exportSummary.verdict).toBeDefined();
    expect(insight.exportSummary.correlationSummary).toMatch(/cycle|provider|session/i);
    expect(insight.developerEvidence.correlation.playbackCycleId).toBe("cycle-xyz");
  });
});

describe("formatHealthRowDetail noise reduction", () => {
  // The panel showed "No action needed" on every healthy row and rendered rows
  // whose reason restated their status as "unavailable · unavailable", which
  // buried the lines that actually needed attention.
  const row = (
    label: string,
    reason: string,
    recommendedActionLabel: string,
  ): DiagnosticsHealthRow => ({ label, reason, recommendedActionLabel }) as DiagnosticsHealthRow;

  test("drops the no-action label so a healthy row stays quiet", () => {
    expect(formatHealthRowDetail(row("OK", "Queue idle", "No action needed"))).toBe(
      "OK. Queue idle",
    );
  });

  test("collapses a reason that only restates the label", () => {
    expect(formatHealthRowDetail(row("unavailable", "unavailable", "Open settings"))).toBe(
      "unavailable. Open settings",
    );
  });

  test("keeps a genuine action and a distinct reason", () => {
    expect(formatHealthRowDetail(row("Needs attention", "1 failure", "Retry"))).toBe(
      "Needs attention. 1 failure. Retry",
    );
  });

  test("skips empty segments rather than emitting bare separators", () => {
    expect(formatHealthRowDetail(row("OK", "", "No action needed"))).toBe("OK");
  });
});

test("a startup deadline cancels outstanding lookups without blaming one provider", () => {
  const insight = buildDiagnosticsInsight({
    state: baseState(),
    memorySnapshot: quietMemory,
    recentEvents: [
      {
        timestamp: 2900,
        category: "provider",
        level: "error",
        operation: "provider.resolve.timeline",
        providerId: "miruro",
        message: "No playable stream",
        context: {
          status: "failed",
          attempts: 2,
          attemptTimeline: [
            { providerId: "miruro", status: "aborted" },
            { providerId: "hianime", status: "aborted" },
          ],
        },
      },
      {
        timestamp: 2610,
        category: "playback",
        level: "info",
        operation: "playback.event",
        message: "Playback timed out",
        context: { cause: "provider-timeout", stage: "provider-resolve" },
      },
    ],
  });
  expect(insight.likelyCause).toBe("Playback timed out before the source search finished");
  expect(insight.healthRows.find((row) => row.subsystem === "provider")?.severity).toBe(
    "recoverable",
  );
});
