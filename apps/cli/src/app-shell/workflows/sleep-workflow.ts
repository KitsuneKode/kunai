import { chooseFromListShell } from "@/app-shell/pickers";
import type { Container } from "@/container";
import { SLEEP_MINUTES, sleepWords } from "@/services/playback/sleep-timer";

const WORDS = new Map<number, string>([
  [60, "1 hour"],
  [90, "1 hour and a half"],
]);

/** `/sleep`: how long until the sound fades and playback stops. */
export async function chooseSleepTimer(container: Container): Promise<"handled"> {
  const { sleepTimer, stateManager } = container;
  const state = stateManager.getState();
  const running = sleepWords(sleepTimer.getState());
  const episodes = state.currentTitle?.type === "series" && state.currentEpisode !== null;
  const picked = await chooseFromListShell<number | "episode" | "off">({
    title: "Sleep timer",
    subtitle: running ? `Stops ${running.toLowerCase()}` : "The sound fades, then it stops",
    options: [
      ...(running ? [{ value: "off" as const, label: "Turn it off" }] : []),
      ...SLEEP_MINUTES.map((minutes) => ({
        value: minutes,
        label: WORDS.get(minutes) ?? `${minutes} minutes`,
      })),
      ...(episodes ? [{ value: "episode" as const, label: "When this episode ends" }] : []),
    ],
  });
  if (picked === null) return "handled";
  sleepTimer.set(picked === "off" || picked === "episode" ? null : picked);
  if (episodes) {
    stateManager.dispatch({
      type: "SET_SESSION_STOP_AFTER_CURRENT",
      enabled: picked === "episode",
    });
  }
  return "handled";
}
