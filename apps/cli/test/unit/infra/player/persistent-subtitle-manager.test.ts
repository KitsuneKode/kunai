import { describe, expect, test } from "bun:test";

import type { MpvIpcCommandResult, MpvIpcSession } from "@/infra/player/mpv-ipc";
import { PersistentSubtitleManager } from "@/infra/player/persistent-subtitle-manager";

function createFakeIpc(failCommand?: string): {
  ipc: MpvIpcSession;
  commands: readonly unknown[][];
  timeouts: readonly (number | undefined)[];
} {
  const commands: unknown[][] = [];
  const timeouts: (number | undefined)[] = [];
  const ipc: MpvIpcSession = {
    async send(command, timeoutMs) {
      commands.push([...command]);
      timeouts.push(timeoutMs);
      const ok = command[0] !== failCommand;
      return ok
        ? ({
            ok: true,
            command,
            requestId: commands.length,
            response: {},
          } satisfies MpvIpcCommandResult)
        : ({
            ok: false,
            command,
            requestId: commands.length,
            error: "failed",
          } satisfies MpvIpcCommandResult);
    },
    sendUnchecked(command) {
      commands.push([...command]);
    },
    async close() {},
  };
  return { ipc, commands, timeouts };
}

async function fakeLocalize(url: string): Promise<string | null> {
  const prefix = "https://subs.example/";
  return url.startsWith(prefix) ? `/local/${url.slice(prefix.length)}` : null;
}

