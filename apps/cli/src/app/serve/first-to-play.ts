/** What looking in one place found: something to play at once, or something that would do. */
export type Look<T> = { readonly found: T; readonly best: boolean };

export type Pace = {
  /** A place that says nothing for this long gets company from the next one. */
  readonly nextAfterMs: number;
  /** How long something better may still arrive once there is something that would do. */
  readonly patienceMs: number;
  readonly atOnce: number;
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
  { nextAfterMs, patienceMs, atOnce }: Pace,
): Promise<T | null> {
  const left = [...places];
  const stop = new AbortController();
  return new Promise((done, failed) => {
    let running = 0;
    let spare: { readonly found: T } | null = null;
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
      if (answer && spare) drop(answer.found);
      else if (answer) {
        spare = { found: answer.found };
        patience = setTimeout(() => take(answer.found), patienceMs);
      }
      if (left.length > 0) return ask();
      if (running === 0) take(spare?.found ?? null);
    };
    const ask = () => {
      clearTimeout(soon);
      if (over || running >= atOnce || left.length === 0) return;
      const [place] = left.splice(0, 1);
      if (place === undefined) return;
      running += 1;
      look(place, stop.signal).then(heard, () => heard(null));
      soon = setTimeout(ask, nextAfterMs);
    };

    if (signal.aborted) return leave();
    signal.addEventListener("abort", leave, { once: true });
    if (left.length === 0) return take(null);
    ask();
  });
}
