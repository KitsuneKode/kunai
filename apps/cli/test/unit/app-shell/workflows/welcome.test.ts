import { afterEach, describe, expect, test } from "bun:test";

import {
  forceCloseRootContent,
  forceSettleAllRootContent,
  getRootContentSession,
  subscribeRootContentSession,
} from "@/app-shell/root-content-state";
import { playOpeningOnce } from "@/app-shell/workflows/welcome";
import type { Container } from "@/container";
import { ConfigServiceImpl } from "@/services/persistence/ConfigServiceImpl";
import type { ConfigStore } from "@/services/persistence/ConfigStore";
import type { KitsuneConfig } from "@kunai/config";

afterEach(() => void forceCloseRootContent(null));

class Disk implements ConfigStore {
  constructor(public saved: Partial<KitsuneConfig> = {}) {}
  load = async () => this.saved;
  save = async (config: Partial<KitsuneConfig>) => void (this.saved = { ...config });
  reset = async () => void (this.saved = {});
}

async function start(disk: Disk, hasTarget = false) {
  const config = await ConfigServiceImpl.load(disk);
  // SAFETY: only what the opening reads before anyone answers.
  const container = { config } as never as Container;
  const done = playOpeningOnce(container, hasTarget);
  const playing = await Promise.race([
    done.then(() => false),
    new Promise<true>((resolve) => {
      const stop = subscribeRootContentSession(() => {
        if (!getRootContentSession()) return;
        stop();
        resolve(true);
      });
    }),
  ]);
  forceSettleAllRootContent("test");
  await done;
  await config.flushPending();
  return { playing, config };
}

describe("when the opening plays", () => {
  test("the first time, and not the second", async () => {
    const disk = new Disk();
    expect((await start(disk)).playing).toBe(true);
    // It counts from the moment it starts: quitting in the middle is an answer too.
    expect(disk.saved.openingSeen).toBe(true);
    expect((await start(disk)).playing).toBe(false);
  });

  test("not in front of a title someone asked for, and it is not used up", async () => {
    const disk = new Disk();
    expect((await start(disk, true)).playing).toBe(false);
    expect((await start(disk)).playing).toBe(true);
  });

  test("not after an update, for someone who already has settings", async () => {
    expect((await start(new Disk({ theme: "nord" }))).playing).toBe(false);
  });

  test("never answers the question about counting installs", async () => {
    const disk = new Disk();
    const { config } = await start(disk);
    expect(config.analytics).toBe("unset");
    expect(config.installId).toBe("");
    expect(disk.saved.installId ?? "").toBe("");
  });
});
