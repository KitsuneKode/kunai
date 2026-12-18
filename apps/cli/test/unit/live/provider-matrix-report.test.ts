import { describe, expect, test } from "bun:test";

import {
  classifyProviderHealth,
  evidenceSatisfiesMatrixMode,
  parseSmokePayload,
  strongestSmokeEvidence,
} from "../../live/provider-matrix-report";

describe("parseSmokePayload", () => {
  test("reads a smoke that printed one JSON payload to stdout", () => {
    const payload = parseSmokePayload('{"ok":true,"provider":"vidlink"}', "");

    expect(payload).toEqual({ ok: true, provider: "vidlink" });
  });

  test("reads the provider payload when a smoke printed several JSON objects", () => {
    // The YouTube smoke prints its provider payload and then one object per
    // supplementary check. Concatenated objects are not a parseable document,
    // so a whole healthy provider used to be reported as a harness failure.
    const stdout = [
      '{"ok":true,"provider":"youtube","streamResolved":true}',
      '{"ok":true,"check":"quality-ladder","maxLadderHeight":2160}',
      '{"ok":true,"check":"type-short-search","resultCount":12}',
    ].join("\n");

    const payload = parseSmokePayload(stdout, "");

    expect(payload).toMatchObject({ ok: true, provider: "youtube", streamResolved: true });
  });

  test("reads a failure payload the smoke wrote to stderr", () => {
    // Early-exit failure paths report through console.error. Parsing stdout
    // alone turned a diagnosed provider failure into "no parseable JSON".
    const stderr = '{"ok":false,"stage":"search","reason":"anidb search returned zero results"}';

    const payload = parseSmokePayload("", stderr);

    expect(payload).toMatchObject({ ok: false, stage: "search" });
  });

  test("skips structured debug logging to reach the failure payload on stderr", () => {
    // Smokes run the container with debug logging, which prints its own JSON
    // to stderr ahead of the payload. Taking the first object found reported a
    // log line as the provider result, losing the reason entirely.
    const stderr = [
      '[2026-09-08T09:27:47.404Z] INFO: Container initialized {"providers":["anidb"],"capabilityIssues":0}',
      '{"ok":false,"stage":"search","reason":"anidb search returned zero results"}',
    ].join("\n");

    expect(parseSmokePayload("", stderr)).toMatchObject({
      ok: false,
      stage: "search",
      reason: "anidb search returned zero results",
    });
  });

  test("prefers the stdout payload when both streams carry JSON", () => {
    const payload = parseSmokePayload(
      '{"ok":true,"provider":"anidb"}',
      '{"ok":false,"log":"noise"}',
    );

    expect(payload).toMatchObject({ ok: true, provider: "anidb" });
  });

  test("ignores non-JSON log lines surrounding the payload", () => {
    const stdout = 'INFO: booted\n{"ok":true,"provider":"miruro"}\nINFO: done';

    expect(parseSmokePayload(stdout, "")).toMatchObject({ ok: true, provider: "miruro" });
  });

  test("returns null when neither stream carries JSON", () => {
    expect(parseSmokePayload("boom", "stack trace")).toBeNull();
  });

  test("an unclosed brace does not hide the payload that follows", () => {
    // A truncated log line that prints `{` plus a later `}` from a real
    // payload makes findBalancedObjectEnd close on the payload's brace.
    // JSON.parse fails on the mixed slice; resuming at end+1 used to skip
    // the payload completely.
    const stdout = 'log { truncated\n{"ok":true,"provider":"youtube"}';

    expect(parseSmokePayload(stdout, "")).toMatchObject({
      ok: true,
      provider: "youtube",
    });
  });

  test("an auxiliary check line is not mistaken for the provider verdict", () => {
    // A smoke can exit early after printing supplementary check lines, leaving
    // its real failure on stderr. Both carry `ok`, so keying on that alone
    // returns the check line and the diagnosis is lost — the same way the
    // matrix used to swallow AniDB's outage.
    const stdout = '{"ok":true,"check":"quality-ladder","maxLadderHeight":2160}';
    const stderr = '{"ok":false,"stage":"search","reason":"anidb fetch HTTP 503"}';

    expect(parseSmokePayload(stdout, stderr)).toMatchObject({
      ok: false,
      stage: "search",
      reason: "anidb fetch HTTP 503",
    });
  });

  test("a check line is still returned when nothing better exists anywhere", () => {
    // Never turn "some evidence" into "no evidence": a harness-failure row is
    // reserved for learning nothing at all.
    const stdout = '{"ok":true,"check":"quality-ladder"}';

    expect(parseSmokePayload(stdout, "")).toMatchObject({ ok: true, check: "quality-ladder" });
  });
});

describe("evidenceSatisfiesMatrixMode", () => {
  test("reachability mode requires positive stream bytes or stronger", () => {
    expect(evidenceSatisfiesMatrixMode("reachability", false)).toBe(true);
    expect(evidenceSatisfiesMatrixMode("playback", false)).toBe(true);
    expect(evidenceSatisfiesMatrixMode("resolve", false)).toBe(false);
    expect(evidenceSatisfiesMatrixMode("none", false)).toBe(false);
  });

  test("playback mode requires mpv decode evidence", () => {
    expect(evidenceSatisfiesMatrixMode("playback", true)).toBe(true);
    expect(evidenceSatisfiesMatrixMode("reachability", true)).toBe(false);
    expect(evidenceSatisfiesMatrixMode("resolve", true)).toBe(false);
    expect(evidenceSatisfiesMatrixMode("none", true)).toBe(false);
  });
});

