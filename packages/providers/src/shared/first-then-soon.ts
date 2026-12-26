/** Long enough for a server that is nearly there, short enough not to be felt. */
const GRACE_MS = 800;

/**
 * Waits for every answer until one is useful, then gives the others a moment
 * more. A source with five servers used to be as slow as its slowest one.
 * `undefined` stands for an answer that came too late.
 */
export async function firstThenSoon<T>(
  answers: readonly Promise<T>[],
  isUseful: (answer: T) => boolean,
  graceMs: number = GRACE_MS,
): Promise<readonly (T | undefined)[]> {
  const settled: (T | undefined)[] = answers.map(() => undefined);
  const all = Promise.all(
    answers.map(async (answer, index) => {
      settled[index] = await answer;
    }),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Never settles when no answer is useful; then `all` decides.
  const graceOver = new Promise<void>((resolve) => {
    const startGrace = (answer: T) => {
      if (isUseful(answer)) timer ??= setTimeout(resolve, graceMs);
    };
    for (const answer of answers) answer.then(startGrace, () => undefined);
  });
  try {
    await Promise.race([all, graceOver]);
  } finally {
    clearTimeout(timer);
  }
  return [...settled];
}
