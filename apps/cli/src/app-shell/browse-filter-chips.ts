import { canonicalGenre, filterWordsFor, setFilterChoice } from "@/domain/search/filter-catalog";
import { filterStateToQueryTokens, serializeFilterStateQuery } from "@/domain/search/filter-query";
import { parsePastedLink } from "@/domain/search/pasted-link";
import type { FilterState, FilterStateKey } from "@/domain/search/SearchIntent";
import { clearFilterStateKey, normalizeFilterState } from "@/domain/search/SearchIntent";
import { searchIntentWarnings } from "@/domain/search/SearchIntentEngine";
import { parseSearchIntentText } from "@/domain/search/SearchIntentParser";

export { filterStateToQueryTokens, serializeFilterStateQuery };

export type BrowseEscFilterLayer = "loading" | "narrow" | "chips" | "query" | "cancel";

export type StructuredFilterChip = {
  readonly key: FilterStateKey;
  readonly label: string;
};

/**
 * A filter chip was cleared or peeled. Re-run the search when a prior search
 * exists so the user is never stranded — critically, this must still fire when
 * the current list is EMPTY (e.g. over-filtered to nothing), otherwise clearing
 * the offending chip would leave the user stuck on an empty result surface.
 */
export function shouldResearchAfterFilterChange(input: {
  readonly searchState: "idle" | "loading" | "ready" | "error";
  readonly lastSearchedQuery: string;
  readonly nextQuery: string;
}): boolean {
  if (input.searchState === "idle") return false;
  if (input.lastSearchedQuery.trim().length === 0) return false;
  return input.nextQuery.trim().length > 0;
}

/**
 * One Esc = undo the narrowest thing currently applied: narrow → chips → query
 * → cancel. Two Escapes from a typed search therefore clear the text and then
 * leave, which is the whole contract.
 *
 * There is deliberately no "reset results to trending" rung. It used to sit
 * between `query` and `cancel`, and it broke the ladder twice over: it ran a
 * full discovery refetch, so the second Esc looked like the page reloading
 * rather than going back; and because the refetch repopulated the list, the
 * condition that selected it stayed true forever, leaving no way to reach
 * `cancel` by Esc at all. Returning to trending is still a deliberate gesture
 * via `/trending` — it just is not what Escape means.
 */
export function nextBrowseEscFilterLayer(input: {
  readonly searchLoading: boolean;
  readonly narrowOpenOrFocused: boolean;
  readonly resultFilterNonEmpty: boolean;
  readonly structuredChipCount: number;
  readonly queryNonEmpty: boolean;
}): BrowseEscFilterLayer {
  // A request in flight is the freshest thing to undo — peeling filters or
  // text while it resolves would still land the escaped results on top.
  if (input.searchLoading) return "loading";
  if (input.narrowOpenOrFocused || input.resultFilterNonEmpty) return "narrow";
  if (input.structuredChipCount > 0) return "chips";
  if (input.queryNonEmpty) return "query";
  return "cancel";
}

export function removeFilterTokenFromQuery(query: string, key: FilterStateKey): string {
  const parsed = parseSearchIntentText(query);
  const next = clearFilterStateKey(parsed.filterState, key);
  return serializeFilterStateQuery(next);
}

export function stripStructuredFiltersFromQuery(query: string): string {
  return parseSearchIntentText(query).query.trim();
}

export function getStructuredFilterChips(query: string): readonly StructuredFilterChip[] {
  return filterWordsFor(parseSearchIntentText(query).filterState);
}

export function getLastFilterStateKey(state: FilterState): FilterStateKey | null {
  return filterWordsFor(state).at(-1)?.key ?? null;
}

export type SplitBrowseQueryResult = {
  readonly text: string;
  readonly filters: FilterState;
};

/** Split a full session query into the plain text for the box and the structured filters. */
export function splitBrowseQuery(fullQuery: string): SplitBrowseQueryResult {
  const parsed = parseSearchIntentText(fullQuery);
  return {
    text: parsed.filterState.query,
    filters: normalizeFilterState({ ...parsed.filterState, query: "" }),
  };
}

export type MergedBrowseQuery = {
  readonly state: FilterState;
  readonly fullQuery: string;
  readonly hasTypedTokens: boolean;
  readonly warnings: readonly string[];
};

/** Join the text box draft (which may itself contain typed tokens) with the active filters. */
export function mergeBrowseQuery(textDraft: string, activeFilters: FilterState): MergedBrowseQuery {
  const typed = parseSearchIntentText(textDraft);
  const typedFilters = typed.filterState;
  const typedExcluded = new Set((typedFilters.withoutGenres ?? []).map(canonicalGenre));
  const typedIncluded = new Set(typedFilters.genres.map(canonicalGenre));

  const genres = [
    ...new Set([
      ...activeFilters.genres.map(canonicalGenre).filter((id) => !typedExcluded.has(id)),
      ...typedFilters.genres.map(canonicalGenre),
    ]),
  ];
  const withoutGenres = [
    ...new Set([
      ...(activeFilters.withoutGenres ?? [])
        .map(canonicalGenre)
        .filter((id) => !typedIncluded.has(id)),
      ...(typedFilters.withoutGenres ?? []).map(canonicalGenre),
    ]),
  ];

  const state = normalizeFilterState({
    query: typedFilters.query,
    mode: typedFilters.mode ?? activeFilters.mode,
    type: typedFilters.type ?? activeFilters.type,
    genres,
    withoutGenres,
    origin: typedFilters.origin ?? activeFilters.origin,
    maxMinutes: typedFilters.maxMinutes ?? activeFilters.maxMinutes,
    status: typedFilters.status ?? activeFilters.status,
    year: typedFilters.year ?? activeFilters.year,
    minRating: typedFilters.minRating ?? activeFilters.minRating,
    watched: typedFilters.watched ?? activeFilters.watched,
    downloaded: typedFilters.downloaded ?? activeFilters.downloaded,
    release: typedFilters.release ?? activeFilters.release,
    audio: typedFilters.audio ?? activeFilters.audio,
    subtitles: typedFilters.subtitles ?? activeFilters.subtitles,
    provider: typedFilters.provider ?? activeFilters.provider,
    sort: typedFilters.sort ?? activeFilters.sort,
  });

  // Keep diagnostics separate from the canonical query. Replaying the raw
  // tokens can reverse an override or leave the submitted draft looking dirty.
  const link = parsePastedLink(textDraft);
  const fullQuery = link ? textDraft.trim() : serializeFilterStateQuery(state);
  const warnings = link ? [] : searchIntentWarnings(typed);
  const hasTypedTokens =
    !link && (filterStateToQueryTokens(typedFilters).length > 0 || warnings.length > 0);
  return { state, fullQuery, hasTypedTokens, warnings };
}

/** Remove one active filter word (a single genre when genres has several). */
export function removeFilterWordFromState(
  state: FilterState,
  word: StructuredFilterChip,
): FilterState {
  if (word.key === "genres") {
    const raw = word.label.startsWith("not ") ? word.label.slice(4) : word.label;
    return setFilterChoice(state, "genres", canonicalGenre(raw), "off");
  }
  return clearFilterStateKey(state, word.key);
}
