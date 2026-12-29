export type SearchIntentMode = "series" | "anime" | "movie" | "youtube" | "all";
export type SearchIntentTypeFilter =
  | "movie"
  | "series"
  | "all"
  | "video"
  | "short"
  | "playlist"
  | "channel";
export type WatchFilter = "any" | "unwatched" | "watching" | "completed";
export type ReleaseFilter = "today" | "this-week" | "upcoming";
export type AiringStatus = "airing" | "finished";
export type SearchSort = "relevance" | "progress" | "recent" | "popular" | "rating";

export type SearchIntentFilters = {
  readonly type?: SearchIntentTypeFilter;
  /** Every one of these must match. */
  readonly genres?: readonly string[];
  readonly withoutGenres?: readonly string[];
  /** The language a title was made in, not its audio track: `ko`. */
  readonly origin?: string;
  readonly maxMinutes?: number;
  readonly status?: AiringStatus;
  readonly minRating?: number;
  readonly provider?: string;
  readonly downloaded?: boolean;
  readonly watched?: WatchFilter;
  readonly year?: number | { readonly from?: number; readonly to?: number };
  readonly release?: ReleaseFilter;
  readonly audio?: string;
  readonly subtitles?: string;
};

export type SearchIntent = {
  readonly query: string;
  readonly mode: SearchIntentMode;
  readonly filters: SearchIntentFilters;
  readonly sort: SearchSort;
};

export type FilterState = {
  readonly query: string;
  readonly mode?: SearchIntentMode;
  readonly type?: SearchIntentTypeFilter;
  readonly genres: readonly string[];
  readonly withoutGenres?: readonly string[];
  readonly origin?: string;
  readonly maxMinutes?: number;
  readonly status?: AiringStatus;
  readonly year?: SearchIntentFilters["year"];
  readonly minRating?: number;
  readonly watched?: WatchFilter;
  readonly downloaded?: boolean;
  readonly release?: ReleaseFilter;
  readonly audio?: string;
  readonly subtitles?: string;
  readonly provider?: string;
  readonly sort?: SearchSort;
};

export type FilterStateKey =
  | "mode"
  | "type"
  | "genres"
  | "origin"
  | "maxMinutes"
  | "status"
  | "year"
  | "minRating"
  | "watched"
  | "downloaded"
  | "release"
  | "audio"
  | "subtitles"
  | "provider"
  | "sort";

export function normalizeSearchIntent(input: {
  readonly query: string;
  readonly mode: SearchIntentMode;
  readonly filters?: SearchIntentFilters;
  readonly sort?: SearchSort;
}): SearchIntent {
  return {
    query: input.query.trim(),
    mode: input.mode,
    filters: normalizeFilters(input.filters ?? {}),
    sort: input.sort ?? "relevance",
  };
}

type MutableFilterState = { -readonly [K in keyof FilterState]: FilterState[K] };
type MutableSearchIntentFilters = {
  -readonly [K in keyof SearchIntentFilters]: SearchIntentFilters[K];
};

export function normalizeFilterState(input: Partial<FilterState>): FilterState {
  const normalizedGenres = input.genres?.map((genre) => genre.trim()).filter(Boolean) ?? [];
  const normalizedFilters = normalizeFilters({
    type: input.type,
    genres: normalizedGenres,
    withoutGenres: input.withoutGenres,
    origin: input.origin,
    maxMinutes: input.maxMinutes,
    status: input.status,
    minRating: input.minRating,
    provider: input.provider,
    downloaded: input.downloaded,
    watched: input.watched,
    year: input.year,
    release: input.release,
    audio: input.audio,
    subtitles: input.subtitles,
  });

  const state: MutableFilterState = {
    query: input.query?.trim() ?? "",
    genres: normalizedFilters.genres ?? [],
  };
  if (input.mode) state.mode = input.mode;
  if (normalizedFilters.type) state.type = normalizedFilters.type;
  if (normalizedFilters.withoutGenres?.length) {
    state.withoutGenres = normalizedFilters.withoutGenres;
  }
  if (normalizedFilters.origin) state.origin = normalizedFilters.origin;
  if (normalizedFilters.maxMinutes) state.maxMinutes = normalizedFilters.maxMinutes;
  if (normalizedFilters.status) state.status = normalizedFilters.status;
  if (normalizedFilters.year) state.year = normalizedFilters.year;
  if (normalizedFilters.minRating !== undefined) state.minRating = normalizedFilters.minRating;
  if (normalizedFilters.watched) state.watched = normalizedFilters.watched;
  if (normalizedFilters.downloaded !== undefined) state.downloaded = normalizedFilters.downloaded;
  if (normalizedFilters.release) state.release = normalizedFilters.release;
  if (normalizedFilters.audio) state.audio = normalizedFilters.audio;
  if (normalizedFilters.subtitles) state.subtitles = normalizedFilters.subtitles;
  if (normalizedFilters.provider) state.provider = normalizedFilters.provider;
  if (input.sort) state.sort = input.sort;
  return state;
}

