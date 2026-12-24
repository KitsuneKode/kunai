import { describe, expect, test } from "bun:test";

import type { AutoNextNotice } from "@/domain/playback/auto-next-notice";
import { createInitialState, type SessionState } from "@/domain/session/SessionState";
import { stopForSleep } from "@/services/playback/session-sleep-timer";

const LANGUAGES = {
  anime: { audio: "original", subtitle: "en" },
  series: { audio: "original", subtitle: "en" },
  movie: { audio: "original", subtitle: "en" },
};
const COUNTDOWN: AutoNextNotice = {
  label: "Episode 5",
  kind: "episode",
  secondsLeft: 4,
  secondsTotal: 10,
};

async function sleep(during: { playing?: boolean; autoNext?: AutoNextNotice }): Promise<string[]> {
  const did: string[] = [];
  const state: SessionState = {
    ...createInitialState("movy", "hianime", LANGUAGES),
    autoNext: during.autoNext ?? null,
  };
  await stopForSleep({
    stateManager: {
      getState: () => state,
      dispatch: (event) => {
        did.push(event.type === "SET_AUTO_NEXT" ? `countdown ${event.notice?.answer}` : event.type);
      },
    },
    playerControl: {
      getActive: () => (during.playing ? { id: "film", stop: async () => {} } : null),
      stopCurrentPlayback: async (reason) => {
        did.push(`stop ${reason}`);
        return true;
      },
    },
    workControl: {
      cancelActive: (reason) => {
        did.push(`cancel ${reason}`);
        return true;
      },
    },
  });
  return did;
}

describe("falling asleep", () => {
  test("while something plays, it stops there and nothing follows it", async () => {
    expect(await sleep({ playing: true })).toEqual([
      "SET_SESSION_STOP_AFTER_CURRENT",
      "stop sleep-timer",
    ]);
  });

  test("while the next episode counts down, the countdown stops", async () => {
    expect(await sleep({ autoNext: COUNTDOWN })).toEqual(["countdown stop"]);
  });

  test("a countdown that was already answered is left alone", async () => {
    expect(await sleep({ autoNext: { ...COUNTDOWN, answer: "stop" } })).toEqual([]);
  });

  test("while a stream is still being found, the search stops", async () => {
    expect(await sleep({})).toEqual(["cancel sleep-timer"]);
  });
});
