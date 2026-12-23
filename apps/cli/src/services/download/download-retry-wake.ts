const MIN_MS = 1_000;
/** A job still due after a pass that could not take it is not asked for every second. */
const OVERDUE_MS = 60_000;
/** Long waits are looked at again now and then, in case the clock was changed. */
const MAX_MS = 60 * 60 * 1000;

/**
 * Wakes the download queue when the earliest postponed job is due.
 *
 * A failed download is given a time to try again, and nothing used to look at
 * the clock: it waited for the next unrelated thing that touched the queue.
 */
export class DownloadRetryWake {
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly wake: () => void) {}

  schedule(dueAt: string | null): void {
    this.clear();
    const at = dueAt ? Date.parse(dueAt) : Number.NaN;
    if (!Number.isFinite(at)) return;
    const until = at - Date.now();
    const wait = until <= 0 ? OVERDUE_MS : Math.min(MAX_MS, Math.max(MIN_MS, until));
    this.timer = setTimeout(() => {
      this.timer = null;
      this.wake();
    }, wait);
    this.timer.unref();
  }

  clear(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
