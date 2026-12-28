import type { ActivePlayerControl } from "./PlayerControlService";

/**
 * Stop is authoritative, so `retire` runs *before* the command leaves for the
 * player. Otherwise the events a player sends while quitting (end of file, a
 * last progress tick, a finished reconnect) would still look current and could
 * revive a session the user just stopped.
 */
export function beforeStopping(
  control: ActivePlayerControl,
  retire: (what: "player" | "file") => void,
): ActivePlayerControl {
  return {
    ...control,
    stop: async (reason?: string) => {
      retire("player");
      await control.stop(reason);
    },
    ...(control.stopCurrentFile
      ? {
          stopCurrentFile: async (reason?: string) => {
            retire("file");
            await control.stopCurrentFile?.(reason);
          },
        }
      : null),
  };
}
