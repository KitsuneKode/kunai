import { spokenSeasonEpisode } from "@/domain/media/spoken-episode";
import type { EpisodeInfo } from "@/domain/types";
import type { ActivePlayerControl } from "@/infra/player/PlayerControlService";

export async function applyMpvEpisodeLoadingOverlay(
  control: ActivePlayerControl | null,
  episode: EpisodeInfo,
  /** "Skipped 3 filler episodes", for somebody who only sees the player. */
  skipped?: string,
): Promise<void> {
  if (!control) return;
  const spoken = spokenSeasonEpisode(episode.season, episode.episode);
  const label = skipped ? `${spoken}. ${skipped}` : spoken;
  if (control.setEpisodeTransitionLoading) {
    await control.setEpisodeTransitionLoading(label);
  } else {
    await control.showOsdMessage?.(label, 120_000);
  }
}

export async function applyMpvStreamSwitchOverlay(
  control: ActivePlayerControl | null,
  detail = "Switching source…",
): Promise<void> {
  if (!control) return;
  if (control.setEpisodeTransitionLoading) {
    await control.setEpisodeTransitionLoading(detail);
  } else {
    await control.showOsdMessage?.(detail, 120_000);
  }
}
