import { describe, expect, test } from "bun:test";

import {
  resolveProviderPickerStatus,
  type ProviderPickerEvidence,
} from "@/app-shell/provider-picker-status";
import { resolveEffectiveProviderHealth } from "@/services/playback/provider-health-policy";
import type { ProviderHealth } from "@kunai/types";

const NOW = new Date("2026-11-27T12:00:00.000Z");

function minutesAgo(minutes: number): string {
  return new Date(NOW.getTime() - minutes * 60_000).toISOString();
}

function stored(
  status: ProviderHealth["status"],
  checkedAt: string,
  consecutiveFailures = 0,
  extra: Partial<ProviderHealth> = {},
): ProviderHealth {
  return { providerId: "vidlink", status, checkedAt, consecutiveFailures, ...extra };
}

function statusOf(evidence: Partial<ProviderPickerEvidence> & { stored?: ProviderHealth }) {
  const { stored: record, ...rest } = evidence;
  return resolveProviderPickerStatus(
    {
      health: resolveEffectiveProviderHealth(record, NOW),
      isCurrentProvider: false,
      ...rest,
    },
    NOW,
  );
}

const KNOWN_ISSUE = { since: "2026-11-27", summary: "every resolve times out" };

describe("provider picker status · unchecked", () => {
  test("a provider with no record says so instead of looking healthy", () => {
    const status = statusOf({});
    expect(status.tone).toBe("neutral");
    expect(status.badge).toBe("not tried yet");
    expect(status.explanation).toContain("not used this one yet");
  });

  test("a failure that aged out of fallback's way is not a success", () => {
    const status = statusOf({ stored: stored("down", minutesAgo(9 * 60), 6) });
    expect(status.tone).toBe("neutral");
    expect(status.badge).toBe("failed 9h ago");
    expect(status.badge).not.toContain("healthy");
    expect(status.explanation).toContain("long enough ago to try again");
  });

  test("a corrupt timestamp is no evidence either way", () => {
    const status = statusOf({ stored: stored("down", "not-a-date", 7) });
    expect(status.tone).toBe("neutral");
    expect(status.badge).toBe("not tried yet");
  });

  test("one stale failure does not stain the row and does not lie about success", () => {
    // A single failure 14h old: the picker must neither keep the warning
    // (the degraded status two failures would produce heals in one hour) nor
    // fall through to "healthy · last worked", which never happened.
    const status = statusOf({ stored: stored("healthy", minutesAgo(14 * 60), 1) });
    expect(status.tone).toBe("neutral");
    expect(status.badge).toBe("failed 14h ago");
    expect(status.explanation).toContain("long enough ago to try again");
    expect(status.explanation).not.toContain("Last worked");
  });

  test("one fresh failure still warns within the evidence horizon", () => {
    const status = statusOf({ stored: stored("healthy", minutesAgo(30), 1) });
    expect(status.tone).toBe("warning");
    expect(status.badge).toContain("failing");
  });

  test("a genuine success keeps the healthy reading even when old", () => {
    const status = statusOf({ stored: stored("healthy", minutesAgo(14 * 60), 0) });
    expect(status.tone).toBe("success");
    expect(status.badge).toContain("worked");
  });
});

describe("provider picker status · healthy", () => {
  test("a clean last resolve reads healthy, with its age", () => {
    const status = statusOf({ stored: stored("healthy", minutesAgo(6)) });
    expect(status.tone).toBe("success");
    expect(status.badge).toBe("worked 6m ago");
    expect(status.reason).toBeUndefined();
  });

  test("a healthy provider keeps its verdict and names its quarantined endpoints", () => {
    const status = statusOf({ stored: stored("healthy", minutesAgo(6)), quarantinedEndpoints: 2 });
    expect(status.tone).toBe("success");
    expect(status.reason).toBe("2 servers resting after failing");
    expect(status.explanation).toContain("2 servers resting after failing");
  });

  test("a local success outranks the manifest's dated claim", () => {
    const status = statusOf({ stored: stored("healthy", minutesAgo(6)), knownIssue: KNOWN_ISSUE });
    expect(status.badge).toBe("worked 6m ago");
    expect(status.explanation).not.toContain("Known problem");
  });
});

