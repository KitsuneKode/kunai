import { presentStartupPlaybackFailure } from "@/app/playback/playback-phase-feedback";
import type { Container } from "@/container";
import type { KitsuneError } from "@/domain/errors";
import type { PlaybackProblem } from "@/domain/playback/playback-problem";

export function sessionFailureProblem(error: KitsuneError): PlaybackProblem {
  const missingProvider = error.code === "PROVIDER_UNAVAILABLE";
  return {
    stage: missingProvider ? "provider-resolve" : "stream-open",
    severity: "blocking",
    cause: missingProvider ? "no-stream" : "unknown",
    userMessage: error.message,
    recommendedAction: missingProvider ? "try-next-provider" : "diagnostics",
    secondaryActions: ["refresh"],
  };
}

/**
 * The playback phase gave up without showing why. It leaves `playbackStatus`
 * on "loading", so without this the finding screen stays up forever over a
 * session that has already moved on.
 */
export async function presentSessionFailure(
  container: Pick<Container, "stateManager">,
  signal: AbortSignal,
  error: KitsuneError,
): Promise<"retry" | "dismiss"> {
  // No stream means the failure screen does not offer a track menu here.
  container.stateManager.dispatch({ type: "SET_STREAM", stream: null });
  const decision = await presentStartupPlaybackFailure({
    container,
    signal,
    problem: sessionFailureProblem(error),
  });
  return decision === "retry" ? "retry" : "dismiss";
}
