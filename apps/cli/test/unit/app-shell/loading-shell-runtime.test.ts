import { describe, expect, test } from "bun:test";

import {
  getLoadingShellTimerPolicy,
  getProviderResolveWaitPresentation,
  normalizeLoadingIssue,
  shouldShowStallRecoveryPrompt,
  stallRecoveryPromptDetail,
} from "@/app-shell/loading-shell-runtime";
import {
  formatRuntimeMemory,
  parseProcStatus,
  summarizeChildProcessMemory,
} from "@/services/diagnostics/runtime-memory";

describe("loading shell runtime policy", () => {
  test("active playback disables animation and elapsed repaint timers", () => {
    const policy = getLoadingShellTimerPolicy({
      operation: "playing",
      memoryPanelVisible: false,
    });

    expect(policy.animate).toBe(false);
    expect(policy.trackElapsed).toBe(false);
    expect(policy.memoryRefreshMs).toBeNull();
    expect(policy.runtimeHealthRefreshMs).toBeNull();
    expect(policy.freezeWhenOffscreen).toBe(true);
  });

  test("visible memory panel refreshes runtime panels while playback remains otherwise static", () => {
    const policy = getLoadingShellTimerPolicy({
      operation: "playing",
      memoryPanelVisible: true,
      runtimeHealthVisible: true,
    });

    expect(policy.animate).toBe(false);
    expect(policy.trackElapsed).toBe(false);
    expect(policy.memoryRefreshMs).toBe(2_000);
    expect(policy.runtimeHealthRefreshMs).toBe(2_000);
  });

  test("loading keeps short-lived animation and elapsed timers", () => {
    const policy = getLoadingShellTimerPolicy({
      operation: "loading",
      memoryPanelVisible: false,
    });

    expect(policy.animate).toBe(true);
    expect(policy.trackElapsed).toBe(true);
    expect(policy.memoryRefreshMs).toBeNull();
    expect(policy.runtimeHealthRefreshMs).toBeNull();
    expect(policy.freezeWhenOffscreen).toBe(false);
  });

  test("offscreen hint freezes loader reconciliation", () => {
    const policy = getLoadingShellTimerPolicy({
      operation: "loading",
      offscreen: true,
    });

    expect(policy.animate).toBe(true);
    expect(policy.freezeWhenOffscreen).toBe(true);
  });

  test("provider resolve copy becomes honest after a long wait and keeps fallback visible", () => {
    expect(
      getProviderResolveWaitPresentation({
        elapsedSeconds: 8,
        fallbackAvailable: true,
      }),
    ).toEqual({
      message: "Preparing playback…",
      tone: "info",
      footerTask: "Starting playback  ·  Shift+F next source · q / Esc cancel",
    });

    // A structured problem takes priority over elapsed-based degradation.
    // A real CDN timeout arrives as `cause: "provider-timeout"`, not as prose
    // to be pattern-matched.
    expect(
      getProviderResolveWaitPresentation({
        elapsedSeconds: 36,
        fallbackAvailable: true,
        problem: {
          stage: "provider-resolve",
          severity: "recoverable",
          cause: "provider-timeout",
          userMessage: "The provider timed out while resolving the stream.",
          recommendedAction: "refresh",
          secondaryActions: ["try-next-provider", "diagnostics"],
        },
      }),
    ).toEqual({
      message: "This source is slow",
      tone: "warning",
      footerTask: "Starting playback  ·  Shift+F next source · q / Esc cancel",
    });

    // With only prose and no structured problem, the message is shown verbatim
    // rather than being guessed at. Inventing a diagnosis from a string is the
    // defect this contract exists to prevent.
    expect(
      getProviderResolveWaitPresentation({
        elapsedSeconds: 36,
        fallbackAvailable: true,
        latestIssue: "vidking: CDN request timed out",
      }),
    ).toEqual({
      message: "Issue: vidking: CDN request timed out",
      tone: "warning",
      footerTask: "Starting playback  ·  Shift+F next source · q / Esc cancel",
    });

    // Without latestIssue, elapsed >= 20 triggers degradation hint
    expect(
      getProviderResolveWaitPresentation({
        elapsedSeconds: 25,
        fallbackAvailable: true,
      }),
    ).toEqual({
      message: "This source is slow. Still trying.",
      tone: "warning",
      footerTask: "Slow source  ·  o source · Shift+F next source · Esc cancel · d diagnostics",
    });
  });

  test("loading copy ignores informational mpv stats notes", () => {
    expect(normalizeLoadingIssue("Audio track switched in mpv (id 1)")).toBeNull();
    expect(normalizeLoadingIssue("Intro skipped automatically")).toBeNull();
    expect(normalizeLoadingIssue("12s buffering")).toBeNull();
  });

  test("loading copy does not promote subtitle-ready status into an issue", () => {
    expect(normalizeLoadingIssue("subtitle attached")).toBeNull();
    expect(normalizeLoadingIssue("25 subtitle tracks attached")).toBeNull();
    expect(normalizeLoadingIssue("25 alternate subtitle tracks are ready in mpv")).toBeNull();
    expect(normalizeLoadingIssue("1 late subtitle track attached")).toBeNull();
    expect(normalizeLoadingIssue("Primary subtitle attached")).toBeNull();
    expect(
      getProviderResolveWaitPresentation({
        elapsedSeconds: 4,
        latestIssue: "25 subtitle tracks attached",
        stageDetail: "Attaching subtitles",
      }).message,
    ).toBe("Attaching subtitles");
  });

  test("loading copy does not promote provider retry progress into an issue", () => {
    expect(normalizeLoadingIssue("Kunai retries here before it changes source.")).toBeNull();
    expect(
      getProviderResolveWaitPresentation({
        elapsedSeconds: 4,
        latestIssue: "Kunai retries here before it changes source.",
        stageDetail: "Resolving via AllManga",
      }).message,
    ).toBe("Resolving via AllManga");
  });

  test("loading copy treats fallback progress as recovery, not final failure", () => {
    expect(
      normalizeLoadingIssue("VidKing had an issue. Trying Rivestream fallback now."),
    ).toBeNull();
    expect(
      getProviderResolveWaitPresentation({
        elapsedSeconds: 6,
        latestIssue: "VidKing had an issue. Trying Rivestream fallback now.",
        stageDetail: "Trying Rivestream fallback",
      }).message,
    ).toBe("Trying Rivestream fallback");
  });

  test("stall prompt mentions diagnostics only when command actions are available", () => {
    expect(stallRecoveryPromptDetail({ canOpenDiagnostics: true })).toContain("/diagnostics");
    expect(stallRecoveryPromptDetail({ canOpenDiagnostics: false })).not.toContain("/diagnostics");
  });
});

