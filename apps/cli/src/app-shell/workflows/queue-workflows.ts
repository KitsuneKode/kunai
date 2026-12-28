import type { Container } from "@/container";
import { getEpisodeIdentityKey, type MediaItemIdentity } from "@/domain/media/media-item-identity";
import { planEpisodeQueue } from "@/domain/queue/QueuePlanner";
import type { SessionState } from "@/domain/session/SessionState";
import type { EpisodeInfo as PlaybackEpisodeInfo, TitleInfo } from "@/domain/types";
import { fetchEpisodes } from "@/tmdb";
import type { MediaKind } from "@kunai/types";

import { plural } from "../lists/list-words";

export function resolveCurrentMediaKind(state: SessionState): MediaKind {
  const title = state.currentTitle;
  if (state.mode === "anime" || title?.isAnime === true) return "anime";
  if (state.mode === "youtube") return "video";
  return title?.type === "movie" ? "movie" : "series";
}

export async function handlePlaylistAdd(container: Container): Promise<"handled"> {
  const { stateManager, queueService } = container;
  const state = stateManager.getState();

  const title = state.currentTitle;
  if (!title) {
    stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "No current title to add to Up Next.",
    });
    return "handled";
  }

  const item: MediaItemIdentity = {
    title: title.name,
    mediaKind: resolveCurrentMediaKind(state),
    contentType: title.type,
    externalIds: title.externalIds,
    titleId: title.id,
    season: state.currentEpisode?.season,
    episode: state.currentEpisode?.episode,
    absoluteEpisode: state.currentEpisode?.absoluteEpisode,
  };
  const key = getEpisodeIdentityKey(item);
  const waiting = queueService
    .getUnplayed()
    .find((row) => row.status === "pending" && getEpisodeIdentityKey(row) === key);
  const change = () => {
    if (waiting) queueService.remove(waiting.id);
    else queueService.enqueueMediaItem(item, { placement: "end", source: "manual" });
  };
  const note = waiting ? "Removed " + title.name + " from Queue" : "Queued " + title.name;
  if (container.sessionUndo)
    container.sessionUndo.withQueueChange(note, waiting ? "remove" : "add", change);
  else change();
  stateManager.dispatch({ type: "SET_PLAYBACK_FEEDBACK", note });
  return "handled";
}

export async function handleQueueSeason(container: Container): Promise<"handled"> {
  const { stateManager, queueService } = container;
  const state = stateManager.getState();
  const title = state.currentTitle;
  const currentEpisode = state.currentEpisode;

  if (!title || title.type !== "series" || !currentEpisode) {
    stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "Select a series episode before queueing the rest of the season.",
    });
    return "handled";
  }

  const seasonEpisodes = await resolveSeasonEpisodesForQueue(container, title, currentEpisode);
  const plan = planEpisodeQueue({
    scope: { type: "current-season-remaining" },
    currentEpisode,
    seasonEpisodes,
  });

  if (plan.episodes.length === 0) {
    stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "No remaining episodes in this season to queue.",
    });
    return "handled";
  }

  const mediaKind = resolveCurrentMediaKind(state);
  const enqueueSeason = () => {
    for (const episode of plan.episodes) {
      queueService.enqueue({
        title: title.name,
        mediaKind,
        contentType: title.type,
        externalIds: title.externalIds,
        titleId: title.id,
        season: episode.season,
        episode: episode.episode,
        absoluteEpisode: episode.absoluteEpisode,
        source: "queue-season",
      });
    }
  };
  if (container.sessionUndo) {
    container.sessionUndo.withQueueChange(
      `Added ${plural(plan.episodes.length, "episode")} to Up Next`,
      "add",
      enqueueSeason,
    );
  } else {
    enqueueSeason();
  }

  stateManager.dispatch({
    type: "SET_PLAYBACK_FEEDBACK",
    note: `Queued ${plan.episodes.length} episode(s) from season ${currentEpisode.season}.`,
  });
  return "handled";
}

export async function resolveSeasonEpisodesForQueue(
  container: Container,
  title: TitleInfo,
  currentEpisode: PlaybackEpisodeInfo,
): Promise<readonly PlaybackEpisodeInfo[] | null> {
  const state = container.stateManager.getState();
  if (state.mode === "anime") {
    const provider = container.providerRegistry.get(state.provider);
    if (!provider?.listEpisodes) return null;
    const episodes = await provider.listEpisodes({ title });
    if (!episodes?.length) return null;
    return [...episodes]
      .sort((left, right) => left.index - right.index)
      .map((episode) => ({
        season: currentEpisode.season,
        episode: episode.index,
        name: episode.name,
      }));
  }

  const episodes = await fetchEpisodes(title.id, currentEpisode.season);
  if (!episodes) return null;
  return episodes.map((episode) => ({
    season: currentEpisode.season,
    episode: episode.number,
    name: episode.name,
    airDate: episode.airDate,
    overview: episode.overview,
  }));
}
