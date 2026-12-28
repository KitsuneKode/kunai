import type { EpisodeAttempt } from "./playback-episode-attempt";
import { updatePlaybackFeedback } from "./playback-phase-feedback";
import type { PlaybackLoopState } from "./playback-phase-session";
import { resolveSourceRefreshDecision, type SourceRefreshAction } from "./source-refresh-policy";

/** Apply the same cooldown and diagnostics for manual refresh and automatic recovery. */
export function planEpisodeRefresh(
  loop: PlaybackLoopState,
  attempt: EpisodeAttempt,
  sourceRefreshAction: SourceRefreshAction | null,
  currentPreferredStreamSelection: ReturnType<PlaybackLoopState["getPreferredStreamSelection"]>,
) {
  const { context, title, sourceRefreshCooldown } = loop;
  const { diagnosticsService } = context.container;
  const { sourceProviderId, currentEpisode, playbackCorrelation } = attempt;
  const sourceRefreshDecision = sourceRefreshAction
    ? resolveSourceRefreshDecision(sourceRefreshCooldown, {
        action: sourceRefreshAction,
        scope: {
          titleId: title.id,
          season: currentEpisode.season,
          episode: currentEpisode.episode,
          providerId: sourceProviderId,
          sourceId: currentPreferredStreamSelection.sourceId,
          streamId: currentPreferredStreamSelection.streamId,
        },
        now: new Date(),
        cooldownMs: 30_000,
      })
    : null;

  if (sourceRefreshDecision?.kind === "cooldown") {
    updatePlaybackFeedback(context, {
      detail: sourceRefreshDecision.message,
      note: "The stream is still good, so Kunai keeps it.",
    });
    diagnosticsService.record({
      ...playbackCorrelation,
      category: "playback",
      operation: "playback.refresh.cooldown",
      message: sourceRefreshDecision.message,
      providerId: sourceProviderId,
      titleId: title.id,
      season: currentEpisode.season,
      episode: currentEpisode.episode,
      context: { remainingMs: sourceRefreshDecision.remainingMs },
    });
  } else if (sourceRefreshDecision) {
    diagnosticsService.record({
      ...playbackCorrelation,
      category: "playback",
      operation:
        sourceRefreshDecision.kind === "recover"
          ? "playback.recover.requested"
          : "playback.refresh.requested",
      message: "Reloading this source",
      providerId: sourceProviderId,
      titleId: title.id,
      season: currentEpisode.season,
      episode: currentEpisode.episode,
    });
  }

  return sourceRefreshDecision;
}
