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
import { normalizeIsoLanguageCode } from "@kunai/providers";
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

const empty: WyzieFetchResult = { list: [], selected: null, failed: false, outcome: "empty" };

export async function searchPlaybackSubtitles(
  services: Services,
  input: {
    title: TitleInfo;
    episode: EpisodeInfo;
    mode: ShellMode;
    stream: StreamInfo;
    language: string;
    signal: AbortSignal;
  },
  wyzie = resolveSubtitlesByTmdbId,
  addon = addonTracks,
): Promise<WyzieFetchResult> {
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
  const { type } = title;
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
    return empty;
  if (
    anime &&
    (!tmdbId ||
      (type === "movie" &&
        (map?.confidence !== "high" ||
          map.tmdbMedia !== "movie" ||
          map.tmdbId !== tmdbId ||
          map.anilistId !== anilistId)))
  )
    return empty;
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
    const match = selectAutomaticSubtitle(
      result.list.filter(
        (track) =>
          track.url !== stream.subtitle &&
          !stream.subtitleList?.some((item) => item.url === track.url),
      ),
      language,
      { fallbackLang: null },
    );
    if (match) return { ...result, selected: match.url };
    if (services.config.getRaw().subtitleAddon !== true)
      return { ...result, list: [], selected: null };
  }
  if (signal.aborted || services.config.getRaw().subtitleAddon !== true) return empty;
  try {
    const id =
      (anime ? map?.imdbId : imdbId) ??
      (tmdbId &&
        (await resolveImdbIdFromTmdb({ tmdbId: Number(tmdbId), mediaKind: type, signal })));
    if (!id || signal.aborted) return empty;
    const result = stream.providerResolveResult;
    const filename = result?.streams.find((row) => row.id === result.selectedStreamId)?.metadata
      ?.filename;
    const list = await addon({
      ...coordinates,
      imdbId: id,
      language,
      filename: typeof filename === "string" ? filename : undefined,
    });
    return {
      list,
      selected: list[0]?.url ?? null,
      failed: false,
      outcome: list.length ? "ok" : "empty",
    };
  } catch {
    return { ...empty, failed: true, outcome: signal.aborted ? "cancelled" : "failed" };
  }
}
