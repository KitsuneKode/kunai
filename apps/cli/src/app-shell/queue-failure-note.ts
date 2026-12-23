import type { QueueEntry } from "@/services/storage/storage-read-models";

/**
 * Why a row that was tried is still waiting. Without it the row looks like any
 * other and gets retried blind. Cancelling is a choice, not a failure.
 */
export function startFailureNote(entry: QueueEntry): string | undefined {
  if (entry.playedAt !== undefined || entry.status === "in-flight") return undefined;
  switch (entry.lastFailure?.code) {
    case "provider-exhausted":
      return "No source had it last time";
    case "mpv-launch-failed":
      return "The player did not open last time";
    case "handoff-failed":
      return "Did not start last time";
    default:
      return undefined;
  }
}
