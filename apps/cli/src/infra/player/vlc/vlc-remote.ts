import { nextSpeed, type PlayerLevels, type PlayerMove } from "@/domain/playback/player-move";

import type { VlcStatus } from "./vlc-status";

/** VLC counts 256 as full volume, and boosts to twice that. mpv stops at 130%. */
const FULL = 256;
const LOUDEST = 130;

export type VlcRemote = (move: PlayerMove) => Promise<PlayerLevels | null>;

/** Remote moves through VLC's web interface. */
export function createVlcRemote(vlc: {
  readonly status: () => Promise<VlcStatus | null>;
  readonly command: (query: string) => Promise<void>;
  readonly seekTo: (seconds: number) => Promise<void>;
}): VlcRemote {
  return async (move) => {
    if (move.kind === "pause") {
      await vlc.command("command=pl_pause");
      return {};
    }
    if (move.kind === "hold") {
      await vlc.command(`command=${move.paused ? "pl_forcepause" : "pl_forceresume"}`);
      return {};
    }
    if (move.kind === "rate") {
      await vlc.command(`command=rate&val=${move.rate}`);
      return { speed: move.rate };
    }
    if (move.kind === "go") {
      await vlc.seekTo(move.to);
      return {};
    }
    const status = await vlc.status();
    if (!status) return null;
    switch (move.kind) {
      case "jump":
        await vlc.seekTo(Math.max(0, status.positionSeconds + move.by));
        return {};
      case "volume": {
        const now = Math.round((status.volume / FULL) * 100);
        const volume = Math.max(0, Math.min(LOUDEST, now + move.by));
        await vlc.command(`command=volume&val=${Math.round((volume / 100) * FULL)}`);
        return { volume };
      }
      case "level": {
        if (move.volume === undefined) return { volume: Math.round((status.volume / FULL) * 100) };
        await vlc.command(`command=volume&val=${Math.round((move.volume / 100) * FULL)}`);
        return { volume: move.volume };
      }
      case "speed": {
        const speed = nextSpeed(status.rate, move.step);
        await vlc.command(`command=rate&val=${speed}`);
        return { speed };
      }
    }
  };
}