describe("PersistentSubtitleManager", () => {
  test("a track picked while the subtitle downloads stays picked", async () => {
    const { ipc, commands } = createFakeIpc();
    const manager = new PersistentSubtitleManager(
      () => true,
      async (url) => {
        manager.noteSelectedSubtitle(3);
        return fakeLocalize(url);
      },
    );
    await manager.replaceSubtitleInventory(ipc, "https://subs.example/main.vtt");
    expect(commands).toEqual([["sub-add", "/local/main.vtt", "auto", "", ""]]);
  });

  test("accepts a verified local primary subtitle during persistent replacement", async () => {
    const { ipc, commands } = createFakeIpc();
    const manager = new PersistentSubtitleManager();

    await (
      manager.replaceSubtitleInventory as unknown as (
        ipc: MpvIpcSession,
        primarySubtitle: string,
        subtitleTracks: undefined,
        onAttached: undefined,
        primarySubtitleKind: "local",
      ) => Promise<void>
    )(ipc, "/media/episode-2.en.srt", undefined, undefined, "local");

    expect(commands).toEqual([["sub-add", "/media/episode-2.en.srt", "select", "", ""]]);
  });

  test("skips local subtitle targets on remote persistent playback", async () => {
    const { ipc, commands } = createFakeIpc();
    const manager = new PersistentSubtitleManager(() => true, fakeLocalize);
    const result = await manager.attachSubtitles(ipc, {
      primarySubtitle: "file:///etc/passwd",
      subtitleTracks: [
        { url: "file:///etc/shadow", language: "bad" },
        { url: "https://subs.example/en.vtt", language: "en" },
      ],
    });

    expect(result).toEqual({ status: "attached", attachedCount: 1 });
    expect(commands).toEqual([["sub-add", "/local/en.vtt", "auto", "", "en"]]);
  });

  test("removes only cached external subtitle ids", async () => {
    const { ipc, commands } = createFakeIpc();
    const manager = new PersistentSubtitleManager();

    manager.updateTrackList([
      { id: 1, type: "sub", external: false },
      { id: 2, type: "sub", external: true },
      { id: 3, type: "audio", external: true },
      { id: 4, type: "sub", external: true },
    ]);

    await manager.removeExternalSubtitles(ipc);

    expect(commands).toEqual([
      ["sub-remove", 2],
      ["sub-remove", 4],
    ]);
  });

  test("drops a rejected sub-remove instead of replaying it or blocking the rest", async () => {
    const { ipc, commands } = createFakeIpc("sub-remove");
    const manager = new PersistentSubtitleManager();
    manager.updateTrackList([
      { id: 2, type: "sub", external: true },
      { id: 4, type: "sub", external: true },
    ]);

    await expect(manager.removeExternalSubtitles(ipc)).resolves.toBe(true);

    expect(commands).toEqual([
      ["sub-remove", 2],
      ["sub-remove", 4],
    ]);
    expect(manager.cachedExternalSubtitleIds()).toEqual([]);
  });

  test("keeps only a timed-out sub-remove for the next cycle", async () => {
    const commands: unknown[][] = [];
    let timedOut = false;
    const ipc: MpvIpcSession = {
      async send(command) {
        commands.push([...command]);
        if (command[0] === "sub-remove" && command[1] === 4 && !timedOut) {
          timedOut = true;
          return { ok: false, command, requestId: commands.length, error: "timeout" };
        }
        return { ok: true, command, requestId: commands.length, response: {} };
      },
      sendUnchecked() {},
      async close() {},
    };
    const manager = new PersistentSubtitleManager();
    manager.updateTrackList([
      { id: 2, type: "sub", external: true },
      { id: 4, type: "sub", external: true },
    ]);

    await expect(manager.removeExternalSubtitles(ipc)).resolves.toBe(true);
    expect(manager.cachedExternalSubtitleIds()).toEqual([4]);

    await expect(manager.removeExternalSubtitles(ipc)).resolves.toBe(true);
    expect(commands).toEqual([
      ["sub-remove", 2],
      ["sub-remove", 4],
      ["sub-remove", 4],
    ]);
    expect(manager.cachedExternalSubtitleIds()).toEqual([]);
  });

  test("a track mpv never answers for is tried twice, not at every episode", async () => {
    const commands: unknown[][] = [];
    const ipc: MpvIpcSession = {
      async send(command) {
        commands.push([...command]);
        return { ok: false, command, requestId: commands.length, error: "timeout" };
      },
      sendUnchecked() {},
      async close() {},
    };
    const manager = new PersistentSubtitleManager();
    manager.updateTrackList([{ id: 4, type: "sub", external: true }]);

    for (let episode = 0; episode < 4; episode += 1) await manager.removeExternalSubtitles(ipc);

    expect(commands).toEqual([
      ["sub-remove", 4],
      ["sub-remove", 4],
    ]);
  });

  test("a track list that arrives during removal is kept", async () => {
    const manager = new PersistentSubtitleManager();
    const ipc: MpvIpcSession = {
      async send(command) {
        manager.updateTrackList([
          { id: 2, type: "sub", external: true },
          { id: 9, type: "sub", external: true },
        ]);
        return { ok: true, command, requestId: 1, response: {} };
      },
      sendUnchecked() {},
      async close() {},
    };
    manager.updateTrackList([{ id: 2, type: "sub", external: true }]);

    await manager.removeExternalSubtitles(ipc);

    expect(manager.cachedExternalSubtitleIds()).toEqual([9]);
  });

  test("replacement still attaches when mpv refuses a stale sub-remove", async () => {
    const { ipc, commands } = createFakeIpc("sub-remove");
    const manager = new PersistentSubtitleManager(() => true, fakeLocalize);
    manager.updateTrackList([{ id: 7, type: "sub", external: true }]);

    await manager.replaceSubtitleInventory(ipc, "https://subs.example/main.vtt", [
      {
        url: "https://subs.example/main.vtt",
        display: "English",
        language: "en",
        sourceKind: "external",
        sourceName: "provider",
      },
    ]);

    expect(commands).toEqual([
      ["sub-remove", 7],
      ["sub-add", "/local/main.vtt", "select", "English", "en"],
    ]);
  });

  test("a closed session skips the replacement attach and keeps the ids", async () => {
    const commands: unknown[][] = [];
    const ipc: MpvIpcSession = {
      async send(command) {
        commands.push([...command]);
        return {
          ok: false,
          command,
          requestId: commands.length,
          error: "socket error",
          sessionEnded: true,
        };
      },
      sendUnchecked() {},
      async close() {},
    };
    const manager = new PersistentSubtitleManager(() => true, fakeLocalize);
    manager.updateTrackList([
      { id: 2, type: "sub", external: true },
      { id: 4, type: "sub", external: true },
    ]);

    await manager.replaceSubtitleInventory(ipc, "https://subs.example/main.vtt", [
      {
        url: "https://subs.example/main.vtt",
        display: "English",
        language: "en",
        sourceKind: "external",
        sourceName: "provider",
      },
    ]);

    expect(commands).toEqual([["sub-remove", 2]]);
    expect(manager.cachedExternalSubtitleIds()).toEqual([2, 4]);
  });

  test("successful removal clears the cached external ids instead of replaying them", async () => {
    const { ipc, commands } = createFakeIpc();
    const manager = new PersistentSubtitleManager();
    manager.updateTrackList([{ id: 7, type: "sub", external: true }]);

    await expect(manager.removeExternalSubtitles(ipc)).resolves.toBe(true);
    await expect(manager.removeExternalSubtitles(ipc)).resolves.toBe(true);

    expect(commands).toEqual([["sub-remove", 7]]);
    expect(manager.cachedExternalSubtitleIds()).toEqual([]);
  });

  test("replaces subtitle inventory and reports attached count", async () => {
    const { ipc, commands } = createFakeIpc();
    const manager = new PersistentSubtitleManager(() => true, fakeLocalize);
    manager.updateTrackList([{ id: 7, type: "sub", external: true }]);
    const attachedCounts: number[] = [];

    await manager.replaceSubtitleInventory(
      ipc,
      "https://subs.example/main.vtt",
      [
        {
          url: "https://subs.example/main.vtt",
          display: "English",
          language: "en",
          sourceKind: "external",
          sourceName: "provider",
        },
        {
          url: "https://subs.example/alt.vtt",
          display: "Spanish",
          language: "es",
          sourceKind: "external",
          sourceName: "provider",
        },
      ],
      (count) => attachedCounts.push(count),
    );

    expect(commands).toEqual([
      ["sub-remove", 7],
      ["sub-add", "/local/main.vtt", "select", "English", "en"],
      ["sub-add", "/local/alt.vtt", "auto", "Spanish", "es"],
    ]);
    expect(attachedCounts).toEqual([2]);
  });

  test("stops replacement when its generation retires during subtitle removal", async () => {
    let current = true;
    const commands: unknown[][] = [];
    const ipc: MpvIpcSession = {
      async send(command) {
        commands.push([...command]);
        if (command[0] === "sub-remove") current = false;
        return { ok: true, command, requestId: commands.length, response: {} };
      },
      sendUnchecked() {},
      async close() {},
    };
    const manager = new PersistentSubtitleManager();
    manager.updateTrackList([{ id: 7, type: "sub", external: true }]);

    await manager.replaceSubtitleInventory(
      ipc,
      "https://subs.example/main.vtt",
      [{ url: "https://subs.example/alt.vtt", language: "es" }],
      undefined,
      "remote",
      () => current,
    );

    expect(commands).toEqual([["sub-remove", 7]]);
  });

  test("uses a longer mpv deadline for remote subtitle attachment", async () => {
    const { ipc, timeouts } = createFakeIpc();
    const manager = new PersistentSubtitleManager(() => true, fakeLocalize);

    await manager.attachSubtitles(ipc, {
      primarySubtitle: "https://subs.example/main.vtt",
      subtitleTracks: [
        {
          url: "https://subs.example/main.vtt",
          display: "English",
          language: "en",
          sourceKind: "external",
          sourceName: "provider",
        },
      ],
    });

    expect(timeouts).toEqual([8_000]);
  });

  test("late subtitle attachment classifies missing ipc", async () => {
    const manager = new PersistentSubtitleManager();

    await expect(
      manager.attachSubtitles(null, { primarySubtitle: "https://subs.example/main.vtt" }),
    ).resolves.toEqual({
      status: "no-ipc",
      attachedCount: 0,
    });
  });

  test("late subtitle attachment classifies failed sub-add commands", async () => {
    const { ipc } = createFakeIpc("sub-add");
    const manager = new PersistentSubtitleManager(() => true, fakeLocalize);

    const result = await manager.attachSubtitles(ipc, {
      primarySubtitle: "https://subs.example/main.vtt",
      subtitleTracks: [
        {
          url: "https://subs.example/main.vtt",
          display: "English",
          language: "en",
          sourceKind: "external",
          sourceName: "provider",
        },
      ],
    });

    expect(result).toEqual({
      status: "sub-add-failed",
      attachedCount: 0,
      failedTrack: "primary",
    });
  });
});

