/** The safety reserve would be broken: names the figure the check computed. */
export function diskReserveMessage(requiredBytes: number): string {
  const requiredGB = requiredBytes / (1024 * 1024 * 1024);
  return `Download paused because the offline safety reserve needs ${requiredGB.toFixed(1)}GB available on the download volume.`;
}

/**
 * The volume is full, so there is no such figure. It does not promise to resume
 * by itself either: freeing space triggers nothing, and the job is looked at
 * again after half an hour, only while Kunai is open.
 */
export function diskFullMessage(): string {
  return "Download paused because the download volume ran out of space. Free space, then retry it from /downloads.";
}

/** Resumes by itself: the queue looks again every minute while Kunai is open. */
export function offlineWaitMessage(): string {
  return "Waiting for your connection. The download continues when you are back online.";
}
