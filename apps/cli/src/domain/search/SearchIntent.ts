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

  return {
    query: input.query?.trim() ?? "",
    ...(input.mode ? { mode: input.mode } : {}),
    ...(normalizedFilters.type ? { type: normalizedFilters.type } : {}),
    genres: normalizedFilters.genres ?? [],
    ...(normalizedFilters.withoutGenres?.length
      ? { withoutGenres: normalizedFilters.withoutGenres }
      : {}),
    ...(normalizedFilters.origin ? { origin: normalizedFilters.origin } : {}),
    ...(normalizedFilters.maxMinutes ? { maxMinutes: normalizedFilters.maxMinutes } : {}),
    ...(normalizedFilters.status ? { status: normalizedFilters.status } : {}),
    ...(normalizedFilters.year ? { year: normalizedFilters.year } : {}),
    ...(typeof normalizedFilters.minRating === "number"
      ? { minRating: normalizedFilters.minRating }
      : {}),
    ...(normalizedFilters.watched ? { watched: normalizedFilters.watched } : {}),
    ...(typeof normalizedFilters.downloaded === "boolean"
      ? { downloaded: normalizedFilters.downloaded }
      : {}),
    ...(normalizedFilters.release ? { release: normalizedFilters.release } : {}),
    ...(normalizedFilters.audio ? { audio: normalizedFilters.audio } : {}),
    ...(normalizedFilters.subtitles ? { subtitles: normalizedFilters.subtitles } : {}),
    ...(normalizedFilters.provider ? { provider: normalizedFilters.provider } : {}),
    ...(input.sort ? { sort: input.sort } : {}),
  };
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

  return {
    ...filters,
    ...(normalizedGenres && normalizedGenres.length > 0 ? { genres: normalizedGenres } : {}),
    ...(withoutGenres ? { withoutGenres } : {}),
    ...(normalizedMinRating === undefined ? null : { minRating: normalizedMinRating }),
    ...(normalizedYear === undefined ? null : { year: normalizedYear }),
    ...(normalizedAudio ? { audio: normalizedAudio } : {}),
    ...(normalizedSubtitles ? { subtitles: normalizedSubtitles } : {}),
  };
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
