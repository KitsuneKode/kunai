import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ArtworkMemory } from "@/app-shell/stage/artwork-memory";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function file() {
  const dir = await mkdtemp(join(tmpdir(), "kunai-artwork-"));
  dirs.push(dir);
  return join(dir, "stage-artwork.json");
}

test("the next launch knows a title's picture without asking", async () => {
  const path = await file();
  await new ArtworkMemory(() => path).remember("tmdb:1", { backdrop: "https://x/wide.jpg" });
  expect(await new ArtworkMemory(() => path).recall("tmdb:1")).toEqual({
    backdrop: "https://x/wide.jpg",
    poster: undefined,
  });
});

test("a damaged file is an empty memory, and the next picture repairs it", async () => {
  const path = await file();
  await Bun.write(path, "{ not json");
  const memory = new ArtworkMemory(() => path);
  expect(await memory.recall("tmdb:1")).toBeUndefined();
  await memory.remember("tmdb:1", { poster: "https://x/poster.jpg" });
  expect((await new ArtworkMemory(() => path).recall("tmdb:1"))?.poster).toBe(
    "https://x/poster.jpg",
  );
});

test("the oldest titles make room for new ones", async () => {
  const path = await file();
  const memory = new ArtworkMemory(() => path);
  await Promise.all(
    Array.from({ length: 205 }, (_, id) =>
      memory.remember(`tmdb:${id}`, { poster: `https://x/${id}.jpg` }),
    ),
  );
  const next = new ArtworkMemory(() => path);
  expect(await next.recall("tmdb:0")).toBeUndefined();
  expect((await next.recall("tmdb:204"))?.poster).toBe("https://x/204.jpg");
});
