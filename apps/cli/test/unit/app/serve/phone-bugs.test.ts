import { describe, expect, test } from "bun:test";

import { ALLOWED_TRAILER_URL } from "@/app/serve/phone-library";

type TestTrack = HTMLTrackElement & { src: string };

describe("phone bug regressions", () => {
  test("trailer URL allowlist matches supported hosts only", () => {
    for (const ok of [
      "https://www.youtube.com/watch?v=abc",
      "https://m.youtube.com/watch?v=abc",
      "https://youtu.be/abc",
      "https://www.dailymotion.com/video/x1",
      "https://dai.ly/x1",
      "https://vimeo.com/123",
    ]) {
      expect(ALLOWED_TRAILER_URL.test(ok)).toBe(true);
    }
    for (const bad of [
      "http://www.youtube.com/watch?v=abc",
      "https://evil.example/trailer",
      "javascript:alert(1)",
    ]) {
      expect(ALLOWED_TRAILER_URL.test(bad)).toBe(false);
    }
  });

  test("subtitle blob addresses created on iPhone are revoked on releaseTracks", async () => {
    const created: string[] = [];
    const revoked: string[] = [];
    const prevCreate = URL.createObjectURL;
    const prevRevoke = URL.revokeObjectURL;
    const prevLocation = Object.getOwnPropertyDescriptor(globalThis, "location")?.value;
    const prevInside = Object.getOwnPropertyDescriptor(globalThis, "KunaiInside")?.value;
    const prevFetch = globalThis.fetch;
    const prevVideo = Object.getOwnPropertyDescriptor(globalThis, "HTMLVideoElement")?.value;
    URL.createObjectURL = () => {
      const url = `blob:test/${created.length + 1}` as const;
      created.push(url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      revoked.push(url);
    };
    Object.assign(globalThis, {
      location: { origin: "https://kunai.invalid" },
      KunaiInside: {},
      HTMLVideoElement: function HTMLVideoElement() {},
      fetch: async () => new Response("WEBVTT\n\n"),
    });
    try {
      const stream = await import("@/app/serve/web/stream.js");
      const track: TestTrack = Object.assign(Object.create(null), {
        src: "",
        isConnected: true,
        parentElement: null,
        previousElementSibling: null,
      });
      await stream.loadTrack(track, "/s/1/0");
      expect(created).toEqual(["blob:test/1"]);
      expect(track.src).toBe("blob:test/1");
      stream.releaseTracks();
      expect(revoked).toEqual(["blob:test/1"]);
    } finally {
      URL.createObjectURL = prevCreate;
      URL.revokeObjectURL = prevRevoke;
      Object.assign(globalThis, {
        location: prevLocation,
        KunaiInside: prevInside,
        HTMLVideoElement: prevVideo,
        fetch: prevFetch,
      });
    }
  });

  test("iPhone trailer URL regex matches the server allowlist", async () => {
    const host = await Bun.file(
      new URL("../../../../../iphone/src/host/Kunai.js", import.meta.url),
    ).text();
    expect(host).toContain(ALLOWED_TRAILER_URL.source);
  });

  test("anySignal works on WebKit 17.1 without AbortSignal.any", async () => {
    const prevAny = AbortSignal.any;
    const prevAddEventListener = globalThis.addEventListener;
    Object.defineProperty(globalThis, "addEventListener", {
      configurable: true,
      value: () => {},
    });
    // @ts-expect-error simulating Safari 17.1 where AbortSignal.any is undefined
    AbortSignal.any = undefined;
    try {
      const { anySignal } = await import("@/app/serve/web/parts.js");
      const first = new AbortController();
      const second = new AbortController();
      const combined = anySignal([first.signal, second.signal]);
      expect(combined.aborted).toBe(false);
      second.abort("stop");
      expect(combined.aborted).toBe(true);
      expect(combined.reason).toBe("stop");
      expect(anySignal([second.signal, first.signal]).aborted).toBe(true);
    } finally {
      AbortSignal.any = prevAny;
      Object.defineProperty(globalThis, "addEventListener", {
        configurable: true,
        value: prevAddEventListener,
      });
    }
  });

  test("ask fails with a clear message when a request stalls past its timeout", async () => {
    const prevFetch = globalThis.fetch;
    const prevAddEventListener = globalThis.addEventListener;
    Object.defineProperty(globalThis, "addEventListener", {
      configurable: true,
      value: () => {},
    });
    let aborted = false;
    globalThis.fetch = ((_url: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new DOMException("Aborted", "AbortError"));
        });
      })) as unknown as typeof fetch;
    try {
      const { ask } = await import("@/app/serve/web/talk.js");
      await expect(ask("/api/title?key=test", undefined, undefined, 25)).rejects.toThrow(
        /too long/i,
      );
      expect(aborted).toBe(true);
    } finally {
      globalThis.fetch = prevFetch;
      Object.defineProperty(globalThis, "addEventListener", {
        configurable: true,
        value: prevAddEventListener,
      });
    }
  });

  test("episodes throws a retryable error instead of empty list when TMDB is unreachable", async () => {
    const { PhoneLibrary } = await import("@/app/serve/phone-library");
    const phone = new PhoneLibrary(
      {
        config: { provider: "vidrock", animeProvider: "hianime", defaultMode: "series" },
        historyRepository: {
          listLatestByTitle: () => [],
          getLatestForTitle: () => null,
          listByTitleIdentity: () => [],
        },
        continueWatchingService: {
          recentRow: () => [],
          episodeProgress: () => [],
          projectTitle: () => ({ state: "new" }),
        },
        queueService: { getUnplayed: () => [] },
        listService: { getWatchlist: () => [], getFavorites: () => [] },
        providerRegistry: {},
        searchRegistry: {},
        catalogIdentityService: {},
        recommendationService: { getForTitle: async () => ({ items: [] }) },
        episodeMarks: { list: async () => [] },
      } as never,
      {
        search: async () => ({ results: [] }) as never,
        trending: async () => ({ results: [] }) as never,
        page: async () => null as never,
        seasons: async () => [1],
        episodes: async () => null,
      },
    );
    const card = phone.register(
      {
        id: "1396",
        type: "series",
        title: "Breaking Bad",
        year: "2008",
        overview: "",
        posterPath: null,
        metadataSource: "tmdb",
      },
      "screen",
    );
    await expect(phone.episodes(card.key, 1, new AbortController().signal)).rejects.toThrow(
      /Episodes did not load/i,
    );
  });

  test("savedCards caps live poster fetches for a 500-title library and reuses history posters", async () => {
    const { PhoneLibrary } = await import("@/app/serve/phone-library");
    let pageCalls = 0;
    const watchlist = Array.from({ length: 500 }, (_, i) => ({
      listId: "watchlist" as const,
      titleId: String(10_000 + i),
      mediaKind: "movie" as const,
      contentType: "movie" as const,
      title: `Film ${i + 1}`,
      externalIds: { tmdbId: String(10_000 + i) },
      addedAt: "2026-12-29T00:00:00Z",
    }));
    const phone = new PhoneLibrary(
      {
        config: { provider: "vidrock", animeProvider: "hianime", defaultMode: "series" },
        historyRepository: {
          listLatestByTitle: () => [
            {
              key: "movie:tmdb:10499",
              titleId: "tmdb:10499",
              mediaKind: "movie",
              title: "Film 500",
              positionSeconds: 100,
              durationSeconds: 3000,
              completed: false,
              posterUrl: "https://image.tmdb.org/t/p/w342/reused.jpg",
              externalIds: { tmdbId: "10499" },
              createdAt: "2026-12-29T00:00:00Z",
              updatedAt: "2026-12-29T00:00:00Z",
            },
          ],
          getLatestForTitle: () => null,
          listByTitleIdentity: () => [],
        },
        continueWatchingService: {
          recentRow: () => [],
          episodeProgress: () => [],
          projectTitle: () => ({ state: "new" }),
        },
        queueService: { getUnplayed: () => [] },
        listService: { getWatchlist: () => watchlist, getFavorites: () => [] },
        providerRegistry: {},
        searchRegistry: {},
        catalogIdentityService: {},
        recommendationService: { getForTitle: async () => ({ items: [] }) },
        episodeMarks: { list: async () => [] },
      } as never,
      {
        search: async () => ({ results: [] }) as never,
        trending: async () => ({ results: [] }) as never,
        page: async () => {
          pageCalls += 1;
          return { artwork: { poster: "https://image.tmdb.org/t/p/w500/p.jpg" } } as never;
        },
        seasons: async () => [],
        episodes: async () => [],
      },
    );
    const cards = await phone.savedCards(new AbortController().signal);
    expect(cards.length).toBe(500);
    // Most recent saved item ("10499") reuses history poster stored under "tmdb:10499".
    expect(cards[0]?.poster).toBe("https://image.tmdb.org/t/p/w342/reused.jpg");
    expect(pageCalls).toBeLessThanOrEqual(12);
  });

  test("Android MediaSession handles skip to next and previous", async () => {
    const java = await Bun.file(
      new URL(
        "../../../../../android/src/in/kitsunekode/kunai/PlaybackService.java",
        import.meta.url,
      ),
    ).text();
    expect(java).toContain("onSkipToPrevious()");
    expect(java).toContain("onSkipToNext()");
    expect(java).toContain("ACTION_SKIP_TO_PREVIOUS");
    expect(java).toContain("ACTION_SKIP_TO_NEXT");
  });
});