describe("runtime memory reporting", () => {
  test("parses Linux proc status memory fields", () => {
    const parsed = parseProcStatus(`Name:\tmpv
PPid:\t42
VmRSS:\t616180 kB
VmSwap:\t128 kB
`);

    expect(parsed).toEqual({
      name: "mpv",
      ppid: 42,
      rssBytes: 616_180 * 1024,
      swapBytes: 128 * 1024,
    });
  });

  test("summarizes mpv child memory and formats total playback memory", () => {
    const children = summarizeChildProcessMemory(
      [
        { name: "mpv", ppid: 100, rssBytes: 616_180 * 1024, swapBytes: 128 * 1024 },
        { name: "zsh", ppid: 100, rssBytes: 12_000 * 1024, swapBytes: 0 },
        { name: "mpv", ppid: 200, rssBytes: 999_999 * 1024, swapBytes: 0 },
      ],
      { parentPid: 100 },
    );

    expect(children).toEqual({
      rssBytes: 616_180 * 1024,
      swapBytes: 128 * 1024,
      count: 1,
    });

    expect(
      formatRuntimeMemory({
        appRssBytes: 10_260_132 * 1024,
        appHeapUsedBytes: 80 * 1024 * 1024,
        appHeapTotalBytes: 128 * 1024 * 1024,
        playbackChildRssBytes: children.rssBytes,
        playbackChildSwapBytes: children.swapBytes,
        playbackChildCount: children.count,
        appSwapBytes: 7_118_108 * 1024,
      }),
    ).toBe("App 9.8 GiB · mpv 601.7 MiB · total 10.4 GiB · heap 80.0/128.0 MiB · swap 6.8 GiB");
  });
});

describe("shouldShowStallRecoveryPrompt — P0-10 no-escape spinner", () => {
  test("does not show during active playback", () => {
    expect(
      shouldShowStallRecoveryPrompt({
        operation: "playing",
        elapsedSeconds: 30,
        cancellable: false,
        fallbackAvailable: false,
      }),
    ).toBe(false);
  });

  test("does not show before the 20-second slow-source threshold", () => {
    expect(
      shouldShowStallRecoveryPrompt({
        operation: "loading",
        elapsedSeconds: 8,
        cancellable: false,
        fallbackAvailable: false,
      }),
    ).toBe(false);
  });

  test("does not show when the user can cancel — the footer hint is enough", () => {
    expect(
      shouldShowStallRecoveryPrompt({
        operation: "loading",
        elapsedSeconds: 25,
        cancellable: true,
        fallbackAvailable: false,
      }),
    ).toBe(false);
  });

  test("does not show when a fallback is configured — the user has an alternative", () => {
    expect(
      shouldShowStallRecoveryPrompt({
        operation: "loading",
        elapsedSeconds: 25,
        cancellable: false,
        fallbackAvailable: true,
      }),
    ).toBe(false);
  });

  test("shows when stalled ≥ 20s with no fallback and no cancel — the eternal-spinner escape hatch", () => {
    expect(
      shouldShowStallRecoveryPrompt({
        operation: "loading",
        elapsedSeconds: 25,
        cancellable: false,
        fallbackAvailable: false,
      }),
    ).toBe(true);
    expect(
      shouldShowStallRecoveryPrompt({
        operation: "resolving",
        elapsedSeconds: 45,
        cancellable: false,
        fallbackAvailable: false,
      }),
    ).toBe(true);
  });
});

describe("renderStageRail — 4-stage spec", () => {});
