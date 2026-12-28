import {
  matchesLibraryDownloadedFilter,
  matchesLibraryReleaseFilter,
  matchesLibraryWatchedFilter,
} from "@/app/search/browse-local-filter-facts";
import { filterWordsFor } from "@/domain/search/filter-catalog";
import type {
  FilterState,
  FilterStateKey,
  ReleaseFilter,
  SearchIntentMode,
  SearchSort,
  SearchIntentTypeFilter,
  WatchFilter,
} from "@/domain/search/SearchIntent";
import { clearFilterStateKey, describeFilterStateChips } from "@/domain/search/SearchIntent";
import { parseSearchIntentText } from "@/domain/search/SearchIntentParser";

import type { BrowseShellOption } from "./types";

export type BrowseResultTypeFilter = SearchIntentTypeFilter;

export type BrowseResultFilters = {
  readonly state: FilterState;
  readonly type: BrowseResultTypeFilter;
  readonly genres?: readonly string[];
  readonly year?: string;
  readonly minRating?: number;
  readonly mode?: SearchIntentMode;
  readonly provider?: string;
  readonly downloaded?: boolean;
  readonly watched?: WatchFilter;
  readonly release?: ReleaseFilter;
  readonly sort?: SearchSort;
  readonly ignoredFilterCount?: number;
};

export type ParsedBrowseFilterQuery = {
  readonly searchQuery: string;
  readonly filters: BrowseResultFilters;
};

export function parseBrowseFilterQuery(query: string): ParsedBrowseFilterQuery {
  const parsedIntent = parseSearchIntentText(query);

  return {
    searchQuery: parsedIntent.query,
    filters: browseFiltersFromState(parsedIntent.filterState, parsedIntent.errors.length),
  };
}

function browseFiltersFromState(state: FilterState, ignoredFilterCount = 0): BrowseResultFilters {
  const type = state.type ?? "all";
  let year: string | undefined;
  if (typeof state.year === "number") {
    year = String(state.year);
  }
  return {
    state,
    type,
    ...(state.genres.length ? { genres: state.genres } : {}),
    ...(year ? { year } : null),
    ...(typeof state.minRating === "number" ? { minRating: state.minRating } : {}),
    ...(state.mode ? { mode: state.mode } : {}),
    ...(state.provider ? { provider: state.provider } : {}),
    ...(typeof state.downloaded === "boolean" ? { downloaded: state.downloaded } : {}),
    ...(state.watched ? { watched: state.watched } : {}),
    ...(state.release ? { release: state.release } : {}),
    ...(state.sort ? { sort: state.sort } : {}),
    ...(ignoredFilterCount ? { ignoredFilterCount } : null),
  };
}

export function applyBrowseResultFilters<T>(
  options: readonly BrowseShellOption<T>[],
  filters: BrowseResultFilters,
): readonly BrowseShellOption<T>[] {
  const keys = browseKeys(options, filters);
  return filterOptions(options, filters, keys);
}

function browseKeys<T>(
  options: readonly BrowseShellOption<T>[],
  filters: BrowseResultFilters,
): Set<FilterStateKey> {
  const keys = new Set<FilterStateKey>();
  if (filters.type !== "all" && canApplyTypeFilterAtBrowse(options, filters.type)) keys.add("type");
  if (filters.state.year && options.some((option) => getOptionYear(option) !== null))
    keys.add("year");
  if (
    filters.minRating !== undefined &&
    options.some((option) => parseOptionRating(option) !== null)
  )
    keys.add("minRating");
  if (filters.provider) keys.add("provider");
  for (const key of ["downloaded", "watched", "release"] as const) {
    if (
      filters[key] !== undefined &&
      options.some((option) => option.localFilterFacts?.[key] !== undefined)
    )
      keys.add(key);
  }
  return keys;
}

