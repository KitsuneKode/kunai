import { describe, expect, test } from "bun:test";

import { joinRoomFromFlag, readShareLaunch } from "@/app/bootstrap/pending-share-launch";
import type { WatchRoomRef } from "@/domain/share/playback-target-ref";
import { DEFAULT_CONFIG } from "@/services/persistence/ConfigService";

const PLAIN = "kunai://play?cat=tmdb%3A438631&kind=movie";
const INVITE = `${PLAIN}&room=night&rs=syncplay.pl%3A8997`;

describe("a link from the command line", () => {
  test("typed here runs without asking, from the desktop it does not", () => {
    expect(readShareLaunch({ openUrl: PLAIN })).toMatchObject({ launch: { trusted: true } });
    expect(readShareLaunch({ handoffUrl: PLAIN })).toMatchObject({ launch: { trusted: false } });
  });

  test.each([{ openUrl: "nonsense" }, { handoffUrl: "nonsense" }])("%o is refused", (args) => {
    expect(readShareLaunch(args)).toHaveProperty("error");
  });

  test("--join takes a link with a room, or a room alone", () => {
    expect(readShareLaunch({ join: INVITE })).toMatchObject({
      launch: { ref: { room: { name: "night", server: "syncplay.pl:8997" } } },
    });
    expect(readShareLaunch({ join: "syncplay.pl:8995/night" })).toEqual({ launch: null });
  });

  test("--join says when there is no room to join", () => {
    for (const join of [PLAIN, "https://example.org/x", "x".repeat(60)]) {
      expect(readShareLaunch({ join })).toHaveProperty("error");
    }
  });
});

describe("--join", () => {
  const asked = async (join: string, server = "") => {
    const rooms: WatchRoomRef[] = [];
    let kept: WatchRoomRef | null = null;
    await joinRoomFromFlag(
      { join },
      {
        config: { watchTogether: { ...DEFAULT_CONFIG.watchTogether, server } },
        invite: (room) => {
          kept = room;
        },
        answerInvite: async () => {
          if (kept) rooms.push(kept);
        },
      },
    );
    return rooms;
  };

  test("asks about a bare room at once, on the saved server", async () => {
    expect(await asked("night", "home.example:9000")).toEqual([
      { name: "night", server: "home.example:9000", wait: false },
    ]);
  });

  test("leaves a link to ask when its title plays", async () => {
    expect(await asked(INVITE)).toEqual([]);
  });
});
