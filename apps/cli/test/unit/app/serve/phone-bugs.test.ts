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
    const stalled = (_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    globalThis.fetch = Object.assign(stalled, { preconnect: prevFetch.preconnect });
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

  test("askKnown shares one deadline across waiting on Home and retrying a title", async () => {
    const prevFetch = globalThis.fetch;
    const prevAddEventListener = globalThis.addEventListener;
    Object.defineProperty(globalThis, "addEventListener", {
      configurable: true,
      value: () => {},
    });
    let homeTimer: ReturnType<typeof setTimeout> | undefined;
    let titleCalls = 0;
    const stub = (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/api/home")) {
        return new Promise<Response>((resolve, reject) => {
          homeTimer = setTimeout(() => resolve(Response.json({ rows: [] })), 120);
          init?.signal?.addEventListener("abort", () => {
            clearTimeout(homeTimer);
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      }
      titleCalls += 1;
      if (titleCalls === 1) {
        return Promise.resolve(Response.json({ error: "Not known yet" }, { status: 404 }));
      }
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError")),
        );
      });
    };
    globalThis.fetch = Object.assign(stub, { preconnect: prevFetch.preconnect });
    try {
      const { askKnown, newHome } = await import("@/app/serve/web/talk.js");
      const homePromise = newHome().catch(() => null);
      const started = performance.now();
      const ac = new AbortController();
      // Single 60ms deadline must expire while waiting for Home (120ms), not wait 120ms + 10s.
      await expect(askKnown("/api/title?key=test", ac.signal, 60)).rejects.toThrow(/too long/i);
      const elapsed = performance.now() - started;
      expect(elapsed).toBeLessThan(110);
      clearTimeout(homeTimer);
      await Promise.race([homePromise, new Promise((r) => setTimeout(r, 20))]);
    } finally {
      clearTimeout(homeTimer);
      globalThis.fetch = prevFetch;
      Object.defineProperty(globalThis, "addEventListener", {
        configurable: true,
        value: prevAddEventListener,
      });
    }
  });

  test("backup export uses a timed fetch instead of an unbounded raw fetch", async () => {
    const backupSource = await Bun.file(
      new URL("../../../../../cli/src/app/serve/web/backup.js", import.meta.url),
    ).text();
    expect(backupSource).not.toMatch(/\bfetch\(["']\/api\/library\/export["']\)/);
  });

  test("WebKit 17.1 compatibility: no scrollTo behavior:'instant' and every scrollbar-width:none has ::-webkit-scrollbar fallback", async () => {
    const placesSource = await Bun.file(
      new URL("../../../../../cli/src/app/serve/web/places.js", import.meta.url),
    ).text();
    expect(placesSource).not.toMatch(/behavior\s*:.*["']instant["']/);

    const styleCss = await Bun.file(
      new URL("../../../../../cli/src/app/serve/web/style.css", import.meta.url),
    ).text();
    const scrollbarNoneCount = (styleCss.match(/scrollbar-width:\s*none/g) ?? []).length;
    const webkitScrollbarCount = (styleCss.match(/::-webkit-scrollbar\b/g) ?? []).length;
    expect(webkitScrollbarCount).toBeGreaterThanOrEqual(scrollbarNoneCount);
    const maskImageCount = (styleCss.match(/(?<!-webkit-)mask-image:/g) ?? []).length;
    const webkitMaskCount = (styleCss.match(/-webkit-mask-image:/g) ?? []).length;
    expect(webkitMaskCount).toBeGreaterThanOrEqual(maskImageCount);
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
