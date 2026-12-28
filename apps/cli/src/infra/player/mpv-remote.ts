import { nextSpeed, type PlayerLevels, type PlayerMove } from "@/domain/playback/player-move";
import { isJsonNumber } from "@kunai/types";

import type { MpvIpcSession } from "./mpv-ipc";

/** Carry out one remote move in mpv. Null when mpv is not listening. */
export async function moveMpv(
  ipc: Pick<MpvIpcSession, "send"> | null,
  move: PlayerMove,
): Promise<PlayerLevels | null> {
  if (!ipc) return null;
  const read = async (name: string): Promise<number | undefined> => {
    const answer = await ipc.send(["get_property", name]);
    return answer.ok && isJsonNumber(answer.response.data) ? answer.response.data : undefined;
  };
  const say = async (command: readonly unknown[]): Promise<boolean> => (await ipc.send(command)).ok;
  switch (move.kind) {
    case "pause":
      return (await say(["cycle", "pause"])) ? {} : null;
    case "jump":
      return (await say(["seek", move.by, "relative"])) ? {} : null;
    case "go":
      return (await say(["seek", move.to, "absolute"])) ? {} : null;
    case "hold":
      return (await say(["set_property", "pause", move.paused])) ? {} : null;
    case "rate":
      return (await say(["set_property", "speed", move.rate])) ? { speed: move.rate } : null;
    case "volume": {
      await say(["set_property", "mute", false]);
      // mpv keeps this inside its own limits, which the user may have changed.
      if (!(await say(["add", "volume", move.by]))) return null;
      return { volume: await read("volume") };
    }
    case "level":
      if (move.volume !== undefined && !(await say(["set_property", "volume", move.volume]))) {
        return null;
      }
      return { volume: await read("volume") };
    case "speed": {
      const speed = nextSpeed((await read("speed")) ?? 1, move.step);
      return (await say(["set_property", "speed", speed])) ? { speed } : null;
    }
  }
}
