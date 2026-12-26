import { describe, expect, test } from "bun:test";

import {
  createYoutubeMetadataService,
  createYoutubeRateLimitBackoff,
} from "@kunai/providers/youtube";

describe("youtube HTTP 429 exponential backoff", () => {
  test("doubles wait duration on consecutive 429s up to max and resets on success", async () => {
    let now = 10_000;
    const sleeps: number[] = [];
    const backoff = createYoutubeRateLimitBackoff({
      baseDelayMs: 2_000,
      maxDelayMs: 10_000,
      now: () => now,
      sleep: async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
    });

    expect(backoff.remainingMs()).toBe(0);
    expect(backoff.recordRateLimit()).toBe(2_000);
    expect(backoff.remainingMs()).toBe(2_000);
    await backoff.waitIfNeeded();
    expect(sleeps).toEqual([2_000]);

    expect(backoff.recordRateLimit()).toBe(4_000);
    await backoff.waitIfNeeded();
    expect(sleeps).toEqual([2_000, 4_000]);

    expect(backoff.recordRateLimit()).toBe(8_000);
    await backoff.waitIfNeeded();
    expect(sleeps).toEqual([2_000, 4_000, 8_000]);

    expect(backoff.recordRateLimit()).toBe(10_000); // capped at maxDelayMs
    backoff.recordSuccess();
    expect(backoff.remainingMs()).toBe(0);
    expect(backoff.recordRateLimit()).toBe(2_000);
  });

  test("a wait made longer while waiting is waited out in full", async () => {
    let now = 0;
    const sleeps: number[] = [];
    const backoff = createYoutubeRateLimitBackoff({
      baseDelayMs: 2_000,
      maxDelayMs: 10_000,
      now: () => now,
      sleep: async (ms) => {
        sleeps.push(ms);
        if (sleeps.length === 1) backoff.recordRateLimit();
        now += ms;
      },
    });
    backoff.recordRateLimit();
    await backoff.waitIfNeeded();
    expect(sleeps).toHaveLength(2);
    expect(backoff.remainingMs()).toBe(0);
  });

  test("metadata service backs off on 429, skips background prefetch during cooldown, and deduplicates in-flight fetches", async () => {
    let now = 50_000;
    const sleeps: number[] = [];
    let extractCalls = 0;
    let should429 = true;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const inFlight = new Map<string, Promise<unknown>>();
    const service = createYoutubeMetadataService({
      now: () => now,
      join: (videoId, work, signal) => {
        const existing = inFlight.get(videoId);
        if (existing) return existing as ReturnType<typeof work>;
        const controller = new AbortController();
        signal?.addEventListener("abort", () => controller.abort(signal.reason), { once: true });
        const task = work(controller.signal).finally(() => inFlight.delete(videoId));
        inFlight.set(videoId, task);
        return task;
      },
      rateLimitBackoffOptions: {
        baseDelayMs: 2_000,
        maxDelayMs: 16_000,
        sleep: async (ms) => {
          sleeps.push(ms);
          now += ms;
        },
      },
      extract: async (watchUrl) => {
        extractCalls += 1;
        if (should429) {
          throw new Error("ERROR: [youtube] vid: HTTP Error 429: Too Many Requests");
        }
        if (extractCalls === 2) {
          await firstGate;
        }
        return {
          id: watchUrl,
          title: "Recovered",
          formats: [],
        };
      },
    });

    // First call hits 429 -> records 2000ms backoff
    await expect(service.getOrFetch("vid1", "vid1")).rejects.toThrow(/429/);
    expect(service.getRateLimitRemainingMs?.()).toBe(2_000);

    // Background prefetch skips immediately while rate-limited
    expect(await service.getOrFetch("vid2", "vid2", { skipIfRateLimited: true })).toBeNull();
    expect(extractCalls).toBe(1);

    // Next real fetch waits 2000ms before calling yt-dlp, and deduplicates two concurrent callers
    should429 = false;
    const p1 = service.getOrFetch("vid1", "vid1");
    const p2 = service.getOrFetch("vid1", "vid1");
    releaseFirst();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(sleeps).toEqual([2_000]);
    expect(extractCalls).toBe(2);
    expect(r1?.title).toBe("Recovered");
    expect(r2).toEqual(r1);
    expect(service.getRateLimitRemainingMs?.()).toBe(0);
  });
});
