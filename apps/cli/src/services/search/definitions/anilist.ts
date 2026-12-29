import { catalogBackdropArtwork } from "@/domain/catalog/resolve-catalog-poster-url";
import { stripHtml } from "@/domain/catalog/strip-html";
import { anilistCatalogStructure } from "@/domain/media/anilist-format";
import { canonicalGenre, genreExistsFor } from "@/domain/search/filter-catalog";
import type { SearchIntent } from "@/domain/search/SearchIntent";
import { clipProse } from "@/domain/text-display";
import type { SearchMetadata, SearchResult, TitleAlias, TitleInfo } from "@/domain/types";
import { AniListRequestError, postAniListGraphql } from "@/services/catalog/anilist-client";
import type { JsonObject, JsonValue } from "@kunai/types";

import { collectSearchPages, type SearchPagePolicy, type SearchPage } from "../search-pages";
import type { SearchDeps, SearchService } from "../SearchService";

type AniListSearchMedia = {
  readonly id: number;
  readonly genres?: readonly string[];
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
    policy?: SearchPagePolicy,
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

    const { genres } = aniListGenres(searchIntent);
    const intersection = genres.length > 1;
    const series = searchIntent.filters.type === "series";
    const recent = searchIntent.sort === "recent";
    const minimum = searchIntent.filters.minRating;
    const read = async (page: number): Promise<SearchPage> => {
      let payload: JsonObject;
      try {
        payload = await postAniListGraphql(
          { query: body.query, variables: { ...body.variables, page } },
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
        data?: {
          Page?: {
            pageInfo?: { hasNextPage?: boolean; lastPage?: number };
            media?: readonly AniListSearchMedia[];
          };
        };
      };
      const answer = data.data?.Page;
      if (!answer) throw new Error("AniList search failed: missing page");
      const results = (answer.media ?? [])
        .filter((row) => !intersection || genres.every((genre) => row.genres?.includes(genre)))
        // The API can return the boundary score itself and undated cancelled entries.
        .filter(
          (row) =>
            minimum === undefined ||
            typeof row.averageScore !== "number" ||
            row.averageScore >= minimum * 10,
        )
        .filter((row) => !recent || row.startDate?.year)
        .map(anilistMediaToSearchResult)
        .filter((row) => !series || row.type === "series");
      const info = answer.pageInfo;
      return {
        results,
        lastPage:
          info?.hasNextPage === false
            ? page
            : (info?.lastPage ?? (info?.hasNextPage ? page + 1 : page)),
      };
    };
    const narrow =
      policy?.narrow ??
      (intersection || series || recent || minimum !== undefined
        ? async (rows: SearchResult[]) => rows
        : undefined);
    const results = await collectSearchPages(
      [read],
      signal,
      narrow || policy ? { ...policy, narrow } : undefined,
    );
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
  const { genres, withoutGenres } = aniListGenres(intent);
  if (genres.length) variables.genres = genres;
  if (withoutGenres.length) variables.withoutGenres = withoutGenres;
  const { minRating, type, year, status } = intent.filters;
  if (minRating !== undefined) variables.score = Math.ceil(minRating * 10) - 1;
  if (type === "movie") variables.formats = ["MOVIE"];
  if (type === "series") variables.formats = ["TV", "TV_SHORT", "ONA", "OVA", "SPECIAL", "MUSIC"];
  if (status) variables.status = status === "airing" ? "RELEASING" : "FINISHED";
  const range = typeof year === "number" ? { from: year, to: year } : year;
  if (range?.from !== undefined) variables.after = (range.from - 1) * 10000 + 1231;
  if (range?.to !== undefined) variables.before = (range.to + 1) * 10000 + 101;
  if (intent.sort === "recent") {
    const tomorrow = new Date(Date.now() + 86_400_000)
      .toISOString()
      .slice(0, 10)
      .replaceAll("-", "");
    variables.before = Math.min(Number(tomorrow), Number(variables.before ?? Infinity));
  }
  return {
    query: `query($page:Int,$search:String,$genres:[String],$withoutGenres:[String],$after:FuzzyDateInt,$before:FuzzyDateInt,$score:Int,$sort:[MediaSort],$formats:[MediaFormat],$status:MediaStatus){
      Page(page:$page, perPage:${genres.length > 1 ? 50 : 20}){
        pageInfo{hasNextPage lastPage}
        media(type:ANIME, search:$search, genre_in:$genres, genre_not_in:$withoutGenres,
          startDate_greater:$after, startDate_lesser:$before, averageScore_greater:$score,
          format_in:$formats, status:$status, sort:$sort, status_not:NOT_YET_RELEASED, isAdult:false){
          genres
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

export function aniListGenres({ filters }: SearchIntent) {
  const supported = (names: readonly string[] = []) =>
    names.filter((name) => genreExistsFor(name, "anime")).map(toAniListGenre);
  const genres = supported(filters.genres);
  const withoutGenres = supported(filters.withoutGenres);
  return {
    genres,
    withoutGenres,
    unsupported:
      genres.length !== (filters.genres?.length ?? 0) ||
      withoutGenres.length !== (filters.withoutGenres?.length ?? 0),
  };
}

function toAniListGenre(name: string): string {
  const genre = canonicalGenre(name);
  if (genre === "science-fiction") return "Sci-Fi";
  if (genre === "slice-of-life") return "Slice of Life";
  return genre
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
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
