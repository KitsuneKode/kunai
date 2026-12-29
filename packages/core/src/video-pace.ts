/** The same bounded sample for a phone's direct player and the desktop resolve gate. */
export const VIDEO_SAMPLE_BYTES = 256 * 1024;

/**
 * Leave 25% headroom over playback. Even a long first piece must arrive quickly
 * enough to keep startup under budget. When a server omits total length (chunked
 * proxies or ranged responses without Content-Range total), treat it like an
 * unmeasured file instead of assuming the whole segment fit in one sample.
 */
export function videoKeepsUp(
  headers: Headers,
  bytes: number,
  elapsedMs: number,
  seconds?: number,
): boolean {
  if (!bytes) return false;
  if (!seconds) return elapsedMs * 1.25 <= 1_100;
  const whole = Number(
    headers.get("content-range")?.split("/")[1] ?? headers.get("content-length"),
  );
  if (!Number.isFinite(whole) || whole <= 0) return elapsedMs * 1.25 <= 1_100;
  const fraction = Math.min(1, bytes / whole);
  return elapsedMs * 1.25 <= seconds * 1_000 * fraction && elapsedMs <= 4_500 * fraction;
}
