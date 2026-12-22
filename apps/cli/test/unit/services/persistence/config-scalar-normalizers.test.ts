import { afterEach, describe, expect, setSystemTime, test } from "bun:test";

import {
  isExpiredVideasySession,
  normalizeMaxConcurrentDownloads,
  normalizeVideasySessionExpiresAt,
} from "@/services/persistence/config-scalar-normalizers";

afterEach(() => {
  setSystemTime();
});

describe("config-scalar-normalizers", () => {
  test("normalizeMaxConcurrentDownloads clamps finite values to 1..5 and defaults invalid input to 3", () => {
    expect(normalizeMaxConcurrentDownloads(0)).toBe(1);
    expect(normalizeMaxConcurrentDownloads(-10)).toBe(1);
    expect(normalizeMaxConcurrentDownloads(2.9)).toBe(2);
    expect(normalizeMaxConcurrentDownloads(5)).toBe(5);
    expect(normalizeMaxConcurrentDownloads(99)).toBe(5);
    expect(normalizeMaxConcurrentDownloads(Number.NaN)).toBe(3);
    expect(normalizeMaxConcurrentDownloads("4")).toBe(3);
  });

  test("isExpiredVideasySession checks strictly positive timestamps against current time", () => {
    const now = Date.parse("2026-06-01T12:00:00.000Z");
    setSystemTime(now);

    expect(isExpiredVideasySession(0)).toBe(false);
    expect(isExpiredVideasySession(-1)).toBe(false);
    expect(isExpiredVideasySession(now)).toBe(true);
    expect(isExpiredVideasySession(now - 1_000)).toBe(true);
    expect(isExpiredVideasySession(now + 1_000)).toBe(false);

    expect(normalizeVideasySessionExpiresAt(now - 1_000, "tok")).toBe(0);
    expect(normalizeVideasySessionExpiresAt(now + 1_000, "")).toBe(0);
    expect(normalizeVideasySessionExpiresAt(now + 1_000, "tok")).toBe(now + 1_000);
  });
});
