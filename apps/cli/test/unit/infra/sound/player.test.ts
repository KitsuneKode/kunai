import { describe, expect, test } from "bun:test";

import { createSoundPlayer, type SoundRuntime } from "@/infra/sound/player";

const BYTES = new Uint8Array([1, 2, 3]);

function computer(platform: NodeJS.Platform, has: readonly string[], env: NodeJS.ProcessEnv = {}) {
  const started: string[][] = [];
  const saved: string[] = [];
  const told: string[] = [];
  let killed = 0;
  let speak: () => void = () => {};
  const runtime: SoundRuntime = {
    platform,
    env,
    which: (command) => (has.includes(command) ? `/bin/${command}` : null),
    save: async (path) => void saved.push(path),
    spawn: (command, talk) => {
      started.push([...command]);
      return {
        exited: new Promise(() => {}),
        kill: () => void (killed += 1),
        unref: () => {},
        stdin: talk ? { write: (text) => told.push(text), flush: () => {} } : null,
        stdout: talk
          ? new ReadableStream<Uint8Array>({
              start(controller) {
                speak = () => controller.enqueue(BYTES);
              },
            })
          : null,
      };
    },
  };
  return {
    runtime,
    started,
    saved,
    told,
    killed: () => killed,
    speak: () => speak(),
    player: () => createSoundPlayer("/sounds", runtime),
  };
}

describe("playing a sound", () => {
  test("uses the best player this computer has", async () => {
    for (const [platform, has, command] of [
      ["linux", ["aplay", "pw-play", "mpv"], ["pw-play"]],
      ["linux", ["aplay", "mpv"], ["aplay", "-q"]],
      ["darwin", ["afplay"], ["afplay"]],
    ] as const) {
      const it = computer(platform, has);
      await it.player()?.play("one", () => BYTES);
      expect(it.started).toHaveLength(1);
      expect(it.started[0]?.slice(0, -1)).toEqual([...command]);
      expect(it.started[0]?.at(-1)).toEndWith("one.wav");
    }
  });

  test("Linux without a sound server still has mpv", async () => {
    const it = computer("linux", ["mpv"]);
    await it.player()?.play("one", () => BYTES);
    expect(it.started[0]).toContain("--no-video");
  });

  test("is silent where nobody would hear it", () => {
    expect(computer("linux", []).player()).toBeNull();
    expect(computer("linux", ["pw-play"], { SSH_CONNECTION: "1" }).player()).toBeNull();
    expect(computer("linux", ["pw-play"], { SSH_TTY: "/dev/pts/1" }).player()).toBeNull();
    expect(computer("darwin", ["afplay"], { CI: "1" }).player()).toBeNull();
  });

  test("makes each sound once", async () => {
    const it = computer("linux", ["pw-play"]);
    const player = it.player();
    let made = 0;
    const make = () => {
      made += 1;
      return BYTES;
    };
    await player?.play("one", make);
    await player?.play("one", make);
    expect(made).toBe(1);
    expect(it.saved).toHaveLength(1);
    expect(it.started).toHaveLength(2);
  });

  test("a held key does not start a crowd of players, and quiet stops them all", async () => {
    const it = computer("linux", ["pw-play"]);
    const player = it.player();
    for (let press = 0; press < 40; press += 1) await player?.play("one", () => BYTES);
    expect(it.started).toHaveLength(4);
    player?.quiet();
    expect(it.killed()).toBe(4);
    player?.close();
    await player?.play("one", () => BYTES);
    expect(it.started).toHaveLength(4);
  });

  test("Windows keeps one player open and tells it what to play", async () => {
    const it = computer("win32", ["powershell.exe"]);
    const player = it.player();
    expect(it.started).toHaveLength(1);
    let ready = false;
    const waiting = player?.ready().then(() => (ready = true));
    await Promise.resolve();
    expect(ready).toBe(false);
    it.speak();
    await waiting;
    await player?.play("one", () => BYTES);
    await player?.play("two", () => BYTES);
    expect(it.started).toHaveLength(1);
    expect(it.told.map((line) => line.trim().split(/[\\/]/u).at(-1))).toEqual([
      "one.wav",
      "two.wav",
    ]);
    player?.close();
    expect(it.killed()).toBe(1);
  });

  test("a full disk is silence, not a crash", async () => {
    const it = computer("linux", ["pw-play"]);
    const player = createSoundPlayer("/sounds", {
      ...it.runtime,
      save: () => Promise.reject(new Error("ENOSPC")),
    });
    await player?.play("one", () => BYTES);
    expect(it.started).toHaveLength(0);
  });
});
