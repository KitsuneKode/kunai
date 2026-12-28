import { filterWordsFor } from "@/domain/search/filter-catalog";
import { normalizeFilterState, type FilterState } from "@/domain/search/SearchIntent";
import { useCallback, useMemo, useRef, useState } from "react";

import {
  mergeBrowseQuery,
  removeFilterWordFromState,
  serializeFilterStateQuery,
  shouldResearchAfterFilterChange,
  splitBrowseQuery,
  type StructuredFilterChip,
} from "../browse-filter-chips";
import { filterBrowseOptionsByResultFilter } from "../browse-preview-rail";
import type { BrowseNotice, BrowseQueryDraft } from "../browse-shell-props";
import type { FilterPanelOutcome } from "../filter-panel";
import type { BrowseShellOption, ShellAction } from "../types";

export function useBrowseFilterState<T>(input: {
  readonly initialQuery?: string;
  readonly queryDraft?: BrowseQueryDraft;
  readonly initialFiltersOpen?: boolean;
  readonly initialNotice?: BrowseNotice;
  readonly onFiltersEvent?: (event: { readonly applied: boolean; readonly query: string }) => void;
  readonly onResolve: (action: ShellAction) => void;
  readonly searchState: "idle" | "loading" | "ready" | "error";
  readonly lastSearchedQuery: string;
  readonly optionsCount: number;
  readonly openOptions: readonly BrowseShellOption<T>[];
  readonly runSearch: (query?: string, warnings?: readonly string[]) => Promise<void>;
  readonly clearResults: () => void;
  readonly onNarrowApplied: (text: string, focus: "list" | "query") => void;
}) {
  const {
    initialQuery,
    queryDraft,
    initialFiltersOpen,
    initialNotice,
    onFiltersEvent,
    onResolve,
    searchState,
    lastSearchedQuery,
    optionsCount,
    openOptions,
    runSearch,
    clearResults,
    onNarrowApplied,
  } = input;

  const [initialSplit] = useState(() => splitBrowseQuery(queryDraft?.value ?? initialQuery ?? ""));
  const [textDraft, setTextDraftState] = useState(initialSplit.text);
  const [activeFilters, setActiveFiltersState] = useState<FilterState>(initialSplit.filters);
  const [filterPanelOpen, setFilterPanelOpen] = useState(Boolean(initialFiltersOpen));
  const [browseNotice, setBrowseNotice] = useState<BrowseNotice | null>(initialNotice ?? null);

  // Enter and Backspace have to see keys that arrived before React painted them.
  const textDraftRef = useRef(textDraft);
  const activeFiltersRef = useRef(activeFilters);

  const syncQueryDraft = useCallback(
    (nextText: string, nextFilters: FilterState) => {
      if (queryDraft) {
        queryDraft.value = mergeBrowseQuery(nextText, nextFilters).fullQuery;
      }
    },
    [queryDraft],
  );

  const setTextDraft = useCallback(
    (nextText: string) => {
      textDraftRef.current = nextText;
      setTextDraftState(nextText);
      syncQueryDraft(nextText, activeFiltersRef.current);
    },
    [syncQueryDraft],
  );

  const commitSplitState = useCallback(
    (nextText: string, nextFilters: FilterState, nextFull: string) => {
      const normalized = normalizeFilterState({ ...nextFilters, query: "" });
      textDraftRef.current = nextText;
      activeFiltersRef.current = normalized;
      setTextDraftState(nextText);
      setActiveFiltersState(normalized);
      if (queryDraft) queryDraft.value = nextFull;
    },
    [queryDraft],
  );

  const setSplitQuery = useCallback(
    (nextFullQuery: string) => {
      const split = splitBrowseQuery(nextFullQuery);
      commitSplitState(split.text, split.filters, nextFullQuery);
    },
    [commitSplitState],
  );

  const mergedQuery = useMemo(
    () => mergeBrowseQuery(textDraft, activeFilters),
    [textDraft, activeFilters],
  );
  const fullQuery = mergedQuery.fullQuery;
  const effectiveFilterState = mergedQuery.state;
  const structuredFilterChips = useMemo(
    () => filterWordsFor(effectiveFilterState),
    [effectiveFilterState],
  );

  const removeFilterChip = useCallback(
    (chip: StructuredFilterChip) => {
      setBrowseNotice(null);
      const liveMerged = mergeBrowseQuery(textDraftRef.current, activeFiltersRef.current);
      const nextState = removeFilterWordFromState(liveMerged.state, chip);
      const nextFull = serializeFilterStateQuery(nextState);
      commitSplitState(nextState.query, nextState, nextFull);
      onFiltersEvent?.({ applied: true, query: nextFull });
      if (
        shouldResearchAfterFilterChange({ searchState, lastSearchedQuery, nextQuery: nextFull })
      ) {
        void runSearch(nextFull);
      } else if (nextFull.trim().length === 0 && (optionsCount > 0 || searchState !== "idle")) {
        clearResults();
      }
    },
    [
      clearResults,
      commitSplitState,
      lastSearchedQuery,
      onFiltersEvent,
      optionsCount,
      runSearch,
      searchState,
    ],
  );

  const clearAllActiveFilters = useCallback(() => {
    setBrowseNotice(null);
    const liveMerged = mergeBrowseQuery(textDraftRef.current, activeFiltersRef.current);
    const nextText = liveMerged.state.query;
    commitSplitState(nextText, normalizeFilterState({}), nextText);
    onFiltersEvent?.({ applied: true, query: nextText });
    if (shouldResearchAfterFilterChange({ searchState, lastSearchedQuery, nextQuery: nextText })) {
      void runSearch(nextText);
    } else if (nextText.trim().length === 0 && (optionsCount > 0 || searchState !== "idle")) {
      clearResults();
    }
  }, [
    clearResults,
    commitSplitState,
    lastSearchedQuery,
    onFiltersEvent,
    optionsCount,
    runSearch,
    searchState,
  ]);

  const handleQuerySubmit = useCallback(
    (submittedText: string) => {
      setBrowseNotice(null);
      const liveMerged = mergeBrowseQuery(submittedText, activeFiltersRef.current);
      if (!liveMerged.fullQuery && liveMerged.warnings.length > 0) {
        setBrowseNotice({ text: liveMerged.warnings.join(". "), tone: "warn" });
        return;
      }
      if (liveMerged.hasTypedTokens) {
        commitSplitState(liveMerged.state.query, liveMerged.state, liveMerged.fullQuery);
      }
      void runSearch(liveMerged.fullQuery, liveMerged.warnings);
    },
    [commitSplitState, runSearch],
  );

  const handleFilterPanelClose = useCallback(
    (outcome: FilterPanelOutcome) => {
      setFilterPanelOpen(false);
      if (outcome.kind === "cancel") {
        onFiltersEvent?.({
          applied: false,
          query: mergeBrowseQuery(textDraftRef.current, activeFiltersRef.current).fullQuery,
        });
        return;
      }
      setBrowseNotice(null);
      if (outcome.kind === "narrow") {
        const focus =
          filterBrowseOptionsByResultFilter(openOptions, outcome.text).length > 0
            ? "list"
            : "query";
        onNarrowApplied(outcome.text, focus);
        return;
      }
      const nextFull = serializeFilterStateQuery(outcome.filterState);
      commitSplitState(outcome.filterState.query, outcome.filterState, nextFull);
      onFiltersEvent?.({ applied: true, query: nextFull });
      if (outcome.kind === "save") {
        onResolve("save-filter");
        return;
      }
      if (nextFull.trim().length > 0) {
        void runSearch(nextFull);
      } else if (optionsCount > 0 || searchState !== "idle") {
        clearResults();
      }
    },
    [
      clearResults,
      commitSplitState,
      onFiltersEvent,
      onNarrowApplied,
      onResolve,
      openOptions,
      optionsCount,
      runSearch,
      searchState,
    ],
  );

  return {
    textDraft,
    textDraftRef,
    activeFiltersRef,
    fullQuery,
    effectiveFilterState,
    structuredFilterChips,
    filterPanelOpen,
    setFilterPanelOpen,
    browseNotice,
    setBrowseNotice,
    setTextDraft,
    setSplitQuery,
    removeFilterChip,
    clearAllActiveFilters,
    handleQuerySubmit,
    handleFilterPanelClose,
  };
}
