/** What looking in one place found: something to play at once, or something that would do. */
export type Look<T> = {
  readonly found: T;
  readonly best: boolean;
  /** Only worth playing when there is nothing else at all. */
  readonly poor?: boolean;
};

export type Pace = {
  /** A place that says nothing for this long gets company from the next one. */
  readonly nextAfterMs: number;
  /** How long something better may still arrive once there is something that would do. */
  readonly patienceMs: number;
  /** Asked together. As many again join them when these say nothing. */
  readonly atOnce: number;
  /** Initial parallel requests, before the first stagger timer. */
  readonly immediate?: number;
  /** Bound each attempt, including the final batch when every source stalls. */
  readonly attemptMs?: number;
};

/**
 * Looks in several places at once, in order and a little apart, and takes the
 * first that is best. Waiting for one slow place before asking the next is what
 * makes a film take a minute to start.
 */
export function firstToPlay<P, T>(
  places: readonly P[],
  look: (place: P, signal: AbortSignal) => Promise<Look<T> | null>,
  drop: (unused: T) => void,
  signal: AbortSignal,
  { nextAfterMs, patienceMs, atOnce, immediate = 1, attemptMs = 12_000 }: Pace,
): Promise<T | null> {
  const left = [...places];
  const stop = new AbortController();
  return new Promise((done, failed) => {
    let running = 0;
    let spare: Look<T> | null = null;
    let over = false;
    let soon: ReturnType<typeof setTimeout> | undefined;
    let patience: ReturnType<typeof setTimeout> | undefined;

    const end = (finish: () => void) => {
      if (over) return;
      over = true;
      clearTimeout(soon);
      clearTimeout(patience);
      signal.removeEventListener("abort", leave);
      finish();
      stop.abort();
    };
    const take = (found: T | null) =>
      end(() => {
        if (spare && spare.found !== found) drop(spare.found);
        done(found);
      });
    const leave = () =>
      end(() => {
        if (spare) drop(spare.found);
        failed(signal.reason);
      });

    const heard = (answer: Look<T> | null) => {
      running -= 1;
      if (over) {
        if (answer) drop(answer.found);
        return;
      }
      if (answer?.best) return take(answer.found);
      if (answer) {
        const better = !spare || (spare.poor && !answer.poor);
        const unused = better ? spare : answer;
        if (unused) drop(unused.found);
        if (better) {
          spare = answer;
          clearTimeout(patience);
          // A poor one is worth waiting past for longer, but not for good.
          patience = setTimeout(() => take(answer.found), patienceMs * (answer.poor ? 2 : 1));
        }
      }
      if (left.length > 0) return ask();
      if (running === 0) take(spare?.found ?? null);
    };
    const ask = (waited = false) => {
      clearTimeout(soon);
      if (over || left.length === 0 || running >= atOnce * 2) return;
      // Places that only hang must not keep the good ones waiting behind them.
      if (running >= atOnce && !waited) {
        soon = setTimeout(() => ask(true), nextAfterMs);
        return;
      }
      const [place] = left.splice(0, 1);
      if (place === undefined) return;
      running += 1;
      // Some lookups ignore cancellation. Free the slot immediately and dispose
      // of any stream they return later without decrementing running twice.
      const slot = new AbortController();
      const expired = () => {
        if (over) return;
        slot.abort(new DOMException("Source timed out", "TimeoutError"));
        heard(null);
      };
      const timer = setTimeout(expired, attemptMs);
      const clear = () => clearTimeout(timer);
      stop.signal.addEventListener("abort", clear, { once: true });
      const finish = (answer: Look<T> | null) => {
        clear();
        stop.signal.removeEventListener("abort", clear);
        if (!slot.signal.aborted) heard(answer);
        else if (answer) drop(answer.found);
      };
      const combined = AbortSignal.any([stop.signal, slot.signal]);
      look(place, combined).then(finish, () => finish(null));
      if (left.length) soon = setTimeout(() => ask(true), nextAfterMs);
    };

    if (signal.aborted) return leave();
    signal.addEventListener("abort", leave, { once: true });
    if (left.length === 0) return take(null);
    for (let i = 0; i < Math.min(immediate, atOnce) && left.length; i++) ask();
  });
}
