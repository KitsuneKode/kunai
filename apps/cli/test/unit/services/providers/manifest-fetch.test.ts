import { describe, expect, test } from "bun:test";

import { fetchManifestResponse, type ManifestFetch } from "@/services/providers/manifest-fetch";
import { backupUrlFor, publishedUrl } from "@/services/providers/provider-manifest-pin";

const FIRST = publishedUrl("sources.json");
const BACKUP = "https://cdn.jsdelivr.net/gh/KitsuneKode/kunai@published/sources.json";
const never = new AbortController().signal;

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
    const response = await fetchManifestResponse(fetchFn, FIRST, never);
    expect(await response.text()).toBe("from the first");
    expect(asked).toEqual([FIRST]);
  });

  test("takes a missing file as an answer", async () => {
    const { asked, fetchFn } = hosts(async () => new Response("", { status: 404 }));
    expect((await fetchManifestResponse(fetchFn, FIRST, never)).status).toBe(404);
    expect(asked).toEqual([FIRST]);
  });

  test("moves to the backup when the first host fails, refuses or says nothing", async () => {
    const silent: ManifestFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("gave up")));
      });
    for (const first of [
      async () => {
        throw new Error("no route");
      },
      async () => new Response("", { status: 429 }),
      silent,
    ]) {
      const { asked, fetchFn } = hosts(first);
      const response = await fetchManifestResponse(fetchFn, FIRST, never, 1);
      expect(await response.text()).toBe("from the backup");
      expect(asked).toEqual([FIRST, BACKUP]);
    }
  });

  test("stops when the caller gives up", async () => {
    const quit = new AbortController();
    const { asked, fetchFn } = hosts(async () => {
      quit.abort();
      throw new Error("aborted");
    });
    const failure = await fetchManifestResponse(fetchFn, FIRST, quit.signal).catch(String);
    expect(failure).toContain("aborted");
    expect(asked).toEqual([FIRST]);
  });

  test("an operator's own address has no project backup", () => {
    expect(backupUrlFor("https://ops.example/provider-manifest.json")).toBeUndefined();
  });
});