test("Off retains subtitle inventory without selecting it", async () => {
  const { ipc, commands } = createFakeIpc();
  const manager = new PersistentSubtitleManager(() => false, fakeLocalize);
  const result = await manager.attachSubtitles(ipc, {
    primarySubtitle: "https://subs.example/en.vtt",
    subtitleTracks: [{ url: "https://subs.example/es.vtt", language: "es" }],
  });
  expect(result).toEqual({ status: "attached", attachedCount: 2 });
  expect(
    commands
      .filter((command) => command[0] === "sub-add")
      .every((command) => command[2] === "auto"),
  ).toBe(true);
  expect(commands.at(-1)).toEqual(["set_property", "sid", "no"]);
});

test("Off selected while a late attachment is pending wins over its completion", async () => {
  let enabled = true;
  const { ipc, commands } = createFakeIpc();
  const originalSend = ipc.send;
  ipc.send = async (command, timeout) => {
    const result = await originalSend(command, timeout);
    if (command[0] === "sub-add") enabled = false;
    return result;
  };
  const manager = new PersistentSubtitleManager(() => enabled, fakeLocalize);
  await manager.attachSubtitles(ipc, { primarySubtitle: "https://subs.example/en.vtt" });
  expect(commands.at(-1)).toEqual(["set_property", "sid", "no"]);
});

