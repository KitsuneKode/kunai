import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readKannaMemory, writeKannaMemory } from "@/infra/storage/kanna-memory";

describe("what Kanna remembers", () => {
  test("survives a restart, and nonsense is forgotten", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kunai-kanna-"));
    const path = join(dir, "kanna.json");
    try {
      expect(await readKannaMemory(path)).toBeUndefined();
      const memory = { pets: 3, lastSeen: 12, spot: { ledge: "33.0", at: 0.5 } };
      writeKannaMemory(memory, path);
      // Already there, with nothing left beside it: the window may close now.
      expect(readdirSync(dir)).toEqual(["kanna.json"]);
      expect(await readKannaMemory(path)).toEqual(memory);
      await Bun.write(path, '{"pets":"lots"}');
      expect(await readKannaMemory(path)).toBeUndefined();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a profile that cannot be written is not an error", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kunai-kanna-"));
    try {
      // A file where the folder should be cannot be written on any system.
      const file = join(dir, "not-a-folder");
      await Bun.write(file, "");
      const path = join(file, "kanna.json");
      writeKannaMemory({ pets: 0, lastSeen: 0, spot: null }, path);
      expect(await readKannaMemory(path)).toBeUndefined();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
