import { afterEach, describe, expect, test } from "bun:test";

import {
  invidiousGetChannelVideos,
  invidiousGetPlaylist,
  invidiousGetTrending,
  invidiousGetVideo,
  invidiousSearch,
  markInvidiousInstanceFailure,
} from "@kunai/providers/youtube";

const originalFetch = globalThis.fetch;

function stubFetch(
  handler: (input: string | URL | Request, init?: RequestInit) => Promise<Response>,
): void {
  globalThis.fetch = Object.assign(handler, { preconnect: originalFetch.preconnect });
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function jsonResponse<T>(body: T, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function registryResponse(hosts: readonly string[]): Response {
  return jsonResponse(hosts.map((host) => [host, { api: true, uri: host }]));
}

describe("invidious-client", () => {
  test("invidiousSearch sends encoded query, type=all, sort_by=relevance, and Accept header", async () => {
    const requested: { url: string; accept: string | null }[] = [];
    stubFetch(async (input, init) => {
      requested.push({
        url: String(input),
        accept: new Headers(init?.headers).get("accept"),
      });
      return jsonResponse([
        {
          type: "video",
          title: "Big Buck Bunny",
          videoId: "aqz-KE-bpKQ",
          author: "Blender",
          authorId: "UCSMOQeBJ2RAnuFungnQOxLg",
        },
      ]);
    });

    const items = await invidiousSearch("big buck & bunny", {
      preferredInstanceUrl: "https://inv-search.client.test/",
    });

    expect(items).toHaveLength(1);
    expect(requested).toHaveLength(1);
    const first = requested[0];
    if (!first) throw new Error("Expected one fetch call");
    expect(first.accept).toBe("application/json");
    const url = new URL(first.url);
    expect(url.origin).toBe("https://inv-search.client.test");
    expect(url.pathname).toBe("/api/v1/search");
    expect(url.searchParams.get("q")).toBe("big buck & bunny");
    expect(url.searchParams.get("type")).toBe("all");
    expect(url.searchParams.get("sort_by")).toBe("relevance");
  });

  test("invidiousGetPlaylist encodes playlist id and returns videos", async () => {
    let requestedUrl = "";
    stubFetch(async (input) => {
      requestedUrl = String(input);
      return jsonResponse({
        title: "Open Movies",
        videoCount: 2,
        videos: [{ index: 0, title: "First", videoId: "vid1", lengthSeconds: 60 }],
      });
    });

    const playlist = await invidiousGetPlaylist("PL/123?x=1", {
      preferredInstanceUrl: "https://inv-playlist.client.test",
    });

    expect(requestedUrl).toBe("https://inv-playlist.client.test/api/v1/playlists/PL%2F123%3Fx%3D1");
    expect(playlist.title).toBe("Open Movies");
    expect(playlist.videos?.[0]?.videoId).toBe("vid1");
  });

  test("invidiousGetChannelVideos encodes channel id", async () => {
    let requestedUrl = "";
    stubFetch(async (input) => {
      requestedUrl = String(input);
      return jsonResponse({
        author: "Blender",
        latestVideos: [{ title: "Release", videoId: "rel1", lengthSeconds: 120 }],
      });
    });

    const channel = await invidiousGetChannelVideos("UC/abc def", {
      preferredInstanceUrl: "https://inv-channel.client.test",
    });

    expect(requestedUrl).toBe("https://inv-channel.client.test/api/v1/channels/UC%2Fabc%20def");
    expect(channel.author).toBe("Blender");
    expect(channel.latestVideos?.[0]?.videoId).toBe("rel1");
  });

  test("invidiousGetVideo encodes video id and preserves recommendedVideos", async () => {
    let requestedUrl = "";
    stubFetch(async (input) => {
      requestedUrl = String(input);
      return jsonResponse({
        videoId: "jNQXAC9IVRw",
        title: "Me at the zoo",
        recommendedVideos: [{ videoId: "rec1", title: "Next" }],
      });
    });

    const details = await invidiousGetVideo("jNQXAC9IVRw", {
      preferredInstanceUrl: "https://inv-video.client.test",
    });

    expect(requestedUrl).toBe("https://inv-video.client.test/api/v1/videos/jNQXAC9IVRw");
    expect(details.recommendedVideos?.[0]?.videoId).toBe("rec1");
  });

  test("invidiousGetTrending passes trimmed region only when provided", async () => {
    const urls: string[] = [];
    stubFetch(async (input) => {
      urls.push(String(input));
      return jsonResponse([]);
    });

    await invidiousGetTrending({
      preferredInstanceUrl: "https://inv-trending.client.test",
      region: "  US  ",
    });
    await invidiousGetTrending({
      preferredInstanceUrl: "https://inv-trending.client.test",
      region: "   ",
    });

    expect(urls).toEqual([
      "https://inv-trending.client.test/api/v1/trending?type=default&region=US",
      "https://inv-trending.client.test/api/v1/trending?type=default",
    ]);
  });

  test("cancels error response body, marks failing instance, and fails over to the next instance", async () => {
    const cancelledUrls: string[] = [];
    const seenUrls: string[] = [];
    const badHost = "https://inv-bad-502.client.test";
    const goodHost = "https://inv-good-502.client.test";
    // Shared DEFAULT_INSTANCES_URL pool is cached for 15m, so seed all pool-test
    // hosts up front in deterministic order and let each failure cool its host down.
    const htmlHost = "https://inv-html-200.client.test";
    const jsonHost = "https://inv-json-200.client.test";
    const failHosts = [
      "https://inv-fail-1.client.test",
      "https://inv-fail-2.client.test",
      "https://inv-fail-3.client.test",
      "https://inv-fail-4.client.test",
    ];

    stubFetch(async (input) => {
      const url = String(input);
      seenUrls.push(url);
      const parsed = new URL(url);
      if (parsed.origin === "https://api.invidious.io" && parsed.pathname === "/instances.json") {
        return registryResponse([badHost, goodHost, htmlHost, jsonHost, ...failHosts]);
      }
      if (new URL(url).origin === badHost) {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("bad gateway"));
          },
          cancel() {
            cancelledUrls.push(url);
          },
        });
        return new Response(body, { status: 502 });
      }
      return jsonResponse([
        { type: "video", title: "Recovered", videoId: "ok1", author: "A", authorId: "UC1" },
      ]);
    });

    const results = await invidiousSearch("recover");
    expect(results).toHaveLength(1);
    expect(results[0]?.type).toBe("video");
    expect(cancelledUrls).toEqual([
      `${badHost}/api/v1/search?q=recover&type=all&sort_by=relevance`,
    ]);
    expect(seenUrls.some((url) => new URL(url).origin === goodHost)).toBe(true);
    // Cool down goodHost so the next pool test starts at htmlHost.
    markInvidiousInstanceFailure(goodHost);
  });

  test("retries another instance when an instance serves invalid JSON with HTTP 200", async () => {
    const htmlHost = "https://inv-html-200.client.test";
    const jsonHost = "https://inv-json-200.client.test";
    const seenUrls: string[] = [];

    stubFetch(async (input) => {
      const url = String(input);
      seenUrls.push(url);
      if (new URL(url).origin === htmlHost) {
        return new Response("<html>challenge</html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        });
      }
      return jsonResponse([
        { type: "video", title: "JSON OK", videoId: "ok2", author: "B", authorId: "UC2" },
      ]);
    });

    const results = await invidiousSearch("html-fallback");
    expect(results).toHaveLength(1);
    expect(seenUrls.some((url) => new URL(url).origin === htmlHost)).toBe(true);
    expect(seenUrls.some((url) => new URL(url).origin === jsonHost)).toBe(true);
    // Cool down jsonHost so the next pool test starts at inv-fail-1.
    markInvidiousInstanceFailure(jsonHost);
  });

  test("stops after 3 total attempts and surfaces the HTTP error", async () => {
    let dataCalls = 0;

    stubFetch(async () => {
      dataCalls += 1;
      return new Response("down", { status: 503 });
    });

    await expect(invidiousSearch("all-down")).rejects.toThrow("Invidious request failed (503)");
    expect(dataCalls).toBe(3);
  });

  test("pre-aborted signal throws before fetching any data endpoint", async () => {
    let dataCalls = 0;
    const controller = new AbortController();
    controller.abort(new Error("user cancelled"));

    stubFetch(async () => {
      dataCalls += 1;
      return jsonResponse([]);
    });

    await expect(
      invidiousSearch("cancelled", {
        preferredInstanceUrl: "https://inv-abort-pre.client.test",
        signal: controller.signal,
      }),
    ).rejects.toThrow("Invidious request aborted");
    expect(dataCalls).toBe(0);
  });

  test("mid-request abort does not retry or cool down the instance", async () => {
    const host = "https://inv-abort-mid.client.test";
    const controller = new AbortController();
    let calls = 0;

    stubFetch(async (input) => {
      calls += 1;
      if (calls === 1) {
        controller.abort(new Error("stopped"));
        throw new Error("aborted");
      }
      expect(String(input)).toContain(host);
      return jsonResponse([]);
    });

    await expect(
      invidiousSearch("mid-abort", {
        preferredInstanceUrl: host,
        signal: controller.signal,
      }),
    ).rejects.toThrow("aborted");
    expect(calls).toBe(1);

    // Instance was not put on cooldown, so a fresh call still targets it directly.
    const next = await invidiousSearch("after-abort", { preferredInstanceUrl: host });
    expect(next).toEqual([]);
    expect(calls).toBe(2);
  });
});
