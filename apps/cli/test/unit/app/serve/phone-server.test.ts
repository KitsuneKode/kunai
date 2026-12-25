import { describe, expect, test } from "bun:test";

import { readProgress } from "@/app/serve/phone-answers";
import { createPhoneGate } from "@/app/serve/phone-gate";
import type { PhoneRequest } from "@/app/serve/phone-playback";
import { createPhoneHandler, listenForPhones } from "@/app/serve/phone-server";
import type { PhoneProgress } from "@/app/serve/phone-types";
import type { TitleInfo } from "@/domain/types";

const HOST = "192.168.1.20:8486";
const FILM: TitleInfo = { id: "tmdb:9", type: "movie", name: "Demo Film" };

function harness() {
  const gate = createPhoneGate({ port: () => 8486 });
  const played: PhoneRequest[] = [];
  const reports: PhoneProgress[] = [];
  const errors: string[] = [];
  const handle = createPhoneHandler({
    gate,
    hosts: new Set([HOST]),
    closing: new AbortController().signal,
    onError: (error) => errors.push(error),
    library: {
      home: async () => ({ rows: [] }),
      search: async () => {
        throw new Error("secret path /home/someone");
      },
      title: async () => null,
      episodes: async () => null,
      known: (key) => (key === "film" ? { title: FILM, lane: "screen" } : undefined),
      playable: async ({ title }, ref) => ({ title, episode: { ...ref } }),
      providerFor: () => "demo",
      resumeAt: () => 321,
    },
    playback: {
      play: async (request) => {
        played.push(request);
        return null;
      },
      media: async () => new Response("video"),
      subtitle: async () => new Response("WEBVTT"),
      asked: () => [],
      progress: (_device, report) => {
        reports.push(report);
        return true;
      },
    },
  });
  let cookie = "";
  const ask = async (
    path: string,
    body?: Record<string, string | number>,
    peer: string | undefined = "192.168.1.31",
  ) => {
    const answer = await handle(
      new Request(`http://${HOST}${path}`, {
        method: body ? "POST" : "GET",
        headers: { host: HOST, origin: `http://${HOST}`, cookie },
        body: body && JSON.stringify(body),
      }),
      peer,
    );
    cookie = answer.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    return answer;
  };
  const connect = () => ask("/api/pair", { secret: gate.secret });
  return { gate, ask, connect, played, reports, errors };
}

describe("before a phone connects", () => {
  test("a stream's address opens without the cookie, but never as a page of ours", async () => {
    const answer = await harness().ask("/g/token/media");
    expect(await answer.text()).toBe("video");
    expect(answer.headers.get("content-security-policy")).toStartWith("sandbox");
  });

  test("it gets the empty page and nothing else", async () => {
    const { ask, played } = harness();
    expect((await ask("/")).status).toBe(200);
    for (const script of ["/app.js", "/parts.js", "/stream.js", "/hls.js"])
      expect((await ask(script)).headers.get("content-type")).toStartWith("text/javascript");
    for (const path of ["/api/home", "/api/title?key=film", "/s/x/0", "/api/anything"])
      expect((await ask(path)).status).toBe(401);
    expect((await ask("/api/play", { key: "film" })).status).toBe(401);
    expect(played).toEqual([]);
  });

  test("a wrong code says how many tries are left", async () => {
    const { ask, gate } = harness();
    const code = gate.code === "111111" ? "222222" : "111111";
    const answer = await ask("/api/pair", { code });
    expect(answer.status).toBe(403);
    expect(await answer.json()).toEqual({
      error: "That is not the code. 4 tries left.",
      pair: true,
    });
  });

  test("the cookie cannot be read by a script or sent from another site", async () => {
    const cookie = (await harness().connect()).headers.get("set-cookie");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
  });
});

describe("after it connects", () => {
  test("an address outside the home gets nothing, even with the cookie", async () => {
    const { ask, connect } = harness();
    await connect();
    expect((await ask("/api/home")).status).toBe(200);
    expect((await ask("/api/home", undefined, "81.2.69.142")).status).toBe(403);
  });

  test("Play goes on from the saved place unless the page asks for another", async () => {
    const { ask, connect, played } = harness();
    await connect();
    await ask("/api/play", { key: "film" });
    await ask("/api/play", { key: "film", start: 0 });
    expect(played.map(({ start }) => start)).toEqual([321, 0]);
    expect((await ask("/api/play", { key: "../../etc/passwd" })).status).toBe(404);
  });

  test("a failure does not show the phone what broke inside", async () => {
    const { ask, connect, errors } = harness();
    await connect();
    const answer = await ask("/api/search?q=dune");
    expect(answer.status).toBe(502);
    expect(await answer.text()).not.toContain("someone");
    expect(errors).toHaveLength(1);
  });

  test("a report that makes no sense is refused", async () => {
    const { ask, connect, reports } = harness();
    await connect();
    const good = { session: "s", position: 90, duration: 60, state: "playing", order: 1 };
    expect((await ask("/api/progress", good)).status).toBe(200);
    // A position past the end would finish something nobody finished.
    expect(reports).toEqual([
      { session: "s", position: 60, duration: 60, state: "playing", order: 1 },
    ]);
    expect((await ask("/api/progress", { ...good, position: -1 })).status).toBe(400);
    expect(readProgress({ ...good, state: "exploded" })).toBeNull();
    expect(readProgress({ ...good, order: 0 })).toBeNull();
    expect(readProgress({ ...good, duration: Number.NaN })).toBeNull();
  });
});

test("it opens only the addresses it was given, on one port", async () => {
  const peers: (string | undefined)[] = [];
  const server = listenForPhones({
    addresses: ["127.0.0.1"],
    port: 0,
    handler: async (_request, peer) => {
      peers.push(peer);
      return new Response("hello");
    },
  });
  try {
    expect(await (await fetch(`http://127.0.0.1:${server.port}/`)).text()).toBe("hello");
    expect(peers).toEqual(["127.0.0.1"]);
  } finally {
    await server.stop();
  }
});
