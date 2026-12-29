import type { DiagnosticEvent } from "./diagnostic-event";

// A cancelled race names the provider it started with even when none answered.
// Older timeout events lack a cycle id and can precede final cleanup slightly.
export function interruptedSearch(
  timeline: DiagnosticEvent | undefined,
  events: readonly DiagnosticEvent[],
) {
  const attempts = timeline?.context?.attemptTimeline;
  if (
    !timeline ||
    timeline.context?.truncated ||
    !Array.isArray(attempts) ||
    !attempts.length ||
    !attempts.every((attempt) => attempt?.status === "aborted")
  )
    return;
  const expired = events.some(
    (e) =>
      e.category === "playback" &&
      e.context?.cause === "provider-timeout" &&
      Math.abs(timeline.timestamp - e.timestamp) <= 1000 &&
      (!e.playbackCycleId ||
        !timeline.playbackCycleId ||
        e.playbackCycleId === timeline.playbackCycleId) &&
      (!e.sessionId || !timeline.sessionId || e.sessionId === timeline.sessionId),
  );
  return expired
    ? "Playback timed out before the source search finished"
    : "Source search cancelled";
}
