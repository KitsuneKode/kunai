import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import {
  KANNA_FRAMES,
  kannaStripPath,
  loadKannaStrip,
  mirrorFrames,
} from "@/app-shell/kanna/strips";
import { KANNA_ACTIONS } from "@kunai/design/kanna";

const SITE = path.resolve(import.meta.dir, "../../../../docs");

describe("her strips", () => {
  test("are the same drawings the site has", () => {
    const site = path.join(SITE, "public/brand/kanna");
    const names = readdirSync(site).filter((name) => name.endsWith(".webp"));
    expect(names.map((name) => path.basename(name, ".webp")).toSorted()).toEqual(
      [...KANNA_ACTIONS].toSorted(),
    );
    for (const action of KANNA_ACTIONS) {
      const mine = readFileSync(kannaStripPath(action));
      expect(mine.equals(readFileSync(path.join(site, `${action}.webp`))), action).toBe(true);
    }
    const described: typeof KANNA_FRAMES = JSON.parse(
      readFileSync(path.join(SITE, "lib/kanna-frames.json"), "utf8"),
    );
    expect(KANNA_FRAMES).toEqual(described);
  });

  test("come out at the size of the cells, with every frame in its own square", async () => {
    const strip = await loadKannaStrip("walk", 1, 60);
    const { frames } = KANNA_FRAMES.actions.walk;
    expect(strip?.frames).toBe(frames);
    expect(strip?.rgba.byteLength).toBe(60 * 60 * 4 * frames);
  });

  test("turning her round keeps the order of the frames", () => {
    // Two frames, two pixels wide and high: a b | c d over e f | g h.
    const rgba = new Uint8Array(new Uint32Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer);
    const turned = mirrorFrames({ frames: 2, size: 2, rgba });
    expect([...new Uint32Array(turned.rgba.buffer)]).toEqual([2, 1, 4, 3, 6, 5, 8, 7]);
  });
});
