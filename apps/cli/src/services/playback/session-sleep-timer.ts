import type { SessionStateManager } from "@/domain/session/SessionStateManager";
import type { PlayerControlService } from "@/infra/player/PlayerControlService";
import type { WorkControlService } from "@/infra/work/WorkControlService";

import { createSleepTimer, type SleepTimer } from "./sleep-timer";

const REASON = "sleep-timer";

type Session = {
  readonly stateManager: Pick<SessionStateManager, "getState" | "dispatch">;
  readonly playerControl: Pick<PlayerControlService, "getActive" | "stopCurrentPlayback">;
  readonly workControl: Pick<WorkControlService, "cancelActive">;
};

/** The sleep timer, tied to whatever this session is playing. */
export function createSessionSleepTimer(session: Session): SleepTimer {
  return createSleepTimer({
    player: () => {
      const active = session.playerControl.getActive();
      return active?.move ? (move) => active.move?.(move) ?? Promise.resolve(null) : null;
    },
    stop: () => stopForSleep(session),
  });
}

/** Stop whatever is going on: a video, a countdown to the next one, or a search for a stream. */
export async function stopForSleep(session: Session): Promise<void> {
  const { stateManager, playerControl, workControl } = session;
  const { autoNext } = stateManager.getState();
  if (autoNext) {
    if (!autoNext.answer) {
      stateManager.dispatch({ type: "SET_AUTO_NEXT", notice: { ...autoNext, answer: "stop" } });
    }
  } else if (playerControl.getActive()) {
    // Leaving close to the end can count as finishing, which would start the next one.
    stateManager.dispatch({ type: "SET_SESSION_STOP_AFTER_CURRENT", enabled: true });
    await playerControl.stopCurrentPlayback(REASON);
  } else {
    workControl.cancelActive(REASON);
  }
}
