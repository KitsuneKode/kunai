import { expect, test } from "bun:test";

import { opensAlone } from "@/app/serve/phone-opens";
import { VIDEO_SAMPLE_BYTES } from "@kunai/core";

const MASTER = "https://cdn.example/master.m3u8";
const PIECES = "https://cdn.example/hd/list.m3u8";
const PIECE = "https://video.example/1.ts";
const list = (line: string, seconds = 6) => `#EXTM3U\n#EXTINF:${seconds},\n${line}\n`;

type Answer = {
  readonly status?: number;
  readonly body: string;
  /** How long the server takes to send it. */
  readonly takesMs?: number;
  readonly whole?: number;
};

function site(answers: Readonly<Record<string, Answer>>) {
  const headers: string[] = [];
  let clock = 0;
  const opens = (url: string) =>
    opensAlone(
      { url },
      new AbortController().signal,
      async (address, init) => {
        headers.push([...new Headers(init.headers).keys()].join());
        const answer: Answer = answers[address] ?? { status: 403, body: "" };
        clock += answer.takesMs ?? 0;
        const whole = answer.whole ?? answer.body.length;
        return new Response(answer.body, {
          status: answer.status ?? 206,
          headers: { "content-range": `bytes 0-${answer.body.length - 1}/${whole}` },
        });
      },
      { now: () => clock },
    );
  return { opens, headers };
}

test("a stream counts when every step down to the video opens without the source's headers", async () => {
  const { opens, headers } = site({
    [MASTER]: { body: list("hd/list.m3u8") },
    [PIECES]: { body: list(PIECE) },
    [PIECE]: { body: "G" },
  });
  expect(await opens(MASTER)).toEqual({ kind: "hls", quick: true });
  expect(new Set(headers)).toEqual(new Set(["range,user-agent"]));
});

test("a playlist that opens and whose video does not is no use", async () => {
  const { opens } = site({ [PIECES]: { body: list(PIECE) } });
  expect(await opens(PIECES)).toBeNull();
});

test("video on plain http is no use, because a page may not open it", async () => {
  const { opens } = site({
    [PIECES]: { body: list("http://video.example/1.ts") },
    "http://video.example/1.ts": { body: "G" },
  });
  expect(await opens(PIECES)).toBeNull();
});

test("a file counts only when it can be read from the middle", async () => {
  const film = "https://cdn.example/film.mp4";
  const body = "\0\0\0\x20ftypisom";
  expect(await site({ [film]: { body } }).opens(film)).toEqual({ kind: "file", quick: true });
  expect(await site({ [film]: { body, status: 200 } }).opens(film)).toBeNull();
});

test("a capped file response stays playable but loses the speed race", async () => {
  const film = "https://cdn.example/film.mp4";
  const sample = (bytes: number) =>
    site({
      [film]: { body: "\0\0\0\x20ftypisom".padEnd(bytes, "\0"), takesMs: 400, whole: 100_000_000 },
    }).opens(film);
  expect(await sample(32 * 1024)).toEqual({ kind: "file", quick: false });
  expect(await sample(VIDEO_SAMPLE_BYTES)).toEqual({ kind: "file", quick: true });
});

test("a server that sends video slower than it plays is told apart", async () => {
  const piece = (takesMs: number) =>
    site({
      [PIECES]: { body: list(PIECE) },
      // A sixth of six seconds of video.
      [PIECE]: { body: "G".repeat(100), whole: 600, takesMs },
    }).opens(PIECES);
  expect(await piece(700)).toEqual({ kind: "hls", quick: true });
  expect(await piece(1_200)).toEqual({ kind: "hls", quick: false });
});

test("a server whose first long piece takes too long to arrive is a slow one", async () => {
  const { opens } = site({
    [PIECES]: { body: list(PIECE, 20) },
    // Quicker than it plays, and still 14 seconds for all of it.
    [PIECE]: { body: "G".repeat(100), whole: 1_000, takesMs: 1_400 },
  });
  expect(await opens(PIECES)).toEqual({ kind: "hls", quick: false });
});

test("a server that opens and then sends nothing is a slow one", async () => {
  const silent = opensAlone(
    { url: PIECES },
    new AbortController().signal,
    async (address) =>
      address === PIECES
        ? new Response(list(PIECE), { status: 206 })
        : new Response(new ReadableStream(), { status: 206 }),
    { limitMs: 5 },
  );
  expect(await silent).toEqual({ kind: "hls", quick: false });
});

test("direct HLS offers real resolutions, without guessed sizes or URLs", async () => {
  const { opens } = site({
    [MASTER]: {
      body: [
        "#EXTM3U",
        "#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1280x720",
        "hd/list.m3u8",
        "#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1920x1080",
        "large.m3u8",
        "#EXT-X-STREAM-INF:BANDWIDTH=1300000,RESOLUTION=1280x720",
        "other.m3u8",
        '#EXT-X-STREAM-INF:BANDWIDTH=5000000,NAME="4K"',
        "auto.m3u8",
      ].join("\n"),
    },
    [PIECES]: { body: list(PIECE) },
    [PIECE]: { body: "G" },
  });
  expect(await opens(MASTER)).toEqual({ kind: "hls", quick: true, heights: [1080, 720] });
});
