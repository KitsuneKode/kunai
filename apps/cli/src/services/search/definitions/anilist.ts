import { catalogBackdropArtwork } from "@/domain/catalog/resolve-catalog-poster-url";
import { stripHtml } from "@/domain/catalog/strip-html";
import { anilistCatalogStructure } from "@/domain/media/anilist-format";
import type { SearchIntent } from "@/domain/search/SearchIntent";
import { clipProse } from "@/domain/text-display";
import type { SearchMetadata, SearchResult, TitleAlias, TitleInfo } from "@/domain/types";
import { AniListRequestError, postAniListGraphql } from "@/services/catalog/anilist-client";
import type { JsonObject, JsonValue } from "@kunai/types";

import type { SearchDeps, SearchService } from "../SearchService";

type AniListSearchMedia = {
  readonly id: number;
  readonly title?: {
    readonly romaji?: string | null;
    readonly english?: string | null;
    readonly native?: string | null;
  } | null;
  readonly coverImage?: {
    readonly extraLarge?: string | null;
    readonly large?: string | null;
  } | null;
  readonly bannerImage?: string | null;
  readonly description?: string | null;
  readonly episodes?: number | null;
  readonly format?: string | null;
  readonly duration?: number | null;
  readonly averageScore?: number | null;
  readonly popularity?: number | null;
  readonly startDate?: { readonly year?: number | null } | null;
  readonly synonyms?: readonly string[] | null;
};

export class AniListSearchService implements SearchService {
  readonly metadata: SearchMetadata = {
    id: "anilist",
    name: "AniList",
    description: "AniList GraphQL search and advanced anime discovery",
  };

  readonly servesCatalog = "anilist" as const;
  readonly compatibleProviders = ["anidb", "allanime", "allmanga", "hianime"];

  constructor(private deps: SearchDeps) {}

  async search(
    query: string,
    signal?: AbortSignal,
    intent?: SearchIntent,
  ): Promise<SearchResult[]> {
    const searchIntent = intent ?? {
      query,
      mode: "anime" as const,
      filters: {},
      sort: "relevance" as const,
    };
    const body = buildAniListSearchRequest(searchIntent);
    this.deps.logger.debug("AniList search", {
      query: searchIntent.query,
      filters: searchIntent.filters,
      sort: searchIntent.sort,
    });

    let payload: JsonObject;
    try {
      payload = await postAniListGraphql(
        { query: body.query, variables: body.variables },
        { signal, timeoutMs: 8000 },
      );
    } catch (error) {
      if (signal?.aborted) throw error;
      // Transport failures surface as the original error so connectivity
      // tracking still recognises "offline" (it reads the message).
      if (
        error instanceof AniListRequestError &&
        error.kind === "network" &&
        error.cause instanceof Error
      ) {
        throw error.cause;
      }
      const detail =
        error instanceof AniListRequestError ? (error.status ?? error.kind) : "request failed";
      throw new Error(`AniList search failed: ${detail}`, { cause: error });
    }

    // SAFETY: AniList's Page/media envelope for this query; fields are read optionally.
    const data = payload as {
      readonly data?: {
        readonly Page?: {
          readonly media?: readonly AniListSearchMedia[];
        };
      };
    };
    const results = (data.data?.Page?.media ?? []).map(anilistMediaToSearchResult);
    this.deps.logger.info("AniList search complete", {
      query: searchIntent.query,
      count: results.length,
    });
    return results;
  }

  async getTitleDetails(_id: string, _signal?: AbortSignal): Promise<TitleInfo | null> {
    return null;
  }
}

export function createAniListSearchService(deps: SearchDeps): SearchService {
  return new AniListSearchService(deps);
}

export function buildAniListSearchRequest(intent: SearchIntent): {
  readonly query: string;
  readonly variables: Record<string, JsonValue>;
} {
  const variables: Record<string, JsonValue> = {
    page: 1,
    sort: [toAniListSort(intent.sort, intent.query)],
  };
  if (intent.query.trim().length > 0) variables.search = intent.query.trim();
  if (intent.filters.genres?.length) {
    variables.genres = intent.filters.genres.map(toAniListGenre);
  }
  if (typeof intent.filters.minRating === "number") {
    variables.score = Math.round(intent.filters.minRating * 10);
  }
  if (typeof intent.filters.year === "number") variables.seasonYear = intent.filters.year;

  return {
    query: `query($page:Int,$search:String,$genres:[String],$seasonYear:Int,$score:Int,$sort:[MediaSort]){
      Page(page:$page, perPage:20){
        media(type:ANIME, search:$search, genre_in:$genres, seasonYear:$seasonYear, averageScore_greater:$score, sort:$sort, status_not:NOT_YET_RELEASED, isAdult:false){
          id
          title{romaji english native}
          coverImage{extraLarge large}
          bannerImage
          description(asHtml:false)
          episodes
          format
          duration
          averageScore
          popularity
          startDate{year}
          synonyms
        }
      }
    }`,
    variables,
  };
}

function toAniListSort(sort: SearchIntent["sort"], query: string): string {
  if (sort === "rating") return "SCORE_DESC";
  if (sort === "popular") return "POPULARITY_DESC";
  if (sort === "recent") return "START_DATE_DESC";
  return query.trim().length > 0 ? "SEARCH_MATCH" : "TRENDING_DESC";
}

function toAniListGenre(genre: string): string {
  return genre
    .trim()
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((part) => `${part[0]?.toUpperCase() ?? ""}${part.slice(1).toLowerCase()}`)
    .join(" ");
}

function anilistMediaToSearchResult(media: AniListSearchMedia): SearchResult {
  const title = media.title?.english || media.title?.romaji || media.title?.native || "Unknown";
  const posterPath = media.coverImage?.extraLarge ?? media.coverImage?.large ?? null;
  const structure = anilistCatalogStructure({
    format: media.format,
    episodes: media.episodes,
    durationMinutes: media.duration,
  });

  return {
    id: String(media.id),
    type: structure.type,
    title,
    titleAliases: buildAniListAliases(title, media),
    year: media.startDate?.year ? String(media.startDate.year) : "",
    overview: clipProse(stripHtml(media.description ?? "")),
    posterPath,
    posterSource: posterPath ? "AniList" : undefined,
    artwork: catalogBackdropArtwork(media.bannerImage),
    metadataSource: "AniList search",
    rating: typeof media.averageScore === "number" ? media.averageScore / 10 : null,
    popularity: media.popularity ?? null,
    episodeCount: structure.episodeCount,
    durationSeconds: structure.durationSeconds,
    isAnime: true,
    externalIds: { anilistId: String(media.id) },
  };
}

function buildAniListAliases(providerTitle: string, media: AniListSearchMedia): TitleAlias[] {
  return [
    { kind: "provider", value: providerTitle },
    media.title?.english ? { kind: "english", value: media.title.english } : null,
    media.title?.romaji ? { kind: "romaji", value: media.title.romaji } : null,
    media.title?.native ? { kind: "native", value: media.title.native } : null,
    ...(media.synonyms ?? []).slice(0, 3).map((value): TitleAlias => ({ kind: "synonym", value })),
  ].filter((value): value is TitleAlias => Boolean(value?.value));
}
