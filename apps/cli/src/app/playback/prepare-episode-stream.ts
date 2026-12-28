// Finds a stream before it is asked for, so pressing Enter has less to wait for.

import {
  playbackAudioPreference,
  playbackQualityPreference,
  playbackSubtitlePreference,
} from "@/app/playback/playback-profile-context";
import type { Container } from "@/container";
import { rankFuzzyMatches } from "@/domain/session/fuzzy-match";
import { parsePickerValue } from "@/domain/session/picker-value";
import type { SessionState } from "@/domain/session/SessionState";
import type { EpisodeInfo, ShellMode, TitleInfo } from "@/domain/types";

type PrepareContainer = Pick<Container, "config" | "playbackResolveWork" | "stateManager">;

/**
 * Looks up `episode` the way playback will ask for it, so the answer is the one
 * playback reads. Never throws: playback asks again for whatever is missing.
 */
export async function prepareEpisodeStream(
  container: PrepareContainer,
  request: {
    readonly title: TitleInfo;
    readonly episode: EpisodeInfo;
    readonly mode: ShellMode;
    readonly providerId: string;
    readonly signal: AbortSignal;
  },
): Promise<void> {
  const { config, playbackResolveWork, stateManager } = container;
  const state = stateManager.getState();
  const profile = {
    mode: request.mode,
    title: request.title,
    config: config.getRaw(),
    // Track choices made for another title would prepare a stream Enter cannot use.
    overrides:
      state.currentTitle?.id === request.title.id ? state.playbackTrackPreferences : undefined,
  };
  try {
    await playbackResolveWork.prefetch(
      {
        ...request,
        audioPreference: playbackAudioPreference(profile),
        subtitlePreference: playbackSubtitlePreference(profile),
        qualityPreference: playbackQualityPreference(profile),
        startupPriority: config.startupPriority,
        favoriteSourceNames: config.favoriteSources,
        recoveryMode: config.recoveryMode,
      },
      { budgetLane: "background" },
    );
  } catch {
    // Preparing is only a head start.
  }
}

/** The episode under the cursor of an open episode list, or null when none is open. */
export function highlightedEpisode(
  state: Pick<SessionState, "activeModals">,
): { readonly season: number; readonly episode: number } | null {
  const picker = state.activeModals.at(-1);
  if (picker?.type !== "episode_picker") return null;
  const rows = rankFuzzyMatches(picker.options, picker.filterQuery ?? "", (option) => [
    { value: option.label, weight: 0 },
    { value: option.detail, weight: 8 },
    { value: option.badge, weight: 12 },
  ]);
  const episode = parsePickerValue(
    rows[picker.selectedIndex ?? picker.initialIndex ?? 0]?.value ?? null,
  );
  return episode === null ? null : { season: picker.season, episode };
}

export const EPISODE_REST_MS = 500;

/**
 * Calls `onRest` once the cursor has stayed on an episode for a moment. Moving
 * on, picking or closing the list aborts that call. Returns how to stop watching.
 */
export function watchHighlightedEpisode(input: {
  readonly stateManager: Pick<Container["stateManager"], "getState" | "subscribe">;
  readonly onRest: (
    episode: { readonly season: number; readonly episode: number },
    signal: AbortSignal,
  ) => void;
  readonly startTimer?: (run: () => void, ms: number) => () => void;
}): () => void {
  const startTimer =
    input.startTimer ??
    ((run, ms) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    });
  let resting: { readonly key: string; readonly leave: () => void } | null = null;
  const look = () => {
    const at = highlightedEpisode(input.stateManager.getState());
    const key = at ? `${at.season}:${at.episode}` : null;
    if (key === (resting?.key ?? null)) return;
    resting?.leave();
    resting = null;
    if (!at || !key) return;
    const controller = new AbortController();
    const stopTimer = startTimer(() => input.onRest(at, controller.signal), EPISODE_REST_MS);
    resting = {
      key,
      leave: () => {
        stopTimer();
        controller.abort();
      },
    };
  };
  const unsubscribe = input.stateManager.subscribe(look);
  look();
  return () => {
    unsubscribe();
    resting?.leave();
    resting = null;
  };
}