describe("classifyProviderHealth", () => {
  test("classifies a resolved provider as healthy", () => {
    expect(classifyProviderHealth({ ok: true, failureCodes: [] }, { timedOut: false })).toBe(
      "healthy",
    );
  });

  test("classifies an unparseable smoke as a harness failure", () => {
    expect(
      classifyProviderHealth({ ok: false, failureCodes: [] }, { timedOut: false, harness: true }),
    ).toBe("harness-failure");
  });

  test("classifies a diagnosed provider failure as drift, not a harness failure", () => {
    // A payload that names a reason is provider evidence. Reporting it as a
    // harness failure is what hid the AniDB outage behind "no parseable JSON".
    const result = { ok: false, failureCodes: [], reason: "search returned zero results" };

    expect(classifyProviderHealth(result, { timedOut: false })).toBe("provider-drift");
  });

  test("reads a stage/reason payload as evidence when there is no error field", () => {
    const result = { ok: false, failureCodes: [], reason: "upstream returned HTTP 503" };

    expect(classifyProviderHealth(result, { timedOut: false })).toBe("environment-network");
  });

  test("classifies a matrix deadline as an environment failure", () => {
    expect(classifyProviderHealth({ ok: false, failureCodes: [] }, { timedOut: true })).toBe(
      "environment-network",
    );
  });

  test("classifies an exhausted upstream route as provider drift", () => {
    const result = { ok: false, failureCodes: ["not-found"], error: "no playable source" };

    expect(classifyProviderHealth(result, { timedOut: false })).toBe("provider-drift");
  });

  test("classifies an inconclusive reachability probe as environment evidence", () => {
    const result = { ok: false, failureCodes: [], streamResolved: true, streamReachable: null };

    expect(classifyProviderHealth(result, { timedOut: false })).toBe("environment-network");
  });

  test("does not erase playback failure classification as an inconclusive probe", () => {
    const result = {
      ok: false,
      failureCodes: [],
      streamResolved: true,
      streamReachable: null,
      mpv: { ok: false, exitCode: 2 },
    };

    expect(classifyProviderHealth(result, { timedOut: false })).toBe("provider-drift");
  });

  test("an HTTP 404 outranks generic network wording", () => {
    // Miruro's pipe formats an upstream HTTP answer as "network request failed:
    // HTTP 404". The server answered; calling that an environment failure hides
    // provider route drift.
    const result = {
      ok: false,
      failureCodes: [],
      error: "Miruro pipe network request failed: HTTP 404",
    };

    expect(classifyProviderHealth(result, { timedOut: false })).toBe("provider-drift");
  });

  test("strong network evidence still outranks drift wording", () => {
    const result = {
      ok: false,
      failureCodes: [],
      error: "cloudflare challenge while fetching route HTTP 404",
    };

    expect(classifyProviderHealth(result, { timedOut: false })).toBe("environment-network");
  });

  test("generic network wording without an upstream answer stays environmental", () => {
    const result = { ok: false, failureCodes: [], error: "network request failed" };

    expect(classifyProviderHealth(result, { timedOut: false })).toBe("environment-network");
  });

  test("an episode number is not an HTTP status", () => {
    // "episode 512" used to trip the bare 5xx pattern and file a missing
    // playable route as a network failure instead of provider drift.
    const result = {
      ok: false,
      failureCodes: ["not-found"],
      error: "no playable source for episode 512",
    };

    expect(classifyProviderHealth(result, { timedOut: false })).toBe("provider-drift");
  });
});

describe("strongestSmokeEvidence", () => {
  test("a success flag without a positive decoded frame count is insufficient", () => {
    for (const frames of [0, -1, 0.5, "30", null]) {
      expect(strongestSmokeEvidence({ mpv: { ok: true, frames } })).toBe("none");
    }
    expect(strongestSmokeEvidence({ mpv: { ok: true }, streamReachable: true })).toBe(
      "reachability",
    );
  });

  test("playback outranks reachability only when mpv actually decoded", () => {
    expect(
      strongestSmokeEvidence({
        ok: true,
        mpv: { ok: true, frames: 30 },
        streamReachable: true,
        streamResolved: true,
      }),
    ).toBe("playback");
  });

  test("a failed mpv verdict does not erase the reachability evidence below it", () => {
    expect(
      strongestSmokeEvidence({
        ok: false,
        mpv: { ok: false, reason: "mpv exited with code 2" },
        streamReachable: true,
        streamResolved: true,
      }),
    ).toBe("reachability");
  });

  test("stream resolution without a measured probe is resolve evidence", () => {
    expect(strongestSmokeEvidence({ ok: true, streamResolved: true })).toBe("resolve");
  });

  test("no positive evidence is none", () => {
    expect(strongestSmokeEvidence({ ok: false, streamResolved: false })).toBe("none");
  });
});

describe("playback failure classification", () => {
  test("an mpv verification timeout is environment evidence, not provider drift", () => {
    expect(
      classifyProviderHealth(
        {
          ok: false,
          failureCodes: [],
          mpv: { ok: false, reason: "mpv verify timed out before confirming the frame budget" },
        },
        { timedOut: false },
      ),
    ).toBe("environment-network");
  });
});
