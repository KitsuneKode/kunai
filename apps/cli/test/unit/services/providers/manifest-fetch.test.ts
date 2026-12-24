import { describe, expect, test } from "bun:test";

import { readPublishedFile, type ManifestFetch } from "@/services/providers/manifest-fetch";
import { backupUrlFor, publishedUrl } from "@/services/providers/provider-manifest-pin";

const FIRST = publishedUrl("sources.json");
const BACKUP = "https://cdn.jsdelivr.net/gh/KitsuneKode/kunai@published/sources.json";
const never = new AbortController().signal;

async function read(fetchFn: ManifestFetch, signal = never, firstHostMs?: number) {
  const file = await readPublishedFile(fetchFn, FIRST, signal, 1_024, firstHostMs);
  return file.ok ? new TextDecoder().decode(file.bytes) : file.status;
}

function hosts(first: ManifestFetch) {
  const asked: string[] = [];
  const fetchFn: ManifestFetch = async (url, init) => {
    asked.push(url);
    return url === FIRST ? first(url, init) : new Response("from the backup");
  };
  return { asked, fetchFn };
}

describe("reading a published file", () => {
  test("asks one host when it answers", async () => {
    const { asked, fetchFn } = hosts(async () => new Response("from the first"));
    expect(await read(fetchFn)).toBe("from the first");
    expect(asked).toEqual([FIRST]);
  });

  test("takes a missing file as an answer", async () => {
    const { asked, fetchFn } = hosts(async () => new Response("", { status: 404 }));
    expect(await read(fetchFn)).toBe(404);
    expect(asked).toEqual([FIRST]);
  });

  test("moves to the backup when the first host fails, refuses or says nothing", async () => {
    const silent: ManifestFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("gave up")));
      });
    // Answers, sends the start of the file, then nothing more.
    const stalled: ManifestFetch = async (_url, init) =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("from the fi"));
            init?.signal?.addEventListener("abort", () => controller.error(new Error("cut off")));
          },
        }),
      );
    for (const first of [
      async () => {
        throw new Error("no route");
      },
      async () => new Response("", { status: 429 }),
      silent,
      stalled,
    ]) {
      const { asked, fetchFn } = hosts(first);
      expect(await read(fetchFn, never, 1)).toBe("from the backup");
      expect(asked).toEqual([FIRST, BACKUP]);
    }
  });

  test("a copy missing from the backup does not mean nothing was published", async () => {
    const without =
      (first: ManifestFetch): ManifestFetch =>
      async (url, init) =>
        url === FIRST ? first(url, init) : new Response("", { status: 404 });
    expect(await read(without(async () => new Response("", { status: 503 })))).toBe(503);
    const unreachable = without(async () => {
      throw new Error("no route");
    });
    expect(await read(unreachable).catch(String)).toContain("no route");
  });

  test("stops when the caller gives up", async () => {
    const quit = new AbortController();
    const { asked, fetchFn } = hosts(async () => {
      quit.abort();
      throw new Error("aborted");
    });
    const failure = await read(fetchFn, quit.signal).catch(String);
    expect(failure).toContain("aborted");
    expect(asked).toEqual([FIRST]);
  });

  test("an operator's own address has no project backup", () => {
    expect(backupUrlFor("https://ops.example/provider-manifest.json")).toBeUndefined();
  });

  test("the backup address never leaves the backup host", () => {
    const home = publishedUrl(".");
    expect(backupUrlFor(FIRST)).toBe(BACKUP);
    for (const tail of ["//other.example/x", "\\\\other.example/x", "https://other.example/x"]) {
      expect(backupUrlFor(home + tail)).toBeUndefined();
    }
  });
});