function filterOptions<T>(
  options: readonly BrowseShellOption<T>[],
  filters: BrowseResultFilters,
  keys: Set<FilterStateKey>,
) {
  if (!keys.size) return options;
  return options.filter((option) => {
    if (keys.has("type") && !getOptionTypeFilterMatch(option, filters.type)) return false;
    if (keys.has("year") && filters.state.year && !matchesOptionYear(option, filters.state.year))
      return false;
    if (
      keys.has("minRating") &&
      filters.minRating !== undefined &&
      (parseOptionRating(option) ?? -1) < filters.minRating
    )
      return false;
    if (
      keys.has("provider") &&
      filters.provider &&
      !matchesProviderFilter(option, filters.provider)
    )
      return false;
    if (
      keys.has("downloaded") &&
      filters.downloaded !== undefined &&
      !matchesLibraryDownloadedFilter(option.localFilterFacts, filters.downloaded)
    )
      return false;
    if (
      keys.has("watched") &&
      filters.watched &&
      !matchesLibraryWatchedFilter(option.localFilterFacts, filters.watched)
    )
      return false;
    if (
      keys.has("release") &&
      filters.release &&
      !matchesLibraryReleaseFilter(option.localFilterFacts, filters.release)
    )
      return false;
    return true;
  });
}

function canApplyTypeFilterAtBrowse<T>(
  options: readonly BrowseShellOption<T>[],
  wanted: BrowseResultTypeFilter,
): boolean {
  if (wanted === "all") return true;
  if (wanted === "video" || wanted === "short" || wanted === "playlist" || wanted === "channel") {
    return options.some((option) => option.localFilterFacts?.resultKind !== undefined);
  }
  return options.some(
    (option) => option.localFilterFacts?.mediaType !== undefined || getLegacyPreviewType(option),
  );
}

export function describeBrowseResultFilters(filters: BrowseResultFilters): readonly string[] {
  return [
    ...describeFilterStateChips(filters.state),
    filters.ignoredFilterCount ? `${filters.ignoredFilterCount} ignored` : null,
  ].filter((value): value is string => Boolean(value));
}

export function clearBrowseResultFilter(
  filters: BrowseResultFilters,
  key: FilterStateKey,
): BrowseResultFilters {
  return browseFiltersFromState(
    clearFilterStateKey(filters.state, key),
    filters.ignoredFilterCount,
  );
}

export function hasBrowseResultFilters(filters: BrowseResultFilters): boolean {
  return describeBrowseResultFilters(filters).length > 0;
}

export type BrowseSearchFilterBadges = {
  readonly upstreamFilterBadges: readonly FilterStateKey[];
  readonly localFilterBadges: readonly FilterStateKey[];
  readonly unsupportedFilterBadges: readonly FilterStateKey[];
};

export type BrowseSearchPostProcessInput<T> = {
  readonly options: readonly BrowseShellOption<T>[];
} & Partial<BrowseSearchFilterBadges>;

export function processBrowseSearchResults<T>(
  response: BrowseSearchPostProcessInput<T>,
  parsedQuery: ParsedBrowseFilterQuery,
) {
  const { filters } = parsedQuery;
  const badges = reconcileBrowseSearchFilterBadges(filters, response.options, response);
  const newlyLocal = new Set(
    badges.localFilterBadges.filter((key) => !response.localFilterBadges?.includes(key)),
  );
  return {
    options: filterOptions(response.options, filters, newlyLocal),
    filters,
    ...badges,
  };
}

export function reconcileBrowseSearchFilterBadges<T>(
  filters: BrowseResultFilters,
  options: readonly BrowseShellOption<T>[],
  badges: Partial<BrowseSearchFilterBadges>,
): BrowseSearchFilterBadges {
  const upstream = new Set(badges.upstreamFilterBadges);
  const local = new Set(badges.localFilterBadges);
  const unsupported = new Set(badges.unsupportedFilterBadges);
  const available = browseKeys(options, filters);
  for (const { key } of filterWordsFor(filters.state)) {
    if (upstream.has(key) || local.has(key)) continue;
    if (key === "mode" && badges.upstreamFilterBadges && !unsupported.has(key)) {
      upstream.add(key);
    } else if (
      available.has(key) &&
      (!unsupported.has(key) || key === "downloaded" || key === "watched" || key === "release")
    ) {
      local.add(key);
      unsupported.delete(key);
    } else unsupported.add(key);
  }
  return {
    upstreamFilterBadges: [...upstream],
    localFilterBadges: [...local],
    unsupportedFilterBadges: [...unsupported],
  };
}

