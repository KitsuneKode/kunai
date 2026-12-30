import type { Container } from "@/container";
import { resolveProvenNumericTmdbId } from "@/domain/catalog/tmdb-identity";
import type { EpisodeInfo, ShellMode, StreamInfo, TitleInfo } from "@/domain/types";
import { addonTracks } from "@/services/playback/subtitle-addon";
import { resolveImdbIdFromTmdb } from "@/services/providers/stremio-addon-modules";
import {
  resolveSubtitlesByTmdbId,
  resolveWyzieApiKey,
  selectAutomaticSubtitle,
  type WyzieFetchResult,
} from "@/subtitle";
import { mapAnimeEpisodeToTmdbCoordinates } from "@kunai/core";
import { normalizeIsoLanguageCode, subtitleLanguageDisplayName } from "@kunai/providers";
import type { CatalogIdGraph } from "@kunai/types";

type Services = {
  config: Pick<Container["config"], "getRaw">;
  catalogIdentityService?: Pick<Container["catalogIdentityService"], "cachedAnime">;
};

export function animeSeason(title: TitleInfo, episode: EpisodeInfo, map?: CatalogIdGraph) {
  const { anilistId, tmdbId } = title.externalIds ?? {};
  if (
    episode.season !== 1 ||
    !Number.isSafeInteger(episode.episode) ||
    episode.episode < 1 ||
    !anilistId ||
    !tmdbId ||
    map?.confidence !== "high" ||
    map.anilistId !== anilistId ||
    map.tmdbId !== tmdbId ||
    map.tmdbMedia === "movie" ||
    !map.tmdbSeason ||
    !Number.isSafeInteger(map.tmdbSeason) ||
    map.tmdbSeason < 1
  )
    return undefined;
  return mapAnimeEpisodeToTmdbCoordinates({ season: 1, episode: episode.episode }, map)?.season;
}

export const UNKNOWN_EPISODE = "Kunai can't tell which episode this is.";
const empty: WyzieFetchResult = { list: [], selected: null, failed: false, outcome: "empty" };

export async function searchPlaybackSubtitles(
  services: Services,
  input: {
    title: TitleInfo;
    episode: EpisodeInfo;
    mode: ShellMode;
    stream: StreamInfo;
    language: string;
    manual?: boolean;
    signal: AbortSignal;
  },
  wyzie = resolveSubtitlesByTmdbId,
  addon = addonTracks,
): Promise<WyzieFetchResult & { message?: string }> {
  const { title, episode, mode, stream } = input;
  const language = normalizeIsoLanguageCode(input.language);
  if (
    !language ||
    input.signal.aborted ||
    mode === "youtube" ||
    title.launchSource === "offline-library" ||
    stream.playbackSourceKind === "local"
  )
    return empty;
  const allowAddon = () => input.manual === true || services.config.getRaw().subtitleAddon === true;
  const { type } = title;
  const noMatch = {
    ...empty,
    message: `No ${subtitleLanguageDisplayName(language) ?? language} subtitles found.`,
  };
  const unknown = { ...empty, message: UNKNOWN_EPISODE };
  const tmdbId = resolveProvenNumericTmdbId(title, mode);
  const { anilistId, imdbId } = title.externalIds ?? {};
  const anime = mode === "anime";
  const map =
    anime && anilistId ? services.catalogIdentityService?.cachedAnime(anilistId) : undefined;
  const season =
    type === "movie" ? undefined : anime ? animeSeason(title, episode, map) : episode.season;
  if (
    type === "series" &&
    (!season ||
      !Number.isSafeInteger(season) ||
      season < 1 ||
      !Number.isSafeInteger(episode.episode) ||
      episode.episode < 1)
  )
    return anime ? unknown : noMatch;
  if (
    anime &&
    (!tmdbId ||
      (type === "movie" &&
        (map?.confidence !== "high" ||
          map.tmdbMedia !== "movie" ||
          map.tmdbId !== tmdbId ||
          map.anilistId !== anilistId)))
  )
    return type === "series" ? unknown : noMatch;
  const signal = AbortSignal.any([input.signal, AbortSignal.timeout(6500)]);
  const apiKey = resolveWyzieApiKey(services.config.getRaw().wyzieApiKey);
  const coordinates = {
    type,
    season,
    episode: type === "series" ? episode.episode : undefined,
    signal,
  };
  if (apiKey && tmdbId) {
    const result = await wyzie({ ...coordinates, tmdbId, apiKey, preferredLang: language }).catch(
      () => ({ ...empty, failed: true, outcome: "failed" as const }),
    );
    // Search results can include other episodes. Keep unlabelled releases,
    // but never hand an explicit mismatch to mpv, even as an alternate.
    const list = result.list.filter(({ release }) => {
      if (type !== "series" || !release) return true;
      const tag = /(?:^|[^a-z0-9])s(\d{1,3})e(\d{1,4})(?!\d)/i.exec(release);
      return !tag || (Number(tag[1]) === season && Number(tag[2]) === episode.episode);
    });
    const match = selectAutomaticSubtitle(
      list.filter(
        (track) =>
          track.url !== stream.subtitle &&
          !stream.subtitleList?.some((item) => item.url === track.url),
      ),
      language,
      { fallbackLang: null },
    );
    if (match) return { ...result, list, selected: match.url };
    if (!allowAddon()) return { ...noMatch, failed: result.failed, outcome: result.outcome };
  }
  if (signal.aborted || !allowAddon()) return empty;
  try {
    const id =
      (anime ? map?.imdbId : imdbId) ??
      (tmdbId &&
        (await resolveImdbIdFromTmdb({ tmdbId: Number(tmdbId), mediaKind: type, signal })));
    if (signal.aborted || !allowAddon()) return empty;
    if (!id) return anime && type === "series" ? unknown : noMatch;
    const result = stream.providerResolveResult;
    const filename = result?.streams.find((row) => row.id === result.selectedStreamId)?.metadata
      ?.filename;
    const list = await addon({
      ...coordinates,
      imdbId: id,
      language,
      filename: typeof filename === "string" ? filename : undefined,
    });
    if (!list.length) return anime && type === "series" ? unknown : noMatch;
    return {
      list,
      selected: list[0]?.url ?? null,
      failed: false,
      outcome: "ok",
    };
  } catch {
    return { ...empty, failed: true, outcome: signal.aborted ? "cancelled" : "failed" };
  }
}
