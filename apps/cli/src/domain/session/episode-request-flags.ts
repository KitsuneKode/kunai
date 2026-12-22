import type { SessionState } from "./SessionState";

/**
 * The `flags` bag the episode-entry resolvers (`resolvePlaybackEpisodeEntry`,
 * `chooseStartingEpisode`) consume: season/episode as strings, season omitted
 * for anime absolute numbering. Both launch paths build
 * the same shape here.
 */
export function episodeRequestFlags(request: SessionState["episodeRequest"], isAnime: boolean) {
  return request
    ? isAnime
      ? { episode: String(request.episode) }
      : { season: String(request.season), episode: String(request.episode) }
    : {};
}