function getOptionTypeFilterMatch<T>(
  option: BrowseShellOption<T>,
  wanted: SearchIntentTypeFilter,
): boolean {
  if (wanted === "all") return true;
  const facts = option.localFilterFacts;
  if (wanted === "video" || wanted === "short" || wanted === "playlist" || wanted === "channel") {
    return facts?.resultKind === wanted;
  }
  if (wanted === "movie" || wanted === "series") {
    return (facts?.mediaType ?? getLegacyPreviewType(option)) === wanted;
  }
  return true;
}

function matchesOptionYear<T>(
  option: BrowseShellOption<T>,
  filter: NonNullable<FilterState["year"]>,
): boolean {
  const optionYear = getOptionYear(option);
  if (optionYear === null) return false;
  if (typeof filter === "number") return optionYear === filter;
  if (typeof filter.from === "number" && optionYear < filter.from) return false;
  if (typeof filter.to === "number" && optionYear > filter.to) return false;
  return true;
}

function getOptionYear<T>(option: BrowseShellOption<T>): number | null {
  const factYear = option.localFilterFacts?.year;
  if (typeof factYear === "number" && Number.isFinite(factYear)) return factYear;
  for (const meta of option.previewMeta ?? []) {
    if (/^\d{4}$/.test(meta)) return Number.parseInt(meta, 10);
  }
  return null;
}

function getLegacyPreviewType<T>(option: BrowseShellOption<T>): "movie" | "series" | undefined {
  const type = option.previewMeta?.find((value) => value === "Film" || value === "Series");
  return type === "Film" ? "movie" : type === "Series" ? "series" : undefined;
}

function parseOptionRating<T>(option: BrowseShellOption<T>): number | null {
  const rating = option.previewRating ?? option.previewMeta?.find((value) => value.includes("/10"));
  if (!rating) return null;
  const parsed = Number.parseFloat(rating);
  return Number.isFinite(parsed) ? parsed : null;
}

function matchesProviderFilter<T>(option: BrowseShellOption<T>, provider: string): boolean {
  return getOptionSearchText(option).includes(provider.trim().toLowerCase());
}

function getOptionSearchText<T>(option: BrowseShellOption<T>): string {
  const facts: string[] = [];
  for (const fact of option.previewFacts ?? []) {
    if (fact.label) facts.push(fact.label);
    if (fact.detail) facts.push(fact.detail);
  }
  return [
    option.label,
    option.detail,
    option.previewTitle,
    option.previewBody,
    option.previewNote,
    option.previewRating,
    ...(option.previewMeta ?? []),
    ...facts,
  ]
    .filter((value): value is string => typeof value === "string" && value.length > 0)
    .join(" ")
    .toLowerCase();
}

/** The filters in force, as the result line names them. One nobody could apply says so. */
export function filterWords(
  processed: BrowseSearchFilterBadges & { readonly filters: BrowseResultFilters },
): readonly string[] {
  const words = filterWordsFor(processed.filters.state).map(({ key, label }) => {
    const applied =
      processed.upstreamFilterBadges.includes(key) || processed.localFilterBadges.includes(key);
    if (!applied) return label + " ignored";
    return processed.unsupportedFilterBadges.includes(key) ? label + " partly ignored" : label;
  });
  if (processed.filters.ignoredFilterCount)
    words.push(processed.filters.ignoredFilterCount + " ignored");
  return words;
}
