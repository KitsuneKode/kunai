import { describe, expect, test } from "bun:test";

import { blockedLiteralTargetReason, fetchProbeTarget } from "../src/stream-target-guard";

describe("stream fetch DNS binding", () => {
  test("connects to the vetted address with the original authority and TLS name", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const result = await fetchProbeTarget({
      url: "https://media.example/video",
      init: { headers: { Cookie: "fixture", Host: "untrusted.example" } },
      remaining: () => 1000,
      resolveNamesFor: () => true,
      resolveAddresses: async () => ["93.184.216.34"],
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        return new Response("media");
      },
    });
    expect(result.kind).toBe("response");
    expect(calls[0]?.url).toBe("https://93.184.216.34/video");
    expect(new Headers(calls[0]?.init.headers).get("host")).toBe("media.example");
    expect(calls[0]?.init).toMatchObject({ proxy: false, tls: { serverName: "media.example" } });
    expect(result).toMatchObject({ finalUrl: "https://media.example/video" });
  });

  test("revalidates each redirect and strips credentials across authorities", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    await fetchProbeTarget({
      url: "https://media.example/start",
      init: {
        headers: {
          Cookie: "fixture",
          Authorization: "Bearer fixture",
          "X-Session-Token": "fixture",
          Referer: "https://embed.example/",
        },
      },
      remaining: () => 1000,
      resolveNamesFor: () => true,
      resolveAddresses: async (host) =>
        host === "media.example" ? ["93.184.216.34"] : ["2606:4700:4700::1111"],
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        return calls.length === 1
          ? new Response(null, { status: 302, headers: { Location: "https://cdn.example/end" } })
          : new Response("media");
      },
    });
    expect(calls.map((call) => call.url)).toEqual([
      "https://93.184.216.34/start",
      "https://[2606:4700:4700::1111]/end",
    ]);
    expect(new Headers(calls[1]?.init.headers).get("cookie")).toBeNull();
    expect(new Headers(calls[1]?.init.headers).get("authorization")).toBeNull();
    expect(new Headers(calls[1]?.init.headers).get("x-session-token")).toBeNull();
    expect(new Headers(calls[1]?.init.headers).get("referer")).toBe("https://embed.example/");
    expect(calls[1]?.init).toMatchObject({ tls: { serverName: "cdn.example" } });
  });

  test("stays with the address that answered, but only while DNS still names it", async () => {
    const urls: string[] = [];
    const ask = (addresses: string[]) =>
      fetchProbeTarget({
        url: "https://steady.example/video",
        init: {},
        remaining: () => 1000,
        resolveNamesFor: () => true,
        resolveAddresses: async () => addresses,
        fetchImpl: async (url) => {
          urls.push(new URL(url).hostname);
          return new Response("media");
        },
      });
    await ask(["93.184.216.34", "93.184.216.35"]);
    await ask(["93.184.216.35", "93.184.216.34"]);
    await ask(["93.184.216.35", "93.184.216.36"]);
    expect(urls).toEqual(["93.184.216.34", "93.184.216.34", "93.184.216.35"]);
  });

  test("tries IPv4 first and one other address when the first refuses", async () => {
    const reach = async (addresses: string[], refuses: (url: string) => boolean) => {
      const urls: string[] = [];
      const result = await fetchProbeTarget({
        url: "https://media.example/video",
        init: {},
        remaining: () => 1000,
        resolveNamesFor: () => true,
        resolveAddresses: async () => addresses,
        fetchImpl: async (url) => {
          urls.push(url);
          if (refuses(url)) throw new Error("refused");
          return new Response("media");
        },
      }).catch((error: Error) => error);
      return { urls, result };
    };
    const v6 = "2606:4700:4700::1111";
    const mixed = await reach([v6, "93.184.216.34"], () => false);
    expect(mixed.urls).toEqual(["https://93.184.216.34/video"]);

    const fallback = await reach([v6, "93.184.216.34"], (url) => url.includes("93.184"));
    expect(fallback.urls).toEqual(["https://93.184.216.34/video", `https://[${v6}]/video`]);
    expect(fallback.result).toMatchObject({ kind: "response" });

    // Two attempts, never one per address a host happens to publish.
    const dead = await reach(["93.184.216.34", "93.184.216.35", "93.184.216.36"], () => true);
    expect(dead.urls).toHaveLength(2);
    expect(dead.result).toBeInstanceOf(Error);
  });

  test("tries the other address family once on HTTP 403 and remembers the working address", async () => {
    const v4 = "93.184.216.34";
    const v6 = "2606:4700:4700::1111";
    const calls: string[] = [];
    let cancelled403 = false;
    const ask = () =>
      fetchProbeTarget({
        url: "https://ip-bound.example/master.m3u8",
        init: {},
        remaining: () => 1000,
        resolveNamesFor: () => true,
        resolveAddresses: async () => [v4, v6],
        fetchImpl: async (url) => {
          calls.push(new URL(url).hostname);
          if (url.includes(v4)) {
            return new Response(
              new ReadableStream<Uint8Array>({
                cancel() {
                  cancelled403 = true;
                },
              }),
              { status: 403 },
            );
          }
          return new Response("#EXTM3U", { status: 200 });
        },
      });
    const first = await ask();
    expect(first.kind).toBe("response");
    if (first.kind === "response") expect(first.response.status).toBe(200);
    expect(cancelled403).toBe(true);
    expect(calls).toEqual([v4, `[${v6}]`]);

    // Second request goes straight to the IPv6 address that succeeded.
    const second = await ask();
    expect(second.kind).toBe("response");
    expect(calls).toEqual([v4, `[${v6}]`, `[${v6}]`]);
  });

  for (const answers of [[], ["93.184.216.34", "127.0.0.1"]]) {
    test(`never falls back to hostname resolution for ${JSON.stringify(answers)}`, async () => {
      let calls = 0;
      const result = await fetchProbeTarget({
        url: "https://media.example/video",
        init: {},
        remaining: () => 1000,
        resolveNamesFor: () => true,
        resolveAddresses: async () => answers,
        fetchImpl: async () => {
          calls += 1;
          return new Response("media");
        },
      });
      expect(result.kind).toBe("blocked");
      expect(calls).toBe(0);
    });
  }

  test("blocks trailing-dot loopback/local hostnames and cancels redirect response bodies", async () => {
    for (const url of [
      "https://localhost./secret",
      "https://foo.localhost../secret",
      "https://printer.local./secret",
      "https://metadata.internal./secret",
      "https://intranet./secret",
    ]) {
      expect(blockedLiteralTargetReason(url)).not.toBeNull();
    }

    let cancelled = false;
    const redirectBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("redirecting"));
      },
      cancel() {
        cancelled = true;
      },
    });
    const result = await fetchProbeTarget({
      url: "https://media.example/start",
      init: {},
      remaining: () => 1000,
      resolveNamesFor: () => false,
      fetchImpl: async (url) =>
        url.endsWith("/start")
          ? new Response(redirectBody, {
              status: 302,
              headers: { Location: "https://cdn.example/final" },
            })
          : new Response("ok", { status: 200 }),
    });

    expect(result.kind).toBe("response");
    expect(cancelled).toBe(true);
  });
});

describe("reserved literal ranges", () => {
  test("only the reserved /24s are blocked; their public neighbours are not", () => {
    for (const reserved of [
      "https://192.0.2.10/",
      "https://192.0.0.8/",
      "https://198.51.100.7/",
      "https://203.0.113.9/",
      "https://[100::1]/",
      "https://[0100:0000:0000:0000:1::]/",
    ]) {
      expect(blockedLiteralTargetReason(reserved)).not.toBeNull();
    }
    for (const publicAddress of [
      "https://192.0.78.12/",
      "https://198.51.1.1/",
      "https://203.0.114.1/",
      "https://[100:1::1]/",
      "https://[2606:4700::1111]/",
    ]) {
      expect(blockedLiteralTargetReason(publicAddress)).toBeNull();
    }
  });
});
