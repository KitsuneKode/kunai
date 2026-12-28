// The room, tied to what this session plays and shows

import { showsEpisodeLabel } from "@/domain/media/content-kind";
import { isPlaybackSessionActive } from "@/domain/session/SessionState";
import type { SessionStateManager } from "@/domain/session/SessionStateManager";
import type { WatchRoomRef } from "@/domain/share/playback-target-ref";
import { cleanName } from "@/domain/together/room";
import type { Watching } from "@/domain/together/watched-file";
import type { EpisodeInfo, TitleInfo } from "@/domain/types";
import type { Logger } from "@/infra/logger/Logger";
import type { PlayerControlService } from "@/infra/player/PlayerControlService";
import { joinSyncplayRoom, type Later } from "@/infra/syncplay/syncplay-client";
import type { ConfigService } from "@/services/persistence/ConfigService";

import { createWatchTogether, type WatchTogether } from "./watch-together";

const OSD_MS = 4_000;
const REASON = "watch-together";

export type SessionDeps = {
  readonly stateManager: Pick<SessionStateManager, "getState" | "dispatch">;
  readonly playerControl: Pick<PlayerControlService, "getActive" | "selectCurrentPlaybackEpisode">;
  readonly config: Pick<ConfigService, "getRaw">;
  readonly logger: Pick<Logger, "debug">;
  /** False for a player Kunai starts and then cannot reach, as on Android. */
  readonly supported: boolean;
  /** Whether to join someone's room, which only the person can say. */
  readonly ask: (room: WatchRoomRef) => Promise<void>;
  /** Play this from wherever the person is, when nothing is playing. */
  readonly open: (launch: { readonly title: TitleInfo; readonly episode: EpisodeInfo }) => void;
};

export type SessionWatchTogether = Omit<WatchTogether, "join" | "startFor"> & {
  readonly supported: boolean;
  /** Join with the name and the choices from Settings. */
  readonly join: (room: WatchRoomRef, password?: string) => void;
  /** Where to start what is being opened, so nobody begins at zero and then jumps. */
  readonly startHere: () => number | null;
  /** A link asked to join a room. Kept until the person can be asked. */
  readonly invite: (room: WatchRoomRef) => void;
  readonly answerInvite: () => Promise<void>;
};

const later: Later = (run, ms) => {
  const timer = setTimeout(run, ms);
  timer.unref();
  return () => clearTimeout(timer);
};

export function createSessionWatchTogether(deps: SessionDeps): SessionWatchTogether {
  const { stateManager, playerControl, config, logger } = deps;
  let invited: WatchRoomRef | null = null;

  const watching = (): Watching | null => {
    const { currentTitle: title, currentEpisode } = stateManager.getState();
    if (!title) return null;
    if (!currentEpisode || !showsEpisodeLabel(title)) return { title: title.name };
    const { season, episode } = currentEpisode;
    return { title: title.name, episode: { season, episode } };
  };

  const together = createWatchTogether({
    connect: joinSyncplayRoom,
    now: Date.now,
    later,
    watching,
    opening: () => isPlaybackSessionActive(stateManager.getState().playbackStatus),
    player: () => {
      const active = playerControl.getActive();
      if (!active?.move || !active.getStatsSnapshot) return null;
      return {
        file: active,
        read: () => {
          const seen = active.getStatsSnapshot?.();
          if (seen?.positionSeconds === undefined) return null;
          return {
            position: seen.positionSeconds,
            duration: seen.durationSeconds ?? 0,
            paused: seen.paused === true,
            loading: seen.seeking === true || seen.pausedForCache === true,
            at: seen.updatedAt / 1_000,
          };
        },
        move: (move) => void active.move?.(move).catch(() => null),
      };
    },
    say: (words) => {
      const active = playerControl.getActive();
      // mpv fills in ${...} and reads backslashes, and these words can come from anyone.
      if (active?.showOsdMessage) {
        void active.showOsdMessage(words.replace(/[$\\{}]/g, ""), OSD_MS).catch(() => {});
      } else {
        stateManager.dispatch({ type: "SET_PLAYBACK_FEEDBACK", note: words });
      }
    },
    goTo: (episode) => {
      const { currentTitle } = stateManager.getState();
      if (playerControl.getActive()) {
        void playerControl.selectCurrentPlaybackEpisode(episode, REASON);
      } else if (currentTitle) {
        deps.open({ title: { ...currentTitle, launchSource: "picked" }, episode });
      }
    },
    log: (what, detail) => logger.debug(`Watch together: ${what}`, detail),
  });

  return {
    ...together,
    supported: deps.supported,
    join: (room, password) => {
      const { name, hideTitle } = config.getRaw().watchTogether;
      together.join({ room, name: cleanName(name), hideTitle, password });
    },
    startHere: () => {
      const mine = watching();
      return mine && together.startFor(mine);
    },
    invite: (room) => {
      invited = room;
    },
    answerInvite: async () => {
      const room = invited;
      invited = null;
      const now = together.getState()?.room;
      if (room && (now?.name !== room.name || now.server !== room.server)) await deps.ask(room);
    },
  };
}
