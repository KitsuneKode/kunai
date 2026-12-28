import { describe, expect, test } from "bun:test";

import type { ProviderRuntimeContext } from "@kunai/types";

import { firstThenSoon } from "../src/shared/first-then-soon";
import { describeHlsPlaylist } from "../src/shared/hls-ladder";
import { verifyCandidateStream } from "../src/shared/resolve-gate";

const MASTER = "https://cdn.example/master.m3u8";
const HEADERS = { referer: "https://site.example/" };
const PLAYLIST = "#EXTM3U\n#EXTINF:4.0,\nsegment-0.ts\n";

/** Transport stream packets: what the check accepts as real video. */
const VIDEO = Uint8Array.from({ length: 188 * 20 }, (_, index) => (index % 188 === 0 ? 0x47 : 0));

function contextRecording(video: Uint8Array<ArrayBuffer> | null = VIDEO) {
  const asked: string[] = [];
  const context: ProviderRuntimeContext = {
    now: () => new Date(0).toISOString(),
    fetch: {
      runtime: "direct-http",
      resolvesLocally: () => false,
      fetch: async (input) => {
        const url = String(input);
        asked.push(url.slice(url.lastIndexOf("/") + 1));
        if (url.endsWith(".m3u8")) return new Response(PLAYLIST);
        return video ? new Response(video, { status: 206 }) : new Response(null, { status: 404 });
      },
    },
  };
  return { context, asked };
}

describe("a playlist read a moment ago", () => {
  test("is not asked for again by the check, which still fetches the video", async () => {
    const { context, asked } = contextRecording();
    await describeHlsPlaylist(context, MASTER, { timeoutMs: 1_000, headers: HEADERS });
    const verdict = await verifyCandidateStream({
      stream: { url: MASTER, headers: HEADERS },
      context,
    });
    expect(verdict).toEqual({ accepted: true, verified: true });
    expect(asked).toEqual(["master.m3u8", "segment-0.ts"]);
  });

  test("does not use a metadata-only answer as proof the player can reach the playlist", async () => {
    const { context } = contextRecording();
    if (!context.fetch) throw new Error("missing test fetch");
    const playback = {
      ...context,
      fetch: {
        ...context.fetch,
        probeFetch: async (url: string | URL | Request) =>
          String(url) === MASTER ? new Response(null, { status: 403 }) : new Response(VIDEO),
      },
    };
    await describeHlsPlaylist(playback, MASTER, { timeoutMs: 1_000, headers: HEADERS });
    const verdict = await verifyCandidateStream({
      stream: { url: MASTER, headers: HEADERS },
      context: playback,
    });
    expect(verdict.accepted).toBe(false);
  });

  test("does not hide a dead video", async () => {
    const { context } = contextRecording(null);
    await describeHlsPlaylist(context, MASTER, { timeoutMs: 1_000, headers: HEADERS });
    const verdict = await verifyCandidateStream({
      stream: { url: MASTER, headers: HEADERS },
      context,
    });
    expect(verdict.accepted).toBe(false);
  });

  test("counts only for the same headers, and only once", async () => {
    const { context, asked } = contextRecording();
    await describeHlsPlaylist(context, MASTER, { timeoutMs: 1_000, headers: HEADERS });
    await verifyCandidateStream({ stream: { url: MASTER }, context });
    await verifyCandidateStream({ stream: { url: MASTER, headers: HEADERS }, context });
    await verifyCandidateStream({ stream: { url: MASTER, headers: HEADERS }, context });
    expect(asked.filter((name) => name === "master.m3u8")).toHaveLength(3);
  });
});

describe("firstThenSoon", () => {
  const never = new Promise<string>(() => undefined);
  const isUseful = (answer: string) => answer !== "";

  test("one slow server does not hold back a good answer", async () => {
    expect(await firstThenSoon([never, Promise.resolve("good")], isUseful, 0)).toEqual([
      undefined,
      "good",
    ]);
  });

  test("keeps waiting while no answer is useful", async () => {
    const late = Promise.withResolvers<string>();
    const answers = firstThenSoon([Promise.resolve(""), late.promise], isUseful, 0);
    late.resolve("good");
    expect(await answers).toEqual(["", "good"]);
  });

  test("ends when every answer is in, useful or not", async () => {
    expect(await firstThenSoon([Promise.resolve(""), Promise.resolve("")], isUseful)).toEqual([
      "",
      "",
    ]);
  });

  test("passes on a failure", async () => {
    expect(firstThenSoon([Promise.reject(new Error("cancelled"))], isUseful)).rejects.toThrow(
      "cancelled",
    );
  });
});
