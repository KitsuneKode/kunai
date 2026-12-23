const SEASON_EPISODE = /^S(\d+)\s*E(\d+)$/iu;

/** `S2 E4` as a person says it. A code that is not one comes back as it is. */
export function spokenEpisode(code: string): string {
  const match = SEASON_EPISODE.exec(code.trim());
  return match ? spokenSeasonEpisode(Number(match[1]), Number(match[2])) : code;
}

/** How a row, a notice and a menu all write it. */
export function seasonEpisodeCode(season: number, episode: number): string {
  return `S${season} E${episode}`;
}

/** Season 1 goes unsaid: most shows people start are on it. */
export function spokenSeasonEpisode(season: number, episode: number): string {
  if (season === 0) return `Special ${episode}`;
  return season > 1 ? `Season ${season}, episode ${episode}` : `Episode ${episode}`;
}
