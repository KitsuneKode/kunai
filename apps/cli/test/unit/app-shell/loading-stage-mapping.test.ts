import { describe, expect, test } from "bun:test";

import { getProviderResolveWaitPresentation } from "@/app-shell/loading-shell-runtime";

describe("loading shell 4-stage mapping", () => {});

describe("provider resolve wait presentation", () => {
  test("returns stageDetail when provided", () => {
    const result = getProviderResolveWaitPresentation({
      elapsedSeconds: 5,
      stageDetail: "Resolving direct link…",
    });
    expect(result.message).toBe("Resolving direct link…");
  });

  test("a structured problem takes priority over elapsed degradation", () => {
    const result = getProviderResolveWaitPresentation({
      elapsedSeconds: 36,
      problem: {
        stage: "provider-resolve",
        severity: "recoverable",
        cause: "provider-timeout",
        userMessage: "The provider timed out while resolving the stream.",
        recommendedAction: "refresh",
        secondaryActions: ["try-next-provider", "diagnostics"],
      },
    });
    expect(result.message).toBe("This source is slow");
    expect(result.tone).toBe("warning");
  });

  test("prose without a structured problem is shown verbatim, never diagnosed", () => {
    const result = getProviderResolveWaitPresentation({
      elapsedSeconds: 36,
      latestIssue: "vidking: CDN request timed out",
    });
    expect(result.message).toBe("Issue: vidking: CDN request timed out");
    expect(result.tone).toBe("warning");
  });

  test("elapsed >= 20 without issue identifies a slow source", () => {
    const result = getProviderResolveWaitPresentation({
      elapsedSeconds: 25,
      fallbackAvailable: true,
    });
    expect(result.message).toContain("This source is slow");
    expect(result.tone).toBe("warning");
    expect(result.footerTask).toContain("next source");
  });

  test("elapsed 10-19 shows taking-longer hint", () => {
    const result = getProviderResolveWaitPresentation({
      elapsedSeconds: 15,
    });
    expect(result.message).toBe("Taking longer than expected…");
    expect(result.tone).toBe("info");
  });
});
