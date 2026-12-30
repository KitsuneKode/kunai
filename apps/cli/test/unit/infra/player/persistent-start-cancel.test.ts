import { expect, test } from "bun:test";

import { PersistentMpvSession } from "@/infra/player/PersistentMpvSession";
import { DEFAULT_CONFIG } from "@/services/persistence/ConfigStore";

test.each(["endpoint", "connection"] as const)(
  "cancelling during mpv %s startup never loads the film",
  async (stage) => {
    const cancel = new AbortController();
    const exit = Promise.withResolvers<number>();
    const commands: unknown[] = [];
    const process = {
      exited: exit.promise,
      killed: false,
      exitCode: null,
      kill() {
        this.killed = true;
        exit.resolve(0);
      },
    };
    const session = await PersistentMpvSession.create({
      stream: { url: "https://media.example/film.mp4", headers: {}, timestamp: 1 },
      options: { displayTitle: "Film", primarySubtitle: null, abortSignal: cancel.signal },
      kitsuneConfig: DEFAULT_CONFIG,
      onControlReady: () => {},
      runtime: {
        which: () => "/usr/bin/mpv",
        spawn: () => process,
        waitForIpcEndpoint: async () => {
          if (stage === "endpoint") cancel.abort();
          return true;
        },
        openIpcSession: async () => {
          if (stage === "connection") cancel.abort();
          return {
            async send(command) {
              commands.push(command[0]);
              return { ok: true, command, requestId: 1, response: {} };
            },
            sendUnchecked() {},
            async close() {},
          };
        },
      },
    });
    try {
      expect(commands).not.toContain("loadfile");
      expect(session.isAlive()).toBe(false);
    } finally {
      exit.resolve(0);
      await session.close();
    }
  },
);
