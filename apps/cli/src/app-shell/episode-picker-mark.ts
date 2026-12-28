import type { Container } from "@/container";
import { episodeMarkWord, markOfEpisode, type EpisodeMarks } from "@/domain/media/episode-marks";
import type { OverlayState } from "@/domain/session/SessionState";
import { pickerMarksSource } from "@/services/catalog/episode-marks-source";
import { isFinished } from "@/services/continuation/history-progress";
import { createContainerMediaActionRouter } from "@/services/media-actions/create-container-media-action-router";
import { useMemo } from "react";

import { useEpisodeMarks } from "./hooks/use-episode-marks";
import type { ShellPickerOption } from "./types";

/** Picker values are "season:episode", or the episode alone within one season. */
export function pickedEpisode(
  value: string,
  season: number,
): { readonly season: number; readonly episode: number } | null {
  const [first, second] = value.split(":").map(Number);
  const picked =
    second === undefined
      ? { season, episode: first ?? 0 }
      : { season: first ?? 0, episode: second };
  return Number.isInteger(picked.season) && Number.isInteger(picked.episode) && picked.episode > 0
    ? picked
    : null;
}

/** Flips one episode of the current title. Returns what it is now, or null when it cannot. */
export function toggleEpisodeWatched(
  container: Container,
  value: string,
  season: number,
): boolean | null {
  const { currentTitle, mode } = container.stateManager.getState();
  const episode = pickedEpisode(value, season);
  if (!currentTitle || !episode) return null;
  const mediaKind = mode === "anime" ? "anime" : currentTitle.type;
  const progress = container.historyRepository.getProgress(
    { id: currentTitle.id, kind: mediaKind, title: currentTitle.name },
    episode,
  );
  const watched = !(progress && isFinished(progress));
  void createContainerMediaActionRouter(container).run({
    actionId: watched ? "mark-watched" : "mark-unwatched",
    item: { titleId: currentTitle.id, title: currentTitle.name, mediaKind, ...episode },
    source: "episode-picker",
  });
  return watched;
}

/** The list was built when the picker opened; marks made since show on top. */
export function withMarks(
  options: readonly ShellPickerOption<string>[],
  marks: ReadonlyMap<string, boolean>,
): readonly ShellPickerOption<string>[] {
  if (marks.size === 0) return options;
  return options.map((option) => {
    const watched = marks.get(option.value);
    if (watched === undefined) return option;
    return watched
      ? { ...option, tone: "success", badge: "✓" }
      : { ...option, tone: undefined, badge: undefined };
  });
}

/** The rows with "Filler" and "Recap" on them, as soon as that is known. */
export function useFillerWords(
  container: Container,
  overlay: Pick<OverlayState, "type">,
  options: readonly ShellPickerOption<string>[],
): readonly ShellPickerOption<string>[] {
  const picker = isEpisodePicker(overlay) ? overlay : null;
  const marks = useEpisodeMarks(
    picker && pickerMarksSource(container, picker.sourceEpisodes, options.length),
  );
  const season = picker?.season ?? 1;
  return useMemo(() => withFillerWords(options, marks, season), [options, marks, season]);
}

function isEpisodePicker(
  overlay: Pick<OverlayState, "type">,
): overlay is Extract<OverlayState, { type: "episode_picker" }> {
  return overlay.type === "episode_picker";
}

export function withFillerWords(
  options: readonly ShellPickerOption<string>[],
  marks: EpisodeMarks | null,
  season: number,
): readonly ShellPickerOption<string>[] {
  if (!marks) return options;
  return options.map((option) => {
    const at = pickedEpisode(option.value, season);
    const mark = at && episodeMarkWord(markOfEpisode(marks, at));
    return mark ? { ...option, mark } : option;
  });
}
