import { expect, test } from "bun:test";

import { opensAlone } from "@/app/serve/phone-opens";

const MASTER = "https://cdn.example/master.m3u8";
const PIECES = "https://cdn.example/hd/list.m3u8";
const PIECE = "https://video.example/1.ts";
const list = (line: string) => `#EXTM3U\n#EXT-X-SOMETHING\n${line}\n`;

function site(answers: Readonly<Record<string, { status?: number; body: string }>>) {
  const headers: string[] = [];
  const opens = (url: string) =>
    opensAlone({ url }, new AbortController().signal, async (address, init) => {
      headers.push([...new Headers(init.headers).keys()].join());
      const { status = 206, body } = answers[address] ?? { status: 403, body: "" };
      return new Response(body, { status });
    });
  return { opens, headers };
}

test("a stream counts when every step down to the video opens without the source's headers", async () => {
  const { opens, headers } = site({
    [MASTER]: { body: list("hd/list.m3u8") },
    [PIECES]: { body: list(PIECE) },
    [PIECE]: { body: "G" },
  });
  expect(await opens(MASTER)).toBe("hls");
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
  expect(await site({ [film]: { body } }).opens(film)).toBe("file");
  expect(await site({ [film]: { body, status: 200 } }).opens(film)).toBeNull();
});
