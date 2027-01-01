// One subscription per wait. Every exit removes the listeners on both
// targets, including the losing side when the user switches videos.
export function mediaEvent(
  target: EventTarget,
  signal: AbortSignal,
  ...names: string[]
): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = () => {
      for (const name of names) target.removeEventListener(name, finish);
      signal.removeEventListener("abort", finish);
      if (signal.aborted) reject(signal.reason);
      else resolve();
    };
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    for (const name of names) target.addEventListener(name, finish);
    signal.addEventListener("abort", finish);
  });
}
