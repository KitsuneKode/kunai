import { describe, expect, test } from "bun:test";

import {
  aimOf,
  levelWords,
  nextSpeed,
  type PlayerLevels,
  type PlayerMove,
} from "@/domain/playback/player-move";
import { moveMpv } from "@/infra/player/mpv-remote";
import { createVlcRemote } from "@/infra/player/vlc/vlc-remote";
import type { VlcStatus } from "@/infra/player/vlc/vlc-status";
import type { JsonValue } from "@kunai/types";

type Player = {
  readonly move: (move: PlayerMove) => Promise<PlayerLevels | null>;
  readonly now: () => { paused: boolean; at: number; speed: number };
};

/** Enough of mpv to answer: properties, `cycle`, `add` and `seek`. */
function mpv(): Player {
  const props = new Map<string, JsonValue>([
    ["pause", false],
    ["mute", false],
    ["volume", 70],
    ["speed", 1],
  ]);
  let at = 100;
  const send = async (command: readonly unknown[]) => {
    const [verb, name, value] = command.map(String);
    const key = name ?? "";
    if (verb === "cycle") props.set(key, !props.get(key));
    if (verb === "add") props.set(key, Math.min(130, Number(props.get(key)) + Number(value)));
    if (verb === "set_property")
      props.set(key, value === "true" || (value !== "false" && Number(value)));
    if (verb === "seek") at = value === "relative" ? at + Number(key) : Number(key);
    return {
      ok: true as const,
      command,
      requestId: 1,
      response: { error: "success", data: props.get(key) },
    };
  };
  return {
    move: (move) => moveMpv({ send }, move),
    now: () => ({ paused: props.get("pause") === true, at, speed: Number(props.get("speed")) }),
  };
}

function vlc(): Player {
  let status: VlcStatus = {
    state: "playing",
    positionSeconds: 100,
    durationSeconds: 1_000,
    readBytes: 0,
    displayedPictures: 1,
    rate: 1,
    volume: 179,
    subtitleTrackIds: [],
  };
  const move = createVlcRemote({
    status: async () => status,
    seekTo: async (positionSeconds) => {
      status = { ...status, positionSeconds };
    },
    command: async (query) => {
      const asked = new URLSearchParams(query);
      const value = Number(asked.get("val"));
      if (asked.get("command") === "pl_pause")
        status = { ...status, state: status.state === "paused" ? "playing" : "paused" };
      if (asked.get("command") === "pl_forcepause") status = { ...status, state: "paused" };
      if (asked.get("command") === "pl_forceresume") status = { ...status, state: "playing" };
      if (asked.get("command") === "volume") status = { ...status, volume: value };
      if (asked.get("command") === "rate") status = { ...status, rate: value };
    },
  });
  return {
    move,
    now: () => ({
      paused: status.state === "paused",
      at: status.positionSeconds,
      speed: status.rate,
    }),
  };
}

describe.each([
  ["mpv", mpv],
  ["VLC", vlc],
] as const)("the remote drives %s", (_name, open) => {
  test("pause and carry on", async () => {
    const player = open();
    await player.move({ kind: "pause" });
    expect(player.now().paused).toBe(true);
    await player.move({ kind: "pause" });
    expect(player.now().paused).toBe(false);
  });

  test("jump from here, and go to a place", async () => {
    const player = open();
    await player.move({ kind: "jump", by: -10 });
    expect(player.now().at).toBe(90);
    await player.move({ kind: "go", to: 640 });
    expect(player.now().at).toBe(640);
  });

  test("volume says where it is, and stops at the top", async () => {
    const player = open();
    expect(await player.move({ kind: "volume", by: 5 })).toEqual({ volume: 75 });
    for (let press = 0; press < 20; press += 1) await player.move({ kind: "volume", by: 5 });
    expect(await player.move({ kind: "volume", by: 5 })).toEqual({ volume: 130 });
  });

  test("a level is asked for, set exactly, and asked for again", async () => {
    const player = open();
    expect(await player.move({ kind: "level" })).toEqual({ volume: 70 });
    await player.move({ kind: "level", volume: 0 });
    expect(await player.move({ kind: "level" })).toEqual({ volume: 0 });
  });

  test("a hold or a rate lands the same however often it is sent", async () => {
    const player = open();
    for (let time = 0; time < 2; time += 1) {
      await player.move({ kind: "hold", paused: true });
      await player.move({ kind: "rate", rate: 0.95 });
    }
    expect(player.now()).toMatchObject({ paused: true, speed: 0.95 });
    await player.move({ kind: "hold", paused: false });
    expect(player.now().paused).toBe(false);
  });

  test("speed goes in steps and back to normal", async () => {
    const player = open();
    expect(await player.move({ kind: "speed", step: 1 })).toEqual({ speed: 1.25 });
    expect(await player.move({ kind: "speed", step: 1 })).toEqual({ speed: 1.5 });
    await player.move({ kind: "speed", step: 0 });
    expect(player.now().speed).toBe(1);
  });
});

test("a player that is gone takes no move", async () => {
  expect(await moveMpv(null, { kind: "pause" })).toBeNull();
  const refuses = {
    send: async (command: readonly unknown[]) => ({
      ok: false as const,
      command,
      requestId: 1,
      error: "session closed",
    }),
  };
  expect(await moveMpv(refuses, { kind: "volume", by: 5 })).toBeNull();
  expect(await moveMpv(refuses, { kind: "level", volume: 5 })).toBeNull();
});

test("a jump stays inside the video, short of its end", () => {
  expect(aimOf({ kind: "jump", by: -30 }, 10, 600)).toBe(0);
  expect(aimOf({ kind: "jump", by: 60 }, 590, 600)).toBe(599);
  expect(aimOf({ kind: "pause" }, 10, 600)).toBeNull();
});

test("speed stops at both ends", () => {
  expect(nextSpeed(3, 1)).toBe(3);
  expect(nextSpeed(0.5, -1)).toBe(0.5);
  expect(nextSpeed(1.1, 1)).toBe(1.25);
});

test("changes you hear are said in words", () => {
  expect(levelWords({ volume: 70.4 })).toBe("Volume 70%");
  expect(levelWords({ speed: 1.5 })).toBe("1.5× speed");
  expect(levelWords({})).toBeNull();
});
