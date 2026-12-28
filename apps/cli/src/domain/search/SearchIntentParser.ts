import { canonicalGenre, genreLabel, isKnownGenre, parseYearToken } from "./filter-catalog";
import type {
  AiringStatus,
  FilterState,
  ReleaseFilter,
  SearchIntentFilters,
  SearchIntentMode,
  SearchIntentTypeFilter,
  SearchSort,
  WatchFilter,
} from "./SearchIntent";
import { normalizeFilterState } from "./SearchIntent";

export type SearchIntentParseError = {
  readonly key: string;
  readonly value: string;
  readonly reason: "unsupported-filter" | "unsupported-value";
  readonly message?: string;
};

export type SearchIntentParseCorrection = {
  readonly from: string;
  readonly to: string;
  readonly message: string;
};

export type ParsedSearchIntentText = {
  readonly query: string;
  readonly filterState: FilterState;
  readonly filters: SearchIntentFilters;
  readonly sort?: SearchSort;
  readonly mode?: SearchIntentMode;
  readonly errors: readonly SearchIntentParseError[];
  readonly corrections: readonly SearchIntentParseCorrection[];
};

const SEARCH_MODES = new Set<SearchIntentMode>(["anime", "series", "movie", "youtube", "all"]);
const TYPE_FILTERS = new Set<SearchIntentTypeFilter>([
  "movie",
  "series",
  "all",
  "video",
  "playlist",
  "channel",
]);
const WATCH_FILTERS = new Set<WatchFilter>(["any", "unwatched", "watching", "completed"]);
const RELEASE_FILTERS = new Set<ReleaseFilter>(["today", "this-week", "upcoming"]);
const SEARCH_SORTS = new Set<SearchSort>(["relevance", "progress", "recent", "popular", "rating"]);

export function parseSearchIntentText(text: string): ParsedSearchIntentText {
  const terms: string[] = [];
  const errors: SearchIntentParseError[] = [];
  const corrections: SearchIntentParseCorrection[] = [];
  const filters: {
    type?: SearchIntentTypeFilter;
    genres?: string[];
    withoutGenres?: string[];
    origin?: string;
    maxMinutes?: number;
    status?: AiringStatus;
    minRating?: number;
    provider?: string;
    downloaded?: boolean;
    watched?: WatchFilter;
    year?: SearchIntentFilters["year"];
    release?: ReleaseFilter;
    audio?: string;
    subtitles?: string;
  } = {};
  let mode: SearchIntentMode | undefined;
  let sort: SearchSort | undefined;

  for (const token of text.trim().split(/\s+/).filter(Boolean)) {
    const parsed = parseToken(token);
    if (!parsed) {
      terms.push(token);
      continue;
    }

    const { key, value } = parsed;
    if (key === "mode") {
      if (isSearchMode(value)) mode = value;
      else errors.push({ key, value, reason: "unsupported-value" });
      continue;
    }
    if (key === "type") {
      if (value === "anime") {
        mode = "anime";
        corrections.push({
          from: "type:anime",
          to: "mode:anime",
          message: "Interpreted type:anime as mode:anime",
        });
        continue;
      }
      if (value === "short") {
        errors.push({
          key,
          value,
          reason: "unsupported-value",
          message: "YouTube search cannot filter Shorts",
        });
        continue;
      }
      if (isTypeFilter(value)) filters.type = value;
      else errors.push({ key, value, reason: "unsupported-value" });
      continue;
    }
    if (key === "genre" || key === "genres") {
      const genres = parseGenreFilter(value);
      if (genres.length > 0) {
        const wanted = [...(filters.genres ?? [])];
        const without = [...(filters.withoutGenres ?? [])];
        for (const raw of genres) {
          const excluded = raw.startsWith("-");
          const rawName = excluded ? raw.slice(1) : raw;
          if (!isKnownGenre(rawName)) {
            errors.push({
              key: "genre",
              value: raw,
              reason: "unsupported-value",
              message: `Genre "${rawName}" is not recognised`,
            });
            continue;
          }
          const id = canonicalGenre(rawName);
          const removeFrom = excluded ? wanted : without;
          const addTo = excluded ? without : wanted;
          const existingOpposite = removeFrom.indexOf(id);
          if (existingOpposite >= 0) {
            removeFrom.splice(existingOpposite, 1);
            const label = genreLabel(id);
            corrections.push({
              from: excluded ? `genre:${id}` : `genre:-${id}`,
              to: excluded ? `genre:-${id}` : `genre:${id}`,
              message: excluded
                ? `Using not ${label} (replaces ${label})`
                : `Using ${label} (replaces not ${label})`,
            });
          }
          if (!addTo.includes(id)) addTo.push(id);
        }
        filters.genres = wanted.length > 0 ? wanted : undefined;
        filters.withoutGenres = without.length > 0 ? without : undefined;
      } else errors.push({ key, value, reason: "unsupported-value" });
      continue;
    }
    if (key === "origin") {
      if (/^[a-z]{2}$/.test(value)) filters.origin = value;
      else errors.push({ key, value, reason: "unsupported-value" });
      continue;
    }
    if (key === "length") {
      if (/^[1-9]\d{0,2}$/.test(value)) filters.maxMinutes = Number(value);
      else errors.push({ key, value, reason: "unsupported-value" });
      continue;
    }
    if (key === "status") {
      if (value === "airing" || value === "finished") filters.status = value;
      else errors.push({ key, value, reason: "unsupported-value" });
      continue;
    }
    if (key === "rating" || key === "min") {
      const rating = parseRatingFilter(value);
      if (typeof rating === "number") filters.minRating = rating;
      else errors.push({ key, value, reason: "unsupported-value" });
      continue;
    }
    if (key === "provider") {
      filters.provider = value;
      continue;
    }
    if (key === "audio" || key === "lang" || key === "language") {
      filters.audio = value;
      continue;
    }
    if (key === "subtitle" || key === "subtitles" || key === "subs") {
      filters.subtitles = value;
      continue;
    }
    if (key === "downloaded") {
      if (value === "true" || value === "false") filters.downloaded = value === "true";
      else errors.push({ key, value, reason: "unsupported-value" });
      continue;
    }
    if (key === "watched") {
      if (isWatchFilter(value)) filters.watched = value;
      else errors.push({ key, value, reason: "unsupported-value" });
      continue;
    }
    if (key === "year") {
      const year = parseYearToken(value);
      if (year) filters.year = year;
      else errors.push({ key, value, reason: "unsupported-value" });
      continue;
    }
    if (key === "release") {
      if (isReleaseFilter(value)) filters.release = value;
      else errors.push({ key, value, reason: "unsupported-value" });
      continue;
    }
    if (key === "sort") {
      if (isSearchSort(value)) sort = value;
      else errors.push({ key, value, reason: "unsupported-value" });
      continue;
    }

    errors.push({ key, value, reason: "unsupported-filter" });
  }

  const filterState = normalizeFilterState({
    query: terms.join(" "),
    mode,
    type: filters.type,
    genres: filters.genres,
    withoutGenres: filters.withoutGenres,
    origin: filters.origin,
    maxMinutes: filters.maxMinutes,
    status: filters.status,
    year: filters.year,
    minRating: filters.minRating,
    watched: filters.watched,
    downloaded: filters.downloaded,
    release: filters.release,
    audio: filters.audio,
    subtitles: filters.subtitles,
    provider: filters.provider,
    sort,
  });

  return {
    query: filterState.query,
    filterState,
    filters,
    sort,
    mode,
    errors,
    corrections,
  };
}

