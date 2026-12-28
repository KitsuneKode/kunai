import type { StreamInfo } from "@/domain/types";

/** Aligns with `stream-manifest` SQLite TTL and stream-health `playbackTrustMs`. */
export const MAX_IN_MEMORY_STREAM_REPLAY_AGE_MS = 5 * 60_000;
const DIRECT_MEDIA_EXPIRY_MARGIN_MS = 60_000;

export function isStreamTimestampFresh(
  stream: Pick<StreamInfo, "timestamp" | "directMedia">,
  now: number = Date.now(),
): boolean {
  const timestamp = stream.timestamp;
  if (!timestamp || timestamp <= 0) return false;
  if (now - timestamp > MAX_IN_MEMORY_STREAM_REPLAY_AGE_MS) return false;
  const expiresAt = stream.directMedia?.expiresAt;
  if (expiresAt !== undefined && now >= expiresAt - DIRECT_MEDIA_EXPIRY_MARGIN_MS) return false;
  return true;
}