describe("provider picker status · failing and quarantined", () => {
  test("one failure under the degraded threshold is not reported as healthy", () => {
    // The store keeps status "healthy" until the second failure in a row.
    const status = statusOf({ stored: stored("healthy", minutesAgo(6), 1) });
    expect(status.tone).toBe("warning");
    expect(status.badge).toBe("failing, 6m ago");
    expect(status.explanation).toBe(
      "The last try failed 6m ago. Kunai still tries it when others fail",
    );
  });

  test("degraded names the streak and that fallback still uses it", () => {
    const status = statusOf({ stored: stored("degraded", minutesAgo(5), 3) });
    expect(status.tone).toBe("warning");
    expect(status.badge).toBe("unreliable, 5m ago");
    expect(status.explanation).toBe(
      "Failed 3 times, last tried 5m ago. Kunai still tries it when others fail",
    );
  });

  test("a sustained failure rate degrades a provider whose last resolve worked", () => {
    const status = statusOf({
      stored: stored("healthy", minutesAgo(5), 0, { recentFailureRate: 0.9, observations: 8 }),
    });
    expect(status.tone).toBe("warning");
    expect(status.badge).toBe("unreliable, 5m ago");
    expect(status.explanation).toContain("Fails more often than it works, last tried 5m ago");
  });

  test("down reads down, says it is skipped, and stays selectable", () => {
    const status = statusOf({ stored: stored("down", minutesAgo(12), 5) });
    expect(status.tone).toBe("error");
    expect(status.badge).toBe("not working, 12m ago");
    expect(status.reason).toBe("skipped until it works again");
    expect(status.explanation).toBe(
      "Failed 5 times, last tried 12m ago. Kunai skips it until it works again. You can still try it",
    );
  });

  test("the provider in use never claims it was skipped", () => {
    const status = statusOf({ stored: stored("down", minutesAgo(12), 5), isCurrentProvider: true });
    expect(status.compactBadge).toBe("down");
    expect(status.reason).toBeUndefined();
    expect(status.explanation).not.toContain("skips it");
    expect(status.explanation).toContain("It is in use now");
  });

  test("a failure on the title in hand outranks a healthy global record", () => {
    const status = statusOf({
      stored: stored("healthy", minutesAgo(30)),
      titleFailure: { consecutiveFailures: 2, errorClass: "timeout" },
    });
    expect(status.tone).toBe("warning");
    expect(status.badge).toBe("failing on this title");
    expect(status.reason).toBe("timeout on this title");
    expect(status.explanation).toBe(
      "Failed 2 times on this title (timeout). Other titles worked 30m ago",
    );
  });

  test("quarantine alone is evidence, even with no global record", () => {
    const status = statusOf({ quarantinedEndpoints: 1 });
    expect(status.tone).toBe("warning");
    expect(status.badge).toBe("1 server resting after failing");
    expect(status.compactBadge).toBe("resting");
  });
});

describe("provider picker status · manifest known issue", () => {
  test("with no local evidence the dated claim is shown, as a claim", () => {
    const status = statusOf({ knownIssue: KNOWN_ISSUE });
    expect(status.tone).toBe("error");
    expect(status.badge).toBe("known problem");
    expect(status.reason).toBe("every resolve times out");
    expect(status.explanation).toContain("Not tried on this computer");
    expect(status.explanation).toContain("You can still try it");
  });

  test("an aged-out local failure does not clear it", () => {
    const status = statusOf({
      stored: stored("down", minutesAgo(9 * 60), 6),
      knownIssue: KNOWN_ISSUE,
    });
    expect(status.badge).toBe("known problem");
    expect(status.explanation).toContain("The last try failed 9h ago");
  });

  test("a failure on the title in hand is this device's evidence for the claim", () => {
    const status = statusOf({ knownIssue: KNOWN_ISSUE, titleFailure: { consecutiveFailures: 2 } });
    expect(status.badge).toBe("known problem");
    expect(status.explanation).toContain("Failed 2 times on this title");
    expect(status.explanation).not.toContain("Not tried on this computer");
  });

  test("a live local failure is reported first, with the claim as context", () => {
    const status = statusOf({ stored: stored("down", minutesAgo(12), 5), knownIssue: KNOWN_ISSUE });
    expect(status.badge).toBe("not working, 12m ago");
    expect(status.explanation).toContain("Known problem since 2026-11-27: every resolve times out");
  });
});

test("every compact badge fits beside a provider name at the 40-column floor", () => {
  const cases = [
    statusOf({}),
    statusOf({ stored: stored("healthy", minutesAgo(6)) }),
    statusOf({ stored: stored("healthy", minutesAgo(6), 1) }),
    statusOf({ stored: stored("degraded", minutesAgo(5), 3) }),
    statusOf({ stored: stored("down", minutesAgo(12), 5) }),
    statusOf({ quarantinedEndpoints: 3 }),
    statusOf({ knownIssue: KNOWN_ISSUE }),
    statusOf({ titleFailure: { consecutiveFailures: 1 } }),
  ];
  for (const status of cases) {
    expect(status.compactBadge.length).toBeGreaterThan(0);
    expect(status.compactBadge.length).toBeLessThanOrEqual(11);
  }
});

test("a healthy row reports measured resolve time without claiming playback speed", () => {
  const record = stored("healthy", minutesAgo(1), 0, { medianResolveMs: 1255 });
  const status = statusOf({ stored: record });
  expect(status.reason).toBe("usually ready in 1.3 s");
  expect(status.explanation).toContain("Usually ready in 1.3 s");
  expect(statusOf({ stored: { ...record, medianResolveMs: 370 } }).reason).toBe(
    "usually ready in 370 ms",
  );
  expect(statusOf({ stored: { ...record, medianResolveMs: NaN } }).reason).toBeUndefined();
  expect(
    statusOf({ stored: { ...record, status: "down", consecutiveFailures: 5 } }).explanation,
  ).not.toContain("Usually ready");
});
