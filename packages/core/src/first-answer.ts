/** Lets an attempt that shows signs of life ask for more time, or `null` for all it needs. */
export type WaitLonger = (quietMs: number | null) => void;

/**
 * Tries one way to reach a server, and the next one as soon as the first fails
 * or stays quiet for `quietMs`. Whichever answers first wins and the rest stop.
 * A connection that hangs says nothing until its deadline, so waiting for it to
 * fail used to cost a play eight seconds or more.
 */
export async function firstAnswer<T>(
  attempts: readonly ((signal: AbortSignal, waitLonger: WaitLonger) => Promise<T>)[],
  options: {
    readonly quietMs: number;
    readonly signal?: AbortSignal;
    /** An answer that came second, to be let go of. */
    readonly discard?: (answer: T) => void;
  },
): Promise<T> {
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  const running: AbortController[] = [];
  let next = 0;
  let failed = 0;
  let done = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const start = () => {
    clearTimeout(timer);
    const attempt = attempts[next];
    if (done || !attempt) return;
    next += 1;
    const own = new AbortController();
    running.push(own);
    timer = setTimeout(start, options.quietMs);
    const turn = next;
    const waitLonger: WaitLonger = (quietMs) => {
      if (done || turn !== next) return;
      clearTimeout(timer);
      if (quietMs !== null) timer = setTimeout(start, quietMs);
    };
    const signal = options.signal ? AbortSignal.any([options.signal, own.signal]) : own.signal;
    attempt(signal, waitLonger).then(
      (answer) => {
        if (done) return options.discard?.(answer);
        done = true;
        clearTimeout(timer);
        for (const other of running) if (other !== own) other.abort();
        return resolve(answer);
      },
      (error: Error) => {
        failed += 1;
        const over = options.signal?.aborted || failed === attempts.length;
        if (done) return;
        if (!over) return start();
        done = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  };
  start();
  return promise;
}
