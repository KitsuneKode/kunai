export function downloadWorkerCount(configured: number): number {
  return Math.max(1, Math.min(5, Math.trunc(configured) || 1));
}

/** Keep eight HLS requests in flight at most, reserving space for later jobs.
 * With three workers the first can use four slots while two stay free per peer.
 */
export function downloadFragments(
  configured: number,
  running: Iterable<{ readonly fragments: number }>,
): number {
  const limit = downloadWorkerCount(configured);
  let free = 8;
  let remaining = limit;
  for (const job of running) {
    if (job.fragments <= 0) continue;
    free -= job.fragments;
    remaining--;
  }
  const reserved = Math.max(0, remaining - 1) * Math.min(2, Math.floor(8 / limit));
  return Math.max(1, free - reserved);
}
