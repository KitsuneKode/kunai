/** The same bounded sample for a phone's direct player and the desktop resolve gate. */
export const VIDEO_SAMPLE_BYTES = 512 * 1024;

/**
 * Leave 25% headroom over playback. Even a long first piece must arrive in
 * six seconds. Files don't advertise a duration per range, so use a time cap.
 */
export function videoKeepsUp(
  headers: Headers,
  bytes: number,
  elapsedMs: number,
  seconds?: number,
): boolean {
  if (!bytes) return false;
  if (!seconds) return elapsedMs * 1.25 <= 1_500;
  const whole = Number(
    headers.get("content-range")?.split("/")[1] ?? headers.get("content-length"),
  );
  const fraction = Math.min(1, bytes / (whole || bytes));
  return elapsedMs * 1.25 <= seconds * 1_000 * fraction && elapsedMs <= 6_000 * fraction;
}
