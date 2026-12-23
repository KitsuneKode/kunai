import { describe, expect, test } from "bun:test";

import { formatRelativeTime, formatRuntimeMinutes, minutesLeftLabel } from "@/app-shell/human-time";

describe("formatRelativeTime", () => {
  test("buckets recent timestamps into human spans", () => {
    const now = Date.now();
    expect(formatRelativeTime(new Date(now).toISOString())).toBe("today");
    expect(formatRelativeTime(new Date(now - 86_400_000).toISOString())).toBe("yesterday");
    expect(formatRelativeTime(new Date(now - 3 * 86_400_000).toISOString())).toBe("3 days ago");
    expect(formatRelativeTime(new Date(now - 14 * 86_400_000).toISOString())).toBe("2 weeks ago");
    expect(formatRelativeTime(new Date(now - 60 * 86_400_000).toISOString())).toBe("2 months ago");
    expect(formatRelativeTime(new Date(now - 800 * 86_400_000).toISOString())).toBe("2 years ago");
  });

  test("rejects empty / unparseable / future timestamps", () => {
    expect(formatRelativeTime(undefined)).toBeUndefined();
    expect(formatRelativeTime("not-a-date")).toBeUndefined();
    expect(formatRelativeTime(new Date(Date.now() + 86_400_000).toISOString())).toBeUndefined();
  });
});

describe("formatRuntimeMinutes", () => {
  test("renders compact runtimes", () => {
    expect(formatRuntimeMinutes(24)).toBe("24m");
    expect(formatRuntimeMinutes(60)).toBe("1h");
    expect(formatRuntimeMinutes(95)).toBe("1h 35m");
  });

  test("rejects non-positive", () => {
    expect(formatRuntimeMinutes(0)).toBeUndefined();
    expect(formatRuntimeMinutes(undefined)).toBeUndefined();
  });
});

test("time left reads the same on home, in lists and after a video", () => {
  expect(minutesLeftLabel(48 * 60)).toBe("48 min left");
  expect(minutesLeftLabel(90 * 60)).toBe("1h 30m left");
  expect(minutesLeftLabel(60 * 60)).toBe("1h left");
  expect(minutesLeftLabel(59)).toBeUndefined();
});