export function describeSearchIntentFilters(input: {
  readonly filters: SearchIntentFilters;
  readonly mode?: SearchIntentMode;
  readonly sort?: SearchSort;
  readonly errors?: readonly SearchIntentParseError[];
}): readonly string[] {
  const { filters } = input;
  const badges = [
    input.mode ? `mode ${input.mode}` : null,
    filters.type && filters.type !== "all" ? `type ${filters.type}` : null,
    filters.genres?.length ? `genre ${filters.genres.join(",")}` : null,
    filters.withoutGenres?.length ? `genre not ${filters.withoutGenres.join(",")}` : null,
    filters.origin ? `origin ${filters.origin}` : null,
    filters.maxMinutes ? `length ${filters.maxMinutes}` : null,
    filters.status ? `status ${filters.status}` : null,
    typeof filters.minRating === "number" ? `rating >= ${filters.minRating}` : null,
    filters.provider ? `provider ${filters.provider}` : null,
    filters.audio ? `audio ${filters.audio}` : null,
    filters.subtitles ? `subtitles ${filters.subtitles}` : null,
    typeof filters.downloaded === "boolean" ? `downloaded ${filters.downloaded}` : null,
    filters.watched ? `watched ${filters.watched}` : null,
    filters.year ? `year ${formatYear(filters.year)}` : null,
    filters.release ? `release ${filters.release}` : null,
    input.sort && input.sort !== "relevance" ? `sort ${input.sort}` : null,
    input.errors?.length ? `${input.errors.length} ignored` : null,
  ];

  return badges.filter((badge): badge is string => Boolean(badge));
}

function parseToken(token: string): { readonly key: string; readonly value: string } | null {
  const separator = token.indexOf(":");
  if (separator <= 0) return null;
  const key = token.slice(0, separator).trim().toLowerCase();
  const value = token
    .slice(separator + 1)
    .trim()
    .toLowerCase();
  return key && value ? { key, value } : null;
}

function parseGenreFilter(value: string): readonly string[] {
  return value
    .split(",")
    .map((genre) => genre.trim().toLowerCase())
    .filter((genre) => genre.replace(/^-/, "").length > 0);
}

function parseRatingFilter(value: string): number | null {
  if (!/^\d+(?:\.\d+)?$/.test(value)) return null;
  const rating = Number.parseFloat(value);
  if (!Number.isFinite(rating) || rating < 0 || rating > 10) return null;
  return rating;
}

function formatYear(year: SearchIntentFilters["year"]): string {
  if (typeof year === "number") return String(year);
  if (!year) return "";
  return `${year.from ?? ""}..${year.to ?? ""}`;
}

function isSearchMode(value: string): value is SearchIntentMode {
  return SEARCH_MODES.has(value as SearchIntentMode);
}

function isTypeFilter(value: string): value is SearchIntentTypeFilter {
  return TYPE_FILTERS.has(value as SearchIntentTypeFilter);
}

function isWatchFilter(value: string): value is WatchFilter {
  return WATCH_FILTERS.has(value as WatchFilter);
}

function isReleaseFilter(value: string): value is ReleaseFilter {
  return RELEASE_FILTERS.has(value as ReleaseFilter);
}

function isSearchSort(value: string): value is SearchSort {
  return SEARCH_SORTS.has(value as SearchSort);
}
