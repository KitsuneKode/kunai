import type { SearchResult } from "@/domain/types";

import {
  ANILIST_MEDIA_FIELDS,
  anilistMediaToSearchResult,
  fetchAniListMedia,
} from "./CatalogDiscoveryService";

/** One anime by its AniList or MyAnimeList id. Empty when AniList does not know it. */
export async function lookupAnime(
  by: "anilist" | "mal",
  id: string,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const media = await fetchAniListMedia(
    "AniList title",
    {
      query: `query($ids:[Int]){
    Page(page:1, perPage:1){
      media(${by === "mal" ? "idMal_in" : "id_in"}:$ids, type:ANIME){
${ANILIST_MEDIA_FIELDS}
      }
    }
  }`,
      variables: { ids: [Number(id)] },
    },
    signal,
  );
  return media.map(anilistMediaToSearchResult);
}
