import { beforeEach, expect, test } from "bun:test";

import { secondsPlayedFrom, startAtResumePoint } from "@/app/playback/playback-start-intent";
import { bindNetworkObserver } from "@/services/network/network-observation";
import { resolveEffectiveProviderHealth } from "@/services/playback/provider-health-policy";
import {
  recordPlaybackStreamOutcome,
  recordSourceOutcome,
} from "@/services/playback/record-source-outcome";
import type { ProviderHealth, ProviderId } from "@kunai/types";

// The serial future-clock suite can inherit an offline observer from an earlier app.
beforeEach(() => bindNetworkObserver(undefined));

// SAFETY: any string is a provider id at runtime; the brand is compile-time only.
const SITE = "site-a" as ProviderId;
const START = Date.parse("2026-01-01T00:00:00Z");
const at = (minute: number) => new Date(START + minute * 60_000).toISOString();

function store() {
  let row: ProviderHealth | undefined;
  return {
    get: () => row,
    set: (health: ProviderHealth) => {
      row = health;
    },
    status: (minute: number) =>
      resolveEffectiveProviderHealth(row, new Date(START + minute * 60_000))?.effectiveStatus,
  };
}

test("one real play heals a source whose streams kept dying", () => {
  const health = store();
  for (let n = 0; n < 7; n++) {
    recordPlaybackStreamOutcome(health, { providerId: SITE, survived: false, at: at(n) });
  }
  expect(health.status(7)).not.toBe("healthy");
  recordPlaybackStreamOutcome(health, { providerId: SITE, survived: true, at: at(8) });
  expect(health.status(8)).toBe("healthy");
});

test("a play also heals a source that only its checks had marked down", () => {
  const health = store();
  for (let n = 0; n < 6; n++) {
    recordSourceOutcome(health, { providerId: SITE, outcome: "failure", at: at(n) });
  }
  expect(health.status(6)).toBe("down");
  recordPlaybackStreamOutcome(health, { providerId: SITE, survived: true, at: at(7) });
  expect(health.status(7)).toBe("healthy");
  expect(health.get()?.checkedAt).toBe(at(7));
});

test("a resume that never started played nothing", () => {
  expect(secondsPlayedFrom(startAtResumePoint(1200), 0)).toBe(0);
  expect(secondsPlayedFrom(startAtResumePoint(1200), 1500)).toBe(300);
  // The jump to 20:00 failed and the stream died a second in.
  expect(secondsPlayedFrom(startAtResumePoint(1200), 1)).toBe(1);
});

test("a good check hours later does not bring old player failures back", () => {
  const health = store();
  for (const minute of [0, 1]) {
    recordPlaybackStreamOutcome(health, { providerId: SITE, survived: false, at: at(minute) });
  }
  // Right after them, a check alone proves nothing.
  recordSourceOutcome(health, { providerId: SITE, outcome: "success", at: at(2) });
  expect(health.status(2)).toBe("degraded");
  recordSourceOutcome(health, { providerId: SITE, outcome: "success", at: at(122) });
  expect(health.status(122)).toBe("healthy");
});