describe("PersistentSubtitleManager guarded resolver", () => {
  test("IPC carries only resolved local paths; refused tracks are skipped", async () => {
    const { ipc, commands } = createFakeIpc();
    const manager = new PersistentSubtitleManager(
      () => true,
      async (url) =>
        url === "https://subs.example/good.srt" ? "/tmp/kunai-addon-subs-x/0.srt" : null,
    );

    await manager.replaceSubtitleInventory(ipc, "https://subs.example/good.srt", [
      {
        url: "https://subs.example/good.srt",
        display: "English",
        language: "en",
      },
      {
        url: "https://subs.example/bad.srt",
        display: "Bad",
        language: "fr",
      },
    ]);

    const subAdds = commands.filter((command) => command[0] === "sub-add");
    expect(subAdds).toEqual([
      ["sub-add", "/tmp/kunai-addon-subs-x/0.srt", "select", "English", "en"],
    ]);
    expect(commands.join(" ")).not.toContain("subs.example");
  });

  test("attachSubtitles resolves the primary and skips a refused additional", async () => {
    const { ipc, commands } = createFakeIpc();
    const manager = new PersistentSubtitleManager(
      () => true,
      async (url) =>
        url === "https://subs.example/good.srt" ? "/tmp/kunai-addon-subs-x/1.srt" : null,
    );

    const result = await manager.attachSubtitles(ipc, {
      primarySubtitle: "https://subs.example/good.srt",
      subtitleTracks: [
        { url: "https://subs.example/good.srt", display: "English", language: "en" },
        { url: "https://subs.example/bad.srt", display: "Bad", language: "fr" },
      ],
    });

    expect(result.status).toBe("attached");
    expect(commands.filter((command) => command[0] === "sub-add")).toEqual([
      ["sub-add", "/tmp/kunai-addon-subs-x/1.srt", "select", "English", "en"],
    ]);
    expect(commands.join(" ")).not.toContain("subs.example");
  });

  test("a resolver cannot put a remote URL on IPC", async () => {
    const { ipc, commands } = createFakeIpc();
    const manager = new PersistentSubtitleManager(
      () => true,
      async (url) => url,
    );

    await manager.replaceSubtitleInventory(ipc, "https://subs.example/remote.srt");

    expect(commands).toEqual([]);
  });
});

describe("PersistentSubtitleManager generation guard", () => {
  test("replaceSubtitleInventory sends nothing when its generation retires before the primary send", async () => {
    let isCurrent = true;
    const { ipc, commands } = createFakeIpc();
    const manager = new PersistentSubtitleManager();

    const pending = manager.replaceSubtitleInventory(
      ipc,
      "https://subs.example/main.vtt",
      [{ url: "https://subs.example/main.vtt" }],
      undefined,
      "remote",
      () => isCurrent,
    );
    await Promise.resolve();
    isCurrent = false;
    await pending;

    expect(commands).toEqual([]);
  });

  test("attachSubtitles sends nothing when its generation retires before the primary resolves", async () => {
    let isCurrent = true;
    const { ipc, commands } = createFakeIpc();
    const manager = new PersistentSubtitleManager();

    const pending = manager.attachSubtitles(
      ipc,
      { primarySubtitle: "https://subs.example/main.vtt" },
      () => isCurrent,
    );
    isCurrent = false;
    const result = await pending;

    expect(result).toEqual({ status: "none-requested", attachedCount: 0 });
    expect(commands).toEqual([]);
  });
});

test("a track picked during a late download stays selected when the download finishes", async () => {
  const { ipc, commands } = createFakeIpc();
  const manager = new PersistentSubtitleManager(
    () => true,
    async (url) => {
      manager.noteSelectedSubtitle(3);
      return fakeLocalize(url);
    },
  );
  await manager.attachSubtitles(
    ipc,
    { primarySubtitle: "https://subs.example/late.vtt" },
    () => true,
    manager.shouldSelectLatePrimary(),
  );
  expect(commands[0]?.slice(0, 3)).toEqual(["sub-add", "/local/late.vtt", "auto"]);
});
