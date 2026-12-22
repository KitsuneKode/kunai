/** How long one source may think before the next is asked as well. */
export const SEARCH_HEAD_START_MS = 2_500;

export type TurnAnswer<C, R> = {
  /** Undefined when every candidate failed. */
  readonly won?: { readonly candidate: C; readonly results: readonly R[] };
  readonly failures: readonly { readonly candidate: C; readonly error: unknown }[];
};

type Outcome<R> = { readonly results: readonly R[] } | { readonly error: unknown };

/**
 * Asks candidates in order, starting the next when one fails or stays quiet for
 * `headStartMs`. Search used to wait out a slow default source for its whole
 * timeout while a working one sat next in line.
 *
 * The first answer with results wins and the rest are cancelled. An empty
 * answer counts only once every candidate ahead of it has failed: a backup
 * finding nothing says little about what the preferred source would find.
 */
export async function askInTurn<C, R>(
  candidates: readonly C[],
  ask: (candidate: C, signal: AbortSignal) => Promise<readonly R[] | null | undefined>,
  {
    signal,
    headStartMs = SEARCH_HEAD_START_MS,
    delay = abortableDelay,
  }: {
    readonly signal?: AbortSignal;
    readonly headStartMs?: number;
    readonly delay?: (ms: number, signal: AbortSignal) => Promise<void>;
  } = {},
): Promise<TurnAnswer<C, R>> {
  const stop = new AbortController();
  const scope = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  const outcomes = new Map<number, Outcome<R>>();
  const running = new Map<number, Promise<void>>();
  const start = (index: number, candidate: C) => {
    const settle = (outcome: Outcome<R>) => {
      outcomes.set(index, outcome);
      running.delete(index);
    };
    running.set(
      index,
      ask(candidate, scope).then(
        (results) => settle({ results: results ?? [] }),
        (error: unknown) => settle({ error }),
      ),
    );
  };
  const failures = () =>
    candidates.flatMap((candidate, index) => {
      const outcome = outcomes.get(index);
      return outcome && "error" in outcome ? [{ candidate, error: outcome.error }] : [];
    });

  try {
    let next = 0;
    for (;;) {
      signal?.throwIfAborted();
      let everyoneAheadFailed = true;
      for (const [index, candidate] of candidates.entries()) {
        const outcome = outcomes.get(index);
        if (outcome && "results" in outcome && (outcome.results.length > 0 || everyoneAheadFailed))
          return { won: { candidate, results: outcome.results }, failures: failures() };
        everyoneAheadFailed &&= outcome !== undefined && "error" in outcome;
      }

      const upcoming = candidates[next];
      if (running.size === 0 && upcoming === undefined) return { failures: failures() };
      if (running.size === 0 && upcoming !== undefined) {
        start(next, upcoming);
        next += 1;
        continue;
      }
      const settledBefore = outcomes.size;
      const timer = new AbortController();
      const waits: Promise<void>[] = [...running.values()];
      if (upcoming !== undefined)
        waits.push(delay(headStartMs, AbortSignal.any([scope, timer.signal])));
      await Promise.race(waits);
      timer.abort();
      // Nobody answered in time, or somebody failed: the next one joins in.
      if (upcoming !== undefined && !hasNewAnswer(outcomes, settledBefore)) {
        start(next, upcoming);
        next += 1;
      }
    }
  } finally {
    stop.abort();
  }
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

/** True when the newest outcome is an answer rather than a failure or silence. */
function hasNewAnswer<R>(outcomes: ReadonlyMap<number, Outcome<R>>, before: number): boolean {
  if (outcomes.size === before) return false;
  const newest = [...outcomes.values()].at(-1);
  return newest !== undefined && "results" in newest;
}