export function filterStateToSearchIntent(
  state: FilterState,
  fallbackMode: SearchIntentMode,
): SearchIntent {
  return normalizeSearchIntent({
    query: state.query,
    mode: state.mode ?? fallbackMode,
    filters: {
      type: state.type,
      genres: state.genres,
      withoutGenres: state.withoutGenres,
      origin: state.origin,
      maxMinutes: state.maxMinutes,
      status: state.status,
      minRating: state.minRating,
      provider: state.provider,
      downloaded: state.downloaded,
      watched: state.watched,
      year: state.year,
      release: state.release,
      audio: state.audio,
      subtitles: state.subtitles,
    },
    sort: state.sort,
  });
}

export function clearFilterStateKey(state: FilterState, key: FilterStateKey): FilterState {
  if (key === "genres") {
    return normalizeFilterState({ ...state, genres: [], withoutGenres: [] });
  }
  const next = { ...state } as Partial<Record<FilterStateKey, unknown>> & Partial<FilterState>;
  delete next[key];
  return normalizeFilterState(next);
}

export function describeFilterStateChips(state: FilterState): readonly string[] {
  return [
    state.mode ? `mode ${state.mode}` : null,
    state.type && state.type !== "all" ? `type ${state.type}` : null,
    state.genres.length ? `genre ${state.genres.join(",")}` : null,
    state.withoutGenres?.length ? `genre not ${state.withoutGenres.join(",")}` : null,
    state.origin ? `origin ${state.origin}` : null,
    state.maxMinutes ? `length ${state.maxMinutes}` : null,
    state.status ? `status ${state.status}` : null,
    state.year ? `year ${formatYear(state.year)}` : null,
    typeof state.minRating === "number" ? `rating >= ${state.minRating}` : null,
    typeof state.downloaded === "boolean" ? `downloaded ${state.downloaded}` : null,
    state.watched ? `watched ${state.watched}` : null,
    state.release ? `release ${state.release}` : null,
    state.audio ? `audio ${state.audio}` : null,
    state.subtitles ? `subtitles ${state.subtitles}` : null,
    state.provider ? `provider ${state.provider}` : null,
    state.sort && state.sort !== "relevance" ? `sort ${state.sort}` : null,
  ].filter((chip): chip is string => Boolean(chip));
}

function normalizeFilters(filters: SearchIntentFilters): SearchIntentFilters {
  const year = filters.year;
  const normalizedYear = typeof year === "object" && year ? normalizeYearRange(year) : year;
  const normalizedGenres = filters.genres?.map((genre) => genre.trim()).filter(Boolean);
  const withoutGenres = filters.withoutGenres?.map((genre) => genre.trim()).filter(Boolean);
  const normalizedMinRating =
    typeof filters.minRating === "number" && Number.isFinite(filters.minRating)
      ? Math.min(10, Math.max(0, filters.minRating))
      : undefined;
  const normalizedAudio = filters.audio?.trim().toLowerCase() || undefined;
  const normalizedSubtitles = filters.subtitles?.trim().toLowerCase() || undefined;

  const next: MutableSearchIntentFilters = {
    ...filters,
  };
  if (normalizedGenres && normalizedGenres.length > 0) next.genres = normalizedGenres;
  if (withoutGenres) next.withoutGenres = withoutGenres;
  if (normalizedMinRating !== undefined) next.minRating = normalizedMinRating;
  if (normalizedYear !== undefined) next.year = normalizedYear;
  if (normalizedAudio) next.audio = normalizedAudio;
  if (normalizedSubtitles) next.subtitles = normalizedSubtitles;
  return next;
}

function formatYear(year: SearchIntentFilters["year"]): string {
  if (typeof year === "number") return String(year);
  if (!year) return "";
  return `${year.from ?? ""}..${year.to ?? ""}`;
}

function normalizeYearRange(range: { readonly from?: number; readonly to?: number }): {
  readonly from?: number;
  readonly to?: number;
} {
  if (typeof range.from === "number" && typeof range.to === "number") {
    return {
      from: Math.min(range.from, range.to),
      to: Math.max(range.from, range.to),
    };
  }
  return range;
}
