import { fetchArmIdGraph, fetchArmShowEntries } from "@/services/catalog/arm-client";
import { createEpisodeMarksCache } from "@/services/catalog/episode-marks-cache";
import { EpisodeMarksService } from "@/services/catalog/EpisodeMarksService";
import { lookupFetch } from "@/services/network/lookup-fetch";
import { fetchEpisodes, fetchSeasons } from "@/tmdb";
import { jikanEpisodes } from "@kunai/providers";
import type { RecommendationCacheRepository } from "@kunai/storage";

export function createEpisodeMarksService(
  repository: Pick<RecommendationCacheRepository, "get" | "set">,
): EpisodeMarksService {
  return new EpisodeMarksService({
    cache: createEpisodeMarksCache(repository),
    loadList: (malId) => jikanEpisodes.load(malId, lookupFetch),
    findMalId: async (anilistId) => {
      const graph = await fetchArmIdGraph("anilist", anilistId);
      return graph === undefined ? undefined : (graph?.malId ?? null);
    },
    findShowEntries: fetchArmShowEntries,
    loadSeasons: fetchSeasons,
    loadEpisodes: fetchEpisodes,
  });
}
