import type { AutoNextNotice } from "@/domain/playback/auto-next-notice";
import type { SessionStateManager } from "@/domain/session/SessionStateManager";

/** "skipped" ends the wait early; "instead" plays the skipped episode rather than the next. */
export type AutoplayAdvanceCountdownResult = "continue" | "cancelled" | "skipped" | "instead";

/** Seconds. Long enough to read the next title and reach for a key, short enough to binge. */
const AUTO_NEXT_SECONDS = 5;

type AdvanceCountdownOptions = {
  readonly seconds?: number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly onTick: (remainingSeconds: number) => void;
  readonly isCancelled: () => boolean;
  readonly shouldSkip?: () => boolean;
  readonly signal?: AbortSignal;
};

export async function runAutoplayAdvanceCountdown(
  options: AdvanceCountdownOptions,
): Promise<AutoplayAdvanceCountdownResult> {
  const seconds = Math.max(0, Math.floor(options.seconds ?? AUTO_NEXT_SECONDS));
  for (let remaining = seconds; remaining > 0; remaining--) {
    if (options.signal?.aborted || options.isCancelled()) return "cancelled";
    options.onTick(remaining);
    if (options.shouldSkip?.()) return "skipped";
    await options.sleep(1_000);
    if (options.shouldSkip?.()) return "skipped";
  }
  if (options.signal?.aborted || options.isCancelled()) return "cancelled";
  return "continue";
}

/**
 * The same countdown, published so the shell can draw it. Once it runs out the
 * notice stays until the next thing takes the screen, which clears it.
 */
export async function runVisibleAdvanceCountdown(
  stateManager: Pick<SessionStateManager, "dispatch" | "getState" | "subscribe">,
  {
    next,
    ...options
  }: Omit<AdvanceCountdownOptions, "sleep"> & {
    readonly next: Pick<AutoNextNotice, "kind" | "label" | "skipped">;
    readonly sleep?: AdvanceCountdownOptions["sleep"];
  },
): Promise<AutoplayAdvanceCountdownResult> {
  const publish = (secondsLeft: number) =>
    stateManager.dispatch({
      type: "SET_AUTO_NEXT",
      notice: { ...next, secondsLeft, secondsTotal: options.seconds ?? AUTO_NEXT_SECONDS },
    });
  const answer = () => stateManager.getState().autoNext?.answer;
  // An answer ends the second it was given in, not the next one.
  let wake = () => {};
  const unsubscribe = stateManager.subscribe(() => {
    if (answer()) wake();
  });
  const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms));
  let result: AutoplayAdvanceCountdownResult = "cancelled";
  try {
    result = await runAutoplayAdvanceCountdown({
      ...options,
      sleep: (ms) =>
        Promise.race([
          sleep(ms),
          new Promise<void>((resolve) => {
            wake = resolve;
            if (answer()) resolve();
          }),
        ]),
      isCancelled: () => answer() === "stop" || options.isCancelled(),
      shouldSkip: () =>
        answer() === "start" || answer() === "skipped" || options.shouldSkip?.() === true,
      onTick: (remaining) => {
        publish(remaining);
        options.onTick(remaining);
      },
    });
    if (result !== "cancelled" && answer() === "skipped") result = "instead";
    return result;
  } finally {
    unsubscribe();
    if (result === "cancelled") stateManager.dispatch({ type: "SET_AUTO_NEXT", notice: null });
    else publish(0);
  }
}
