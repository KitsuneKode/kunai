// =============================================================================
// Filler and recap marks for the episode that is playing
//
// Next, auto-next, the prefetch and post-play all ask one availability object
// for the next episode. This makes that object know the marks: from what is
// saved at once, and from MyAnimeList when it answers, which can be after the
// episode started. Nothing waits for it.
// =============================================================================

import type { EpisodeAttempt } from "@/app/playback/playback-episode-attempt";
import type { PlaybackLoopState } from "@/app/playback/playback-phase-session";
import type { Container } from "@/container";
import {
  describeSkippedEpisodes,
  skippedBetween,
  type EpisodeMarks,
  type EpisodePosition,
} from "@/domain/media/episode-marks";
import {
  liveEpisodeAvailability,
  skipInAvailability,
  type FindEpisode,
} from "@/domain/playback/episode-skip";
import {
  toEpisodeNavigationState,
  type EpisodeAvailability,
} from "@/domain/playback/playback-policy";
import type { EpisodeInfo, EpisodePickerOption, TitleInfo } from "@/domain/types";
import {
  describeMissingMarks,
  listedFromSource,
  skipRulesFrom,
  type EpisodeListOwner,
  type EpisodeMarksAnswer,
} from "@/services/catalog/EpisodeMarksService";

export type PlayableEpisodes = {
  /** The source's own list, for a title it numbers itself. */
  readonly fromSource?: readonly EpisodePickerOption[];
  /** What is on this device, when nothing else can be played. */
  readonly downloaded?: readonly EpisodeInfo[];
};

function episodeFinder({ fromSource, downloaded }: PlayableEpisodes): FindEpisode {
  const key = (at: { season: number; episode: number }) => `${at.season}:${at.episode}`;
  if (downloaded) {
    const ready = new Map(downloaded.map((entry) => [key(entry), entry]));
    return (at) => ready.get(key(at)) ?? null;
  }
  if (!fromSource) return ({ season, episode }) => ({ season, episode });
  const listed = new Map(fromSource.map((entry) => [entry.index, entry]));
  return ({ season, episode }) => {
    const option = listed.get(episode);
    if (!option) return null;
    const { providerEpisodeIdentity, name, label } = option;
    return { season, episode, providerEpisodeIdentity, name: name ?? label };
  };
}

/** Only the episodes that can be played: a skip must not land on one that can't. */
function playableMarks(marks: EpisodeMarks | null, find: FindEpisode): EpisodeMarks | null {
  return marks && { ...marks, episodes: marks.episodes.filter((row) => find(row) !== null) };
}

export type LaunchSkips = {
  /** Moves Next past what the settings leave out, by the marks saved for this title. */
  readonly apply: (raw: EpisodeAvailability) => EpisodeAvailability;
  /** "Skipped 3 filler episodes", when that is what lies between the two. */
  readonly note: (watched: EpisodePosition, starting: EpisodePosition) => string | undefined;
};

/** The skip settings before anything plays, for the episode that comes after the last watched. */
export function launchSkips(
  container: Pick<Container, "config" | "episodeMarks" | "stateManager">,
  title: TitleInfo,
  fromSource: readonly EpisodePickerOption[] | undefined,
): LaunchSkips {
  const { mode, provider } = container.stateManager.getState();
  const rules = skipRulesFrom(container.config);
  const find = episodeFinder({ fromSource });
  const marks =
    mode === "youtube"
      ? null
      : playableMarks(
          container.episodeMarks.peek(title, ownerOfList(mode === "anime", provider)),
          find,
        );
  return {
    apply: (raw) => skipInAvailability(raw, { marks, rules, now: Date.now() }, find),
    note: (watched, starting) =>
      describeSkippedEpisodes(skippedBetween(watched, starting, marks, rules)) ?? undefined,
  };
}

function ownerOfList(isAnime: boolean, providerId: string): EpisodeListOwner {
  return isAnime ? { kind: "source", providerId } : { kind: "seasons" };
}

/** `raw` with the marks and the skip settings in it, and the shell told about both. */
export function withEpisodeMarks(
  loop: PlaybackLoopState,
  attempt: EpisodeAttempt,
  raw: EpisodeAvailability,
  playable: PlayableEpisodes,
): EpisodeAvailability {
  const { title, context } = loop;
  const { stateManager, playerControl, config, episodeMarks } = context.container;
  const { currentEpisode, sourceAuthority, localPlayback, playbackIterationAbort } = attempt;
  const { mode } = stateManager.getState();
  const isAnime = mode === "anime";
  const rules = skipRulesFrom(config);
  const find = episodeFinder(playable);
  const owner = ownerOfList(isAnime, attempt.sourceProviderId);

  let marks: EpisodeMarks | null = null;
  let missing: string | undefined;
  const learn = (found: EpisodeMarks | null) => {
    marks = playableMarks(found, find);
  };
  const availability = liveEpisodeAvailability(
    raw,
    () => ({ marks, rules, now: Date.now() }),
    find,
  );
  const tellShell = () => {
    const navigation = toEpisodeNavigationState(title.type, availability, { isAnime });
    const withReason = { ...navigation, skipNote: navigation.skipNote ?? missing };
    stateManager.dispatch({ type: "SET_EPISODE_NAVIGATION", navigation: withReason });
    playerControl.setEpisodeNavigationAvailability(withReason);
  };

  const hasEpisodes = title.type === "series" && mode !== "youtube";
  if (hasEpisodes) learn(episodeMarks.peek(title, owner));
  tellShell();
  if (!hasEpisodes || localPlayback || !context.container.connectivity.isOnline()) {
    return availability;
  }

  const take = (answer: EpisodeMarksAnswer) => {
    if (playbackIterationAbort.signal.aborted) return;
    if (stateManager.getState().currentEpisode !== currentEpisode) return;
    if (answer.kind === "known") learn(answer.marks);
    // Saved marks outlast a look-up that failed, not a list that no longer matches.
    else if (answer.kind !== "unavailable") learn(null);
    missing = marks ? undefined : (describeMissingMarks(answer, rules) ?? undefined);
    tellShell();
  };
  const { fromSource } = playable;
  if (isAnime && fromSource && sourceAuthority.kind === "provider") {
    const ids = fromSource[0]?.externalIds;
    void episodeMarks
      .loadForList(
        title,
        { kind: "source", providerId: attempt.sourceProviderId },
        listedFromSource(fromSource),
        ids,
      )
      .then(take, () => undefined);
  } else if (!isAnime) {
    void episodeMarks.loadForSeasons(title).then(take, () => undefined);
  }
  return availability;
}
