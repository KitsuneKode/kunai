import { describe, expect, test } from "bun:test";

import {
  buildLocalPlaybackFailureProblem,
  buildMpvMissingProblem,
  buildOfflineFileUnavailableProblem,
  buildPlayerFailureProblem,
  buildProviderResolveProblem,
} from "@/domain/playback/playback-problem";

describe("playback problem model", () => {
  test("expiration before the first provider result is a timeout, not a missing episode", () => {
    const problem = buildProviderResolveProblem({ attempts: [], startupExpired: true });
    expect(problem.cause).toBe("provider-timeout");
    expect(problem.recommendedAction).toBe("refresh");
  });
  test("reports a local player launch failure without suggesting provider recovery", () => {
    const problem = buildLocalPlaybackFailureProblem();

    expect(problem).toMatchObject({
      stage: "mpv",
      severity: "blocking",
      cause: "local-playback-failed",
      recommendedAction: "diagnostics",
      secondaryActions: ["relaunch"],
    });
    expect(problem.userMessage).toContain("downloaded file");
  });

  test("maps an unplayable downloaded file to a blocking problem that names the remedy", () => {
    const problem = buildOfflineFileUnavailableProblem();

    expect(problem).toMatchObject({
      stage: "stream-open",
      severity: "blocking",
      cause: "offline-file-unavailable",
      recommendedAction: "diagnostics",
      secondaryActions: ["refresh"],
    });
    // The user reached this by launching a title the library still advertises as
    // downloaded, so the copy has to say what to do rather than only what broke.
    expect(problem.userMessage).toContain("integrity check");
  });

  test("maps missing mpv to a blocking playback dependency problem", () => {
    const problem = buildMpvMissingProblem({
      remediationSummary: "Install mpv to enable playback.",
      commands: ["sudo apt install mpv"],
    });

    expect(problem).toMatchObject({
      stage: "mpv",
      severity: "blocking",
      cause: "mpv-missing",
      recommendedAction: "settings",
    });
    expect(problem.userMessage).toContain("apt install mpv");
  });

  test("maps runtime dependency failures to blocking diagnostics", () => {
    const problem = buildProviderResolveProblem({
      attempts: [{ failure: { code: "RUNTIME_MISSING", message: "runtime dependency missing" } }],
      capabilitySnapshot: null,
    });

    expect(problem.cause).toBe("runtime-missing");
    expect(problem.severity).toBe("blocking");
    expect(problem.recommendedAction).toBe("diagnostics");
  });

  test("maps missing yt-dlp to an actionable YouTube setup problem", () => {
    const problem = buildProviderResolveProblem({
      attempts: [
        {
          failure: {
            code: "yt-dlp-missing",
            message: "yt-dlp is required for YouTube playback. Install yt-dlp and retry.",
          },
        },
      ],
      capabilitySnapshot: null,
    });

    expect(problem).toMatchObject({
      cause: "yt-dlp-missing",
      severity: "blocking",
      recommendedAction: "settings",
      secondaryActions: ["diagnostics"],
    });
    expect(problem.userMessage).toContain("needs yt-dlp");
  });

  test("maps player exit to relaunch before provider fallback", () => {
    const problem = buildPlayerFailureProblem("player-exited");

    expect(problem.stage).toBe("mpv");
    expect(problem.recommendedAction).toBe("relaunch");
    expect(problem.secondaryActions).toContain("try-next-provider");
  });

  test("maps missing stream candidates to a blocking no-stream problem", () => {
    const problem = buildProviderResolveProblem({
      attempts: [{ failure: { message: "Direct provider returned no stream candidates" } }],
    });

    expect(problem).toMatchObject({
      cause: "no-stream",
      severity: "blocking",
      userMessage: "No playable stream was found for this episode.",
    });
  });

  test("maps offline provider resolution to a blocking offline problem", () => {
    const problem = buildProviderResolveProblem({
      attempts: [{ failure: { message: "getaddrinfo ENOTFOUND api.example.test" } }],
    });

    expect(problem).toMatchObject({
      cause: "network-offline",
      severity: "blocking",
      recommendedAction: "diagnostics",
      secondaryActions: ["refresh"],
    });
  });

  test("does not offer try-next-provider when every compatible provider already ran", () => {
    const problem = buildProviderResolveProblem({
      attempts: [{ failure: { code: "rate-limited", message: "429 from upstream" } }],
      fallbackAvailable: false,
    });

    expect(problem.cause).toBe("provider-access");
    expect(problem.recommendedAction).not.toBe("try-next-provider");
    expect(problem.secondaryActions).not.toContain("try-next-provider");
  });

  test("does not offer pick-stream when no attempt produced streams", () => {
    const problem = buildProviderResolveProblem({
      attempts: [{ failure: { code: "provider-empty", message: "empty catalog" } }],
      hasStreamCandidates: false,
      fallbackAvailable: true,
    });

    // The stream picker would open on an empty list — the honest next step is
    // the fallback provider, not a picker with nothing in it.
    expect(problem.cause).toBe("no-stream");
    expect(problem.recommendedAction).toBe("try-next-provider");
    expect(problem.secondaryActions).not.toContain("pick-stream");
  });

  test("offers pick-stream when an attempt produced streams the picker can show", () => {
    const problem = buildProviderResolveProblem({
      attempts: [{ failure: { code: "provider-empty", message: "empty catalog" } }],
      hasStreamCandidates: true,
      fallbackAvailable: false,
    });

    expect(problem.recommendedAction).toBe("pick-stream");
  });

  test("names the failing provider in session-guard problems instead of a stale brand", () => {
    const problem = buildProviderResolveProblem({
      attempts: [
        {
          failure: {
            providerId: "rivestream",
            message: "Rivestream requires a valid browser session: session_missing",
          },
        },
      ],
    });

    expect(problem.cause).toBe("provider-session");
    expect(problem.userMessage).toContain("Rivestream");
    expect(problem.userMessage).not.toContain("VidKing");
  });

  test("aborted attempts do not shadow the typed failure that exhausted the chain", () => {
    const problem = buildProviderResolveProblem({
      attempts: [
        { failure: { code: "timeout", message: "videasy timed out after 15000ms" } },
        {}, // aborted mid-flight — no failure attached
      ],
      fallbackAvailable: true,
    });

    expect(problem.cause).toBe("provider-timeout");
  });

  test("a geo-blocked allanime failure suggests the metadata relay", () => {
    // The one production reader of detectGeoBlockedProviderResponse: a blocked
    // provider with a geo-block signature earns a relay hint. Hint only — the
    // relay stays metadata-only, no media route is implied.
    const problem = buildProviderResolveProblem({
      attempts: [
        {
          failure: {
            providerId: "allanime",
            code: "blocked",
            message: "AllAnime API refused: NEED_CAPTCHA",
          },
        },
      ],
    });

    expect(problem.cause).toBe("provider-access");
    expect(problem.userMessage).toContain("your region");
    expect(problem.userMessage).toContain("a relay you run yourself");
  });

  test("AllManga's own captcha failure earns the same relay hint", () => {
    // The adapter classifies NEED_CAPTCHA itself and reports AllMangaCaptchaError,
    // whose message no longer carries the NEED_CAPTCHA token.
    const problem = buildProviderResolveProblem({
      attempts: [
        {
          failure: {
            providerId: "allanime",
            code: "blocked",
            message:
              "AllAnime requires a captcha for stream sources from this network. " +
              "The episode catalog still loads, which is why the episode list looks healthy.",
          },
        },
      ],
    });

    expect(problem.cause).toBe("provider-access");
    expect(problem.userMessage).toContain("a relay you run yourself");
  });

  test("a geo-blocked non-relay provider names the block without suggesting relay", () => {
    const problem = buildProviderResolveProblem({
      attempts: [
        {
          failure: {
            providerId: "miruro",
            code: "blocked",
            message: "upstream challenge: cf-turnstile",
          },
        },
      ],
    });

    expect(problem.cause).toBe("provider-access");
    expect(problem.userMessage).toContain("your region");
    expect(problem.userMessage).not.toContain("a relay you run yourself");
  });

  test("an ordinary blocked failure carries no geo-block hint", () => {
    const problem = buildProviderResolveProblem({
      attempts: [{ failure: { providerId: "vidlink", message: "403 forbidden" } }],
    });

    expect(problem.cause).toBe("provider-access");
    expect(problem.userMessage).not.toContain("your region");
  });
});
