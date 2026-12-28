import { createLatestRequestGate, runBrowseMutation } from "@/app-shell/browse-async";
import { browseOptionFromMediaItem } from "@/app-shell/browse-option-from-media-item";
import { companionMode } from "@/app-shell/companion-policy";
import { recordKeystroke, recordRender } from "@/app-shell/diagnostics/render-trace";
import { useDwellPrefetch } from "@/app-shell/hooks/use-dwell-prefetch";
import { useSettledValue } from "@/app-shell/hooks/use-settled-value";
import { useLineEditor } from "@/app-shell/line-editor";
import { defaultPaletteSelectionIndex } from "@/app-shell/palette-ranking";
import { useRootContentSuspended } from "@/app-shell/RootContentSuspension";
import { requestAppShutdown } from "@/app/session/shutdown-request";
import { matchLocalTitles, type LocalTitleEntry } from "@/domain/palette/local-title-index";
import { filterWordsFor } from "@/domain/search/filter-catalog";
import { normalizeFilterState, type FilterState } from "@/domain/search/SearchIntent";
import type { ScoredSuggestion } from "@/domain/search/suggestion-engine";
import type { SearchResult } from "@/domain/types";
import { addSearchQuery } from "@/services/persistence/search-history";
import { Box, Text, useInput, type DOMElement } from "ink";
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { resolveBrowseDestinationLabel, setBrowseDestinationLabel } from "./browse-destination";
import {
  mergeBrowseQuery,
  nextBrowseEscFilterLayer,
  removeFilterWordFromState,
  serializeFilterStateQuery,
  shouldResearchAfterFilterChange,
  splitBrowseQuery,
  type StructuredFilterChip,
} from "./browse-filter-chips";
import {
  hasBrowseResultFilters,
  parseBrowseFilterQuery,
  filterWords,
  processBrowseSearchResults,
} from "./browse-filters";
import * as firstRun from "./browse-first-run-ui";
import {
  browseFocusZoneReducer,
  isBrowseFilterFocused,
  isBrowseListFocused,
  isTypedCharacter,
  isBrowseQueryFocused,
  type BrowseFocusZone,
  type BrowseFocusZoneContext,
  type BrowseFocusZoneEvent,
} from "./browse-focus-zone";
import { setBrowseIdleRefreshListener } from "./browse-idle-context";
import { browseFilterPlaceholder, browseIdleHint } from "./browse-placeholder-copy";
import { browseResultStatusLine, filterBrowseOptionsByResultFilter } from "./browse-preview-rail";
import { isQueryDirty, normalizeBrowseCommandInput } from "./browse-search-state";
import type { BrowseShellProps } from "./browse-shell-props";
import { formatBrowseShellError } from "./browse-shell-view";
import { momentForBrowseEmpty } from "./companion-moment";
import { CompanionHost } from "./CompanionHost";
import { FilterPanel, filterLaneForMode, type FilterPanelOutcome } from "./filter-panel";
import { useFlashMessage } from "./hooks/use-flash-message";
import { useHiddenTitles } from "./hooks/use-hidden-titles";
import { useHomeRequest } from "./hooks/use-home-request";
import { useResultPointer } from "./hooks/use-result-pointer";
import { resolveSuggestionDebounceMs } from "./hooks/use-search-suggestions";
import { useSuggestionBand } from "./hooks/use-suggestion-band";
import { MouseTarget, useMouseRegion } from "./mouse/MouseRegions";
import { useOfflineBrowseCommands } from "./offline-mode-context";
import { plainModeEnabled } from "./plain-mode";
import { plainPlaceholder, plainTimerAllowed } from "./plain-mode";
import { prefetchPosterSources } from "./poster-source-cache";
import {
  getNotificationDetailsPending,
  subscribeNotificationDetails,
  takeNotificationDetailsItem,
} from "./root-overlay-bridge";
import {
  getCommandAutocompleteTarget,
  getCommandMatches,
  movePaletteSelection,
  paletteSelectableCount,
  resolveHighlightedPaletteRow,
} from "./shell-command-model";
import { CommandPalette } from "./shell-command-ui";
import { InputField } from "./shell-frame";
import { ResizeBlocker } from "./shell-primitives";
import { getWindowStart, sanitizeTerminalText, truncateLine } from "./shell-text";
import { palette } from "./shell-theme";
import {
  failedSteps,
  filteredEmptySteps,
  noResultsSteps,
  type BrowseNextStep,
} from "./stage/browse-next-steps";
import {
  ACTION_COMMANDS,
  isRowCommand,
  rowCommandForChord,
  withRowCommands,
  type RowCommand,
} from "./stage/browse-row-command";
import {
  buildHomeShelves,
  clampHomePosition,
  type HomeCard,
  type HomePosition,
} from "./stage/home-shelves";
import { StageBackdrop, supportsStageBackdrop } from "./stage/stage-backdrop";
import { browseStageKeys, LANES, type BrowseStage } from "./stage/stage-browse-keys";
import type { DetailsActionId } from "./stage/stage-details";
import { StageEmpty } from "./stage/stage-empty";
import { homeCardOption, homeUsesPosters, StageHome } from "./stage/stage-home";
import { OPEN_EXAMPLES, StageOpen, useOpenArtwork } from "./stage/stage-open";
import { StageKeyRow, stageMargin, StageTabs } from "./stage/stage-parts";
import { resultRowHeight, StageResults } from "./stage/stage-results";
import { useStageMounted } from "./stage/stage-store";
import { useStageArtwork } from "./stage/use-stage-artwork";
import { useTitlePage, useTitlePageView, type TitlePageTarget } from "./stage/use-title-page";
import { getSuggestionBandRowCount, SearchSuggestionBand } from "./suggestion-band-ui";
import {
  toShellAction,
  type BrowseLaneCarry,
  type BrowseShellOption,
  type BrowseShellSearchResponse,
  type ShellAction,
} from "./types";
import { useDebouncedViewportPolicy } from "./use-viewport-policy";

export type { BrowseQueryDraft, DetailsSheetLocalContext } from "./browse-shell-props";

const NO_STEPS: readonly BrowseNextStep[] = [];
const EMPTY_TITLE_ENTRIES: readonly LocalTitleEntry[] = [];
const UNKNOWN_CAUSE = "Try fewer words.";
const OUTAGE = /not answer/u;

// SAFETY: a home card is a catalog title; Browse only ever holds SearchResult rows beside it.
const cardOption = <T,>(card: HomeCard) => homeCardOption(card) as BrowseShellOption<T> | undefined;

export function BrowseShell<T>({
  mode,
  provider,
  initialQuery,
  queryDraft,
  initialResults,
  initialSearchComplete,
  initialResultSubtitle,
  initialErrorMessage,
  initialEmptyMessage,
  initialWarnings,
  initialSelectedIndex,
  startupPicks,
  searchOnOpen,
  initialFiltersOpen,
  onFiltersEvent,
  placeholder,
  commands: baseCommands,
  onSearch,
  onLoadDiscovery,
  onLoadRecommendations,
  settings,
  onQueueSelected,
  isQueued,
  onWatchlistSelected,
  onFavoriteSelected,
  isFavorite,
  isSaved,
  onFollowSelected,
  hiddenTitles,
  onPlayTrailer,
  openInlineTrailer,
  onOpenLink,
  onResolve,
  onTitlePick,
  onQueuedPick,
  onSubmit,
  onCancel,
  onPrefetchOption,
  onUndo,
  onPaletteCommand,
  onTipMoment,
  idleContext,
  loadIdleContext,
  onSuggest,
  loadLocalSuggestions,
  detailsContextFor,
  suggestionDebounceMs,
  localTitles,
}: BrowseShellProps<T>) {
  recordRender("browse");
  const {
    commands: offlineCommands,
    catalogSearchOptions,
    offlineMode,
  } = useOfflineBrowseCommands(baseCommands);
  const viewport = useDebouncedViewportPolicy("browse", {
    zen: settings?.zenMode,
  });
  const [initialSplit] = useState(() => splitBrowseQuery(queryDraft?.value ?? initialQuery ?? ""));
  const [textDraft, setTextDraftState] = useState(initialSplit.text);
  const [activeFilters, setActiveFiltersState] = useState<FilterState>(initialSplit.filters);
  const [filterPanelOpen, setFilterPanelOpen] = useState(Boolean(initialFiltersOpen));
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
  const setSplitQuery = useCallback(
    (nextFullQuery: string) => {
      const split = splitBrowseQuery(nextFullQuery);
      textDraftRef.current = split.text;
      activeFiltersRef.current = split.filters;
      setTextDraftState(split.text);
      setActiveFiltersState(split.filters);
      if (queryDraft) queryDraft.value = nextFullQuery;
    },
    [queryDraft],
  );
  // A favourite toggle changes a row Browse only reads through `isFavorite`, so
  // it has to ask for the frame itself.
  const [, setFavoriteTick] = useState(0);
  const [commandMode, setCommandModeState] = useState(false);
  const commandModeRef = useRef(false);
  const setCommandMode = useCallback((next: boolean) => {
    commandModeRef.current = next;
    setCommandModeState(next);
  }, []);
  const [commandInput, setCommandInput] = useState("");
  const [highlightedCommandIndex, setHighlightedCommandIndex] = useState(0);
  const [titleEntries, setTitleEntries] = useState<readonly LocalTitleEntry[]>([]);
  const titleMatches = useMemo(
    () => matchLocalTitles(titleEntries, commandInput),
    [titleEntries, commandInput],
  );
  const [actionFeedback, flashActionFeedback] = useFlashMessage();
  const commandEditor = useLineEditor({
    value: commandInput,
    onChange: (nextValue) => {
      setCommandInput(nextValue);
      setHighlightedCommandIndex(
        defaultPaletteSelectionIndex(
          nextValue,
          commands,
          matchLocalTitles(titleEntries, nextValue),
          catalogSearchOptions,
        ),
      );
    },
  });
  const [options, setOptions] = useState<readonly BrowseShellOption<T>[]>(initialResults ?? []);
  const [selectedIndex, setSelectedIndex] = useState(initialSelectedIndex ?? 0);
  const [resultSubtitle, setResultSubtitle] = useState(initialResultSubtitle ?? "");
  const [searchState, setSearchState] = useState<"idle" | "loading" | "ready" | "error">(
    searchOnOpen
      ? "loading"
      : initialErrorMessage
        ? "error"
        : initialSearchComplete || initialResults?.length
          ? "ready"
          : "idle",
  );
  const [lastSearchedQuery, setLastSearchedQuery] = useState(
    initialSearchComplete || initialResults?.length ? (initialQuery ?? "") : "",
  );
  /** Which button is selected when a list came back empty. */
  const [nextStep, setNextStep] = useState(0);
  /** The list asked for last, so a failed one can be asked for again. */
  const lastListRef = useRef<"trending" | "picks" | "startup-picks" | { readonly query: string }>(
    initialQuery ? { query: initialQuery } : "trending",
  );
  const queryCursorRef = useRef(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(initialErrorMessage ?? null);
  const [emptyMessage, setEmptyMessage] = useState(
    () =>
      initialEmptyMessage ??
      (initialSearchComplete &&
      hasBrowseResultFilters(parseBrowseFilterQuery(initialQuery ?? "").filters)
        ? "No results matched those filters."
        : browseIdleHint(mode)),
  );
  const [activeIdleContext, setActiveIdleContext] = useState(idleContext);
  const [idleContextStatus, setIdleContextStatus] = useState<"loading" | "ready" | "error">(
    loadIdleContext ? "loading" : "ready",
  );
  const [showIdleLoadingHint, setShowIdleLoadingHint] = useState(false);
  const [searchWarnings, setSearchWarnings] = useState<readonly string[]>(initialWarnings ?? []);
  const [resultFilter, setResultFilter] = useState("");
  const [filterModeOpen, setFilterModeOpen] = useState(false);
  // Focus zones: query (text) → list (arrows) → filter (local narrow).
  // See browse-focus-zone.ts and .docs/ux-architecture.md.
  const [focusZone, setFocusZone] = useState<BrowseFocusZone>(() => {
    // Remount after playback / Esc-cancel-resolve preserves results — own the list
    // so selection highlight and Enter/m match what the user left on.
    if ((initialResults?.length ?? 0) > 0) return "list";
    return "query";
  });
  /** Zone to restore when closing browse-local overlays (details). */
  const focusZoneBeforeOverlayRef = useRef<BrowseFocusZone | null>(null);
  const [homePosition, setHomePosition] = useState<HomePosition>({ shelf: 0, card: 0 });
  const focusZoneContextRef = useRef<BrowseFocusZoneContext>({
    hasResults: false,
    hasFilterBar: false,
  });
  const [searchRequests] = useState(createLatestRequestGate);
  const [idleContextRequestGate] = useState(() => createLatestRequestGate());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      searchRequests.invalidate();
    };
  }, [searchRequests]);

  useEffect(() => {
    if (!loadIdleContext) return;
    const requestGate = idleContextRequestGate;
    const request = requestGate.begin();
    let active = true;
    setIdleContextStatus("loading");
    const timer = setTimeout(() => {
      if (active && plainTimerAllowed("functional")) setShowIdleLoadingHint(true);
    }, 150);

    void (async () => {
      try {
        const next = await loadIdleContext();
        if (!active || !requestGate.isCurrent(request)) return;
        setHomePosition({ shelf: 0, card: 0 });
        setActiveIdleContext(next);
        setIdleContextStatus("ready");
      } catch {
        if (!active || !requestGate.isCurrent(request)) return;
        setIdleContextStatus("error");
      } finally {
        clearTimeout(timer);
        if (active) setShowIdleLoadingHint(false);
      }
    })();

    return () => {
      active = false;
      clearTimeout(timer);
      requestGate.invalidate();
    };
  }, [idleContextRequestGate, loadIdleContext]);

  useEffect(() => {
    if (!loadIdleContext) return undefined;
    setBrowseIdleRefreshListener(() => {
      void (async () => {
        try {
          const next = await loadIdleContext();
          if (mountedRef.current) setActiveIdleContext(next);
        } catch {
          // best-effort refresh after history mutations
        }
      })();
    });
    return () => setBrowseIdleRefreshListener(null);
  }, [loadIdleContext]);

  const rootContentSuspended = useRootContentSuspended();
  const openOptions = useHiddenTitles(options, hiddenTitles, lastSearchedQuery === "");
  const displayOptions = useMemo(
    () => filterBrowseOptionsByResultFilter(openOptions, resultFilter),
    [openOptions, resultFilter],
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
  const clearResults = useCallback(() => {
    setOptions([]);
    setSelectedIndex(0);
    setSearchState("idle");
    setLastSearchedQuery("");
    setErrorMessage(null);
    setEmptyMessage("Search for a title, or type /trending to see what's popular");
    setResultSubtitle("");
    setSearchWarnings([]);
    setResultFilter("");
    setFilterModeOpen(false);
    setFocusZone("query");
  }, []);

  const closePalette = () => {
    setCommandMode(false);
    setCommandInput("");
    setHighlightedCommandIndex(0);
  };
  const commandsRef = useRef(offlineCommands);
  // Snapshot title entries once per open — the matcher stays a pure in-memory
  // index against this list, so a keystroke never hits storage.
  const openPalette = useCallback(
    (initialCommandInput?: string) => {
      const entries = localTitles?.() ?? EMPTY_TITLE_ENTRIES;
      const nextCommandInput = initialCommandInput ?? commandEditor.getValue();
      setTitleEntries(entries);
      // Flip synchronously before React commits `commandMode`: Ink delivers
      // every useInput handler on the same tick, so rapid keystrokes after `/`
      // would otherwise leak into the still-focused search InputField.
      setCommandMode(true);
      if (initialCommandInput !== undefined) {
        commandEditor.setValue(initialCommandInput);
      }
      setHighlightedCommandIndex(
        defaultPaletteSelectionIndex(
          nextCommandInput,
          commandsRef.current,
          matchLocalTitles(entries, nextCommandInput),
          catalogSearchOptions,
        ),
      );
    },
    [catalogSearchOptions, commandEditor, localTitles, setCommandMode],
  );

  const page = useTitlePage<T>({
    mode,
    shell: { detailsContextFor, openInlineTrailer, onPlayTrailer, idleContext: activeIdleContext },
    // A page or the command list on top takes the place it plays in.
    covered: rootContentSuspended || commandMode || filterPanelOpen,
    onOpen: useCallback(() => {
      setCommandMode(false);
      focusZoneBeforeOverlayRef.current = focusZone;
    }, [focusZone, setCommandMode]),
    onClose: useCallback(() => {
      const restore = focusZoneBeforeOverlayRef.current;
      focusZoneBeforeOverlayRef.current = null;
      if (restore) setFocusZone(restore);
    }, []),
  });
  const { target: details, open: openDetails, close: closeDetails } = page;

  const band = useSuggestionBand<T>({
    query: textDraft,
    submittedQuery: splitBrowseQuery(lastSearchedQuery).text,
    mode,
    provider,
    blocked: commandMode || viewport.ultraCompact || details !== null || filterPanelOpen,
    searching: searchState === "loading",
    onSuggest,
    loadLocalSuggestions,
    debounceMs: resolveSuggestionDebounceMs(suggestionDebounceMs),
  });
  const { reset: resetBand } = band;

  const updateQuery = useCallback(
    (nextValue: string) => {
      const normalized = normalizeBrowseCommandInput(nextValue);
      setTextDraft(normalized.value);
      // A new draft invalidates the band highlight — never the dismissal.
      resetBand();
      if (normalized.openCommandPalette) {
        openPalette(normalized.commandInput);
      }
      // Emptying the draft is not a gesture — backspacing to retype must not
      // fire a discovery reload or move focus. Restoring trending is deliberate
      // and lives on the Esc ladder (query → clear text, results → clearResults).
    },
    [openPalette, setTextDraft, resetBand],
  );

  /** Clears the list and says what is coming. Late answers fail `isCurrent`. */
  const beginList = useCallback(
    (message: string) => {
      const signal = searchRequests.begin();
      setSearchState("loading");
      setFocusZone("query");
      setErrorMessage(null);
      setEmptyMessage(message);
      // Drop prior rows so the loading surface wins over a stale list.
      setOptions([]);
      setSelectedIndex(0);
      setNextStep(0);
      resetBand();
      setResultSubtitle("");
      setSearchWarnings([]);
      return { signal, isCurrent: () => mountedRef.current && searchRequests.isCurrent(signal) };
    },
    [searchRequests, resetBand],
  );
  const failList = useCallback((error: Error) => {
    if (error.name === "AbortError") return;
    setSearchState("error");
    setErrorMessage(formatBrowseShellError(error));
  }, []);
  const showList = useCallback(
    (response: BrowseShellSearchResponse<T>, whenEmpty: string, focus?: BrowseFocusZone) => {
      setOptions(response.options);
      setSelectedIndex(0);
      setResultSubtitle(response.subtitle);
      setEmptyMessage(whenEmpty);
      setSearchState("ready");
      setFocusZone(focus ?? (response.options.length > 0 ? "list" : "query"));
    },
    [],
  );

  const runSearch = useCallback(
    async (queryOverride?: string, warnings: readonly string[] = []) => {
      const activeQuery = queryOverride ?? fullQuery;
      const parsedQuery = parseBrowseFilterQuery(activeQuery);
      const trimmed = parsedQuery.searchQuery.trim();
      const rawQuery = activeQuery.trim();
      const hasFilters = hasBrowseResultFilters(parsedQuery.filters);
      if (rawQuery.length === 0 || (trimmed.length === 0 && !hasFilters)) return;

      const { isCurrent, signal } = beginList(
        trimmed ? `Searching for “${trimmed}”…` : "Finding matching titles…",
      );
      lastListRef.current = { query: rawQuery };
      setLastSearchedQuery(rawQuery);
      try {
        const response = await onSearch(rawQuery, signal);
        if (!isCurrent()) return;
        const processed = processBrowseSearchResults(response, parsedQuery);
        const activeBadges = filterWords(processed);
        // The filter line below the search box names applied filters; the right side keeps
        // only the result count plus anything that could not be applied.
        const ignoredBadges = activeBadges.filter((badge) => badge.endsWith(" ignored"));
        const combinedSubtitle = [response.subtitle, ...ignoredBadges].filter(Boolean).join(", ");

        // The box shows what was searched; the line beside it says why it changed.
        const corrected = processed.options.length > 0 ? response.correctedTo : undefined;
        let finalQuery = rawQuery;
        if (corrected) {
          setTextDraft(corrected);
          finalQuery = mergeBrowseQuery(corrected, activeFiltersRef.current).fullQuery;
        }
        setLastSearchedQuery(finalQuery);
        setResultFilter("");
        setFilterModeOpen(false);
        addSearchQuery(finalQuery, mode);
        showList(
          {
            ...response,
            options: processed.options,
            subtitle: corrected ? `Nothing for “${trimmed || rawQuery}”` : combinedSubtitle,
          },
          activeBadges.length > 0
            ? "No results matched those filters."
            : (response.emptyMessage ?? UNKNOWN_CAUSE),
        );
        setSearchWarnings([...warnings, ...(response.warnings ?? [])]);
      } catch (error) {
        if (isCurrent()) failList(error instanceof Error ? error : new Error(String(error)));
      }
    },
    [mode, fullQuery, onSearch, beginList, showList, failList, setTextDraft],
  );

  const removeFilterChip = useCallback(
    (chip: StructuredFilterChip) => {
      const liveMerged = mergeBrowseQuery(textDraftRef.current, activeFiltersRef.current);
      const nextState = removeFilterWordFromState(liveMerged.state, chip);
      const nextText = nextState.query;
      const nextFilters = normalizeFilterState({ ...nextState, query: "" });
      const nextFull = serializeFilterStateQuery(nextState);
      textDraftRef.current = nextText;
      activeFiltersRef.current = nextFilters;
      setTextDraftState(nextText);
      setActiveFiltersState(nextFilters);
      if (queryDraft) queryDraft.value = nextFull;
      onFiltersEvent?.({ applied: true, query: nextFull });
      if (
        shouldResearchAfterFilterChange({ searchState, lastSearchedQuery, nextQuery: nextFull })
      ) {
        void runSearch(nextFull);
      } else if (nextFull.trim().length === 0 && (options.length > 0 || searchState !== "idle")) {
        clearResults();
      }
    },
    [
      clearResults,
      lastSearchedQuery,
      onFiltersEvent,
      options.length,
      queryDraft,
      runSearch,
      searchState,
    ],
  );

  const clearAllActiveFilters = useCallback(() => {
    const liveMerged = mergeBrowseQuery(textDraftRef.current, activeFiltersRef.current);
    const nextText = liveMerged.state.query;
    const emptyFilters = normalizeFilterState({});
    textDraftRef.current = nextText;
    activeFiltersRef.current = emptyFilters;
    setTextDraftState(nextText);
    setActiveFiltersState(emptyFilters);
    if (queryDraft) queryDraft.value = nextText;
    onFiltersEvent?.({ applied: true, query: nextText });
    if (shouldResearchAfterFilterChange({ searchState, lastSearchedQuery, nextQuery: nextText })) {
      void runSearch(nextText);
    } else if (nextText.trim().length === 0 && (options.length > 0 || searchState !== "idle")) {
      clearResults();
    }
  }, [
    clearResults,
    lastSearchedQuery,
    onFiltersEvent,
    options.length,
    queryDraft,
    runSearch,
    searchState,
  ]);

  const handleQuerySubmit = useCallback(
    (submittedText: string) => {
      // Query zone Enter always searches — never plays the highlighted companion
      // row. List/idle own play/act via their own Enter handlers.
      const liveMerged = mergeBrowseQuery(submittedText, activeFiltersRef.current);
      if (!liveMerged.fullQuery && liveMerged.warnings.length) {
        setSearchWarnings(liveMerged.warnings);
        return;
      }
      if (liveMerged.hasTypedTokens) {
        const nextText = liveMerged.state.query;
        const nextFilters = normalizeFilterState({ ...liveMerged.state, query: "" });
        textDraftRef.current = nextText;
        activeFiltersRef.current = nextFilters;
        setTextDraftState(nextText);
        setActiveFiltersState(nextFilters);
        if (queryDraft) queryDraft.value = liveMerged.fullQuery;
      }
      void runSearch(liveMerged.fullQuery, liveMerged.warnings);
    },
    [queryDraft, runSearch],
  );

  const loadDiscovery = async () => {
    if (!onLoadDiscovery) return;
    const { isCurrent } = beginList("Finding what is popular…");
    lastListRef.current = "trending";
    setSplitQuery("");
    setLastSearchedQuery("");
    try {
      const response = await onLoadDiscovery();
      if (isCurrent())
        showList(response, response.emptyMessage ?? "Could not load what is popular.");
    } catch (error) {
      if (isCurrent()) failList(error instanceof Error ? error : new Error(String(error)));
    }
  };
  const loadRecommendations = async (startup = false) => {
    if (!onLoadRecommendations) return;
    const loadingLabel = startup ? firstRun.COLD_START_LABEL : "Finding picks for you…";
    const emptyLabel = startup ? firstRun.STARTUP_EMPTY_TITLE : "Could not load your picks.";
    const { isCurrent } = beginList(loadingLabel);
    lastListRef.current = startup ? "startup-picks" : "picks";
    setSplitQuery("");
    setLastSearchedQuery("");
    try {
      const response = await onLoadRecommendations(isCurrent);
      if (!isCurrent()) return;
      showList(
        response,
        startup ? emptyLabel : (response.emptyMessage ?? emptyLabel),
        firstRun.picksFocusZone(response.options.length, startup),
      );
    } catch (error) {
      if (isCurrent()) failList(error instanceof Error ? error : new Error(String(error)));
    }
  };
  // Startup picks are mounted, not awaited: the field is live while they load.
  // The ref holds the first render's loader, so the effect runs once, at mount.
  const onOpenRef = useRef(
    startupPicks ? () => loadRecommendations(true) : searchOnOpen ? () => runSearch() : null,
  );
  useEffect(() => {
    void onOpenRef.current?.();
    onOpenRef.current = null;
  }, []);

  useEffect(() => {
    if (displayOptions.length === 0) {
      setSelectedIndex(0);
      return;
    }
    setSelectedIndex((current) => Math.min(current, displayOptions.length - 1));
  }, [displayOptions.length]);

  const boundedSelectedIndex =
    displayOptions.length === 0 ? 0 : Math.min(selectedIndex, displayOptions.length - 1);
  const selectedOption = displayOptions[boundedSelectedIndex];
  // Preview-side work — network poster fetch + chafa/kitty render and secondary
  // detail resolution — is deferred until the selection settles. During rapid
  // ↑/↓ only the highlight (boundedSelectedIndex) moves, which is cheap; the heavy
  // per-row work must NOT fire on every intermediate row or it floods the main
  // thread and Ink's frame writes, making navigation feel blocked and dropping
  // keypresses.
  // `selectedOption` stays live for input handlers (Enter/details/follow/queue);
  // only the preview surface reads `settledOption`. The settle window (see
  // PREVIEW_SETTLE_MS) means a run of ↑/↓ presses spawns no poster subprocess
  // until navigation rests, keeping the event loop free to service keypresses.
  const settledOption = useSettledValue(selectedOption);

  // Dwell prefetch: a row rested on ~500ms warms the catalog/provider work
  // Enter would pay, so a rested Enter resolves from warm caches. The hook is
  // timer-only — no state, no render — and aborts the in-flight warm the moment
  // the highlight moves (latest-wins). Ready-state only: idle/loading/error
  // surfaces have no launchable selection.
  useDwellPrefetch(searchState === "ready" ? selectedOption?.value : undefined, onPrefetchOption);

  const runMutationWithFeedback = useCallback(
    (
      operation: () => Promise<string | void> | string | void,
      successMessage: string,
      failurePrefix: string,
    ) => {
      void runBrowseMutation(operation).then((result) => {
        flashActionFeedback(
          result.ok ? (result.note ?? successMessage) : `${failurePrefix}: ${result.message}`,
        );
        return undefined;
      });
    },
    [flashActionFeedback],
  );

  const notificationDetailsPending = useSyncExternalStore(
    subscribeNotificationDetails,
    getNotificationDetailsPending,
    () => false,
  );
  useEffect(() => {
    if (!notificationDetailsPending) return;
    const item = takeNotificationDetailsItem();
    if (!item) return;
    // SAFETY: Browse only ever mounts with search results as its value type.
    openDetails(browseOptionFromMediaItem(item) as BrowseShellOption<T>);
  }, [notificationDetailsPending, openDetails]);

  const openFilterPanel = useCallback(() => {
    setCommandMode(false);
    setCommandInput("");
    setHighlightedCommandIndex(0);
    if (details) closeDetails();
    setFilterPanelOpen(true);
  }, [closeDetails, details, setCommandMode]);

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
      if (outcome.kind === "narrow") {
        setResultFilter(outcome.text);
        setFilterModeOpen(true);
        setSelectedIndex(0);
        setFocusZone(
          filterBrowseOptionsByResultFilter(openOptions, outcome.text).length > 0
            ? "list"
            : "query",
        );
        return;
      }
      const nextText = outcome.filterState.query;
      const nextFilters = normalizeFilterState({ ...outcome.filterState, query: "" });
      const nextFull = serializeFilterStateQuery(outcome.filterState);
      textDraftRef.current = nextText;
      activeFiltersRef.current = nextFilters;
      setTextDraftState(nextText);
      setActiveFiltersState(nextFilters);
      if (queryDraft) queryDraft.value = nextFull;
      onFiltersEvent?.({ applied: true, query: nextFull });
      if (outcome.kind === "save") {
        onResolve("save-filter");
        return;
      }
      if (nextFull.trim().length > 0) {
        void runSearch(nextFull);
      } else if (options.length > 0 || searchState !== "idle") {
        clearResults();
      }
    },
    [
      clearResults,
      onFiltersEvent,
      onResolve,
      openOptions,
      options.length,
      queryDraft,
      runSearch,
      searchState,
    ],
  );

  const handleLocalAction = (action: ShellAction): boolean => {
    if (action === "filters" || action === "narrow-results") {
      openFilterPanel();
      return true;
    }
    if (action === "trending") {
      closePalette();
      void loadDiscovery();
      return true;
    }
    if (action === "recommendation") {
      closePalette();
      void loadRecommendations();
      return true;
    }
    return false;
  };

  const listFocused = isBrowseListFocused(focusZone);
  const resultFilterFocused = isBrowseFilterFocused(focusZone);

  const queryDirty = isQueryDirty({
    queryDraft: fullQuery,
    submittedQuery: lastSearchedQuery,
    resultFilter,
    focusedRegion: resultFilterFocused ? "result-filter" : "query",
    selectedIndex: boundedSelectedIndex,
    detailsOpen: details !== null,
    detailsScroll: 0,
  });

  const dispatchFocusZone = useCallback((event: BrowseFocusZoneEvent) => {
    setFocusZone((current) => browseFocusZoneReducer(current, event, focusZoneContextRef.current));
  }, []);

  const resultsMouseRef = useRef<DOMElement | null>(null);
  const pointerActive =
    !rootContentSuspended && !details && !commandMode && !filterPanelOpen && !viewport.tooSmall;
  const pointer = useResultPointer<T>({
    active: pointerActive,
    listFocused,
    selectedIndex: boundedSelectedIndex,
    valueAt: (index) => displayOptions[index]?.value,
    onPoint: (index) => {
      dispatchFocusZone({ type: "focus-list" });
      setSelectedIndex(index);
    },
    onPlay: (value) => {
      if (searchState === "ready") onSubmit(value);
    },
    onPointedByClick: () => onTipMoment?.("row-clicked"),
  });
  const scrollResults = (direction: "up" | "down") => {
    pointer.forget();
    dispatchFocusZone({ type: "focus-list" });
    setSelectedIndex((current) =>
      Math.max(0, Math.min(displayOptions.length - 1, current + (direction === "up" ? -1 : 1))),
    );
  };
  useMouseRegion(
    resultsMouseRef,
    "browse:results",
    {
      onWheel: scrollResults,
    },
    { active: pointerActive && displayOptions.length > 0 },
  );

  // ── Home ─────────────────────────────────────────────────────────────────
  // An empty search box with nothing loaded. Its cards come from local reads,
  // so it is complete before the network has been asked for anything.
  const [openedAt] = useState(() => Date.now());
  const shelves = useMemo(
    () =>
      buildHomeShelves(activeIdleContext, { offline: offlineMode.active, nowMs: openedAt, mode }),
    [activeIdleContext, offlineMode.active, openedAt, mode],
  );
  const homeAt = clampHomePosition(shelves, homePosition);
  const onHome = options.length === 0 && searchState === "idle" && fullQuery.length === 0;
  /** Nothing watched, saved or queued yet: Home is a place to type. */
  const opening = onHome && shelves.length === 0 && idleContextStatus !== "loading";
  const openArtwork = useOpenArtwork(mode, { wanted: opening && !offlineMode.active });
  const homeCard = onHome ? shelves[homeAt.shelf]?.cards[homeAt.card] : undefined;
  const focusCard = details ? details.card : homeCard;
  const homeOption = useMemo(() => homeCard && cardOption<T>(homeCard), [homeCard]);

  /** The title a command or a chord acts on right now. */
  const focusOption = details
    ? details.option
    : onHome
      ? homeOption
      : searchState === "ready"
        ? selectedOption
        : undefined;
  const commands = useMemo(
    () =>
      withRowCommands(offlineCommands, (command) => {
        if (!focusOption) return false;
        if (command === "bookmark") return Boolean(onWatchlistSelected);
        if (command === "favorite") return Boolean(onFavoriteSelected);
        if (command === "follow") return Boolean(onFollowSelected);
        if (command === "not-interested") return Boolean(hiddenTitles);
        if (command === "playlist-add") return Boolean(onQueueSelected);
        return true;
      }),
    [
      offlineCommands,
      focusOption,
      onWatchlistSelected,
      onFavoriteSelected,
      onFollowSelected,
      hiddenTitles,
      onQueueSelected,
    ],
  );

  useLayoutEffect(() => {
    commandsRef.current = commands;
  });

  const runHomeCard = (card: HomeCard) => {
    if (card.run.kind === "title") return onTitlePick?.(card.run.entry);
    if (card.run.kind === "queued") return onQueuedPick?.(card.run.entryId);
    const { action } = card.run;
    if (!handleLocalAction(action)) onResolve(action);
  };

  const runRowCommand = (command: RowCommand, target: BrowseShellOption<T>): boolean => {
    const { value } = target;
    const name = target.previewTitle ?? target.label;
    switch (command) {
      case "details":
        openDetails(target, onHome ? homeCard : undefined);
        return true;
      case "menu": {
        // The lead card is the session's own resume target, which the search
        // phase already holds with its position and provider.
        onResolve("menu", focusCard?.id === "continue" ? undefined : value);
        return true;
      }
      case "download":
        onResolve("download", value);
        return true;
      case "playlist-add":
        if (!onQueueSelected) return false;
        if (onHome) setHomePosition(homeAt);
        const queued = focusCard?.run;
        runMutationWithFeedback(
          () => onQueueSelected(value, queued?.kind === "queued" ? queued.entryId : undefined),
          queuedHere ? `Removed ${name} from Queue` : `Queued ${name}`,
          "Could not update Queue",
        );
        return true;
      case "bookmark":
        if (!onWatchlistSelected) return false;
        runMutationWithFeedback(
          () => onWatchlistSelected(value),
          `Saved ${name}`,
          "Could not save",
        );
        onTipMoment?.("title-saved");
        return true;
      case "favorite":
        if (!onFavoriteSelected) return false;
        runMutationWithFeedback(
          async () => {
            // The handler reports which way the toggle went and whether a
            // tracker can carry it; a fixed string here could only guess.
            const note = await onFavoriteSelected(value);
            setFavoriteTick((tick) => tick + 1);
            return note;
          },
          `Updated favorites for ${name}`,
          "Could not update favorites",
        );
        return true;
      case "not-interested":
        if (!hiddenTitles) return false;
        if (details) closeDetails();
        flashActionFeedback(hiddenTitles.toggle(value));
        return true;
      case "follow":
        if (!onFollowSelected) return false;
        runMutationWithFeedback(
          () => onFollowSelected(value),
          `Following ${name}`,
          "Could not follow",
        );
        return true;
    }
  };

  const runDetailsAction = (id: DetailsActionId, { option, card, sheet }: TitlePageTarget<T>) => {
    if (id === "play") {
      if (card) runHomeCard(card);
      else onSubmit(option.value);
    } else if (id === "page") {
      sheet.links.items.slice(0, 1).forEach((link) => onOpenLink?.(link.url));
    } else if (id !== "trailer") {
      runRowCommand(ACTION_COMMANDS[id], option);
    }
  };

  // Shown when narrowed from the filter panel's "Only titles with …" row.
  const showResultFilterBar =
    searchState === "ready" &&
    options.length > 0 &&
    !viewport.ultraCompact &&
    (filterModeOpen || resultFilter.length > 0);

  const commitSuggestion = useCallback(
    (entry: ScoredSuggestion<T>) => {
      const suggestion = entry.suggestion;
      resetBand();
      if (suggestion.value !== undefined) {
        // Title row — identical to Enter on the matching results-list row.
        onSubmit(suggestion.value);
        return;
      }
      const nextQuery = suggestion.commitQuery ?? suggestion.title;
      setSplitQuery(nextQuery);
      void runSearch(nextQuery);
    },
    [onSubmit, runSearch, setSplitQuery, resetBand],
  );

  // Never strand focus on a list that has emptied — hand focus back to query.
  useEffect(() => {
    if (displayOptions.length === 0 && isBrowseListFocused(focusZone)) {
      setFocusZone((current) =>
        browseFocusZoneReducer(
          current,
          { type: "results-became-empty" },
          focusZoneContextRef.current,
        ),
      );
    }
  }, [displayOptions.length, focusZone]);

  // ink-shell names this page in its header from what is on screen here.
  useEffect(() => {
    setBrowseDestinationLabel(
      resolveBrowseDestinationLabel({
        query: fullQuery,
        resultSubtitle,
        emptyMessage,
        hasResults: options.length > 0,
        searchState,
      }),
    );
  }, [emptyMessage, fullQuery, options.length, resultSubtitle, searchState]);

  const { minColumns, minRows } = viewport;
  const plain = plainModeEnabled();
  useStageMounted(!rootContentSuspended && viewport.breakpoint !== "blocked");
  const denseChrome = viewport.rows < 28;
  const emptyMoment = (kind: "empty" | "error" | "no-results") =>
    momentForBrowseEmpty({
      kind,
      hasArtwork: kind === "empty" && backdrop,
      cramped: denseChrome,
      mode: companionMode(),
    });
  const margin = plain ? 0 : stageMargin(viewport.columns);
  const stageWidth = Math.max(24, viewport.columns - 2 - margin * 2);
  // The root keeps one notice row and one blank row above the surface.
  const stageRows = viewport.rows - 2;
  const backdrop = !viewport.zen && supportsStageBackdrop();
  const splitResults = !viewport.zen && stageWidth >= 72;
  const shownOption = details?.option ?? (onHome ? homeOption : settledOption);
  // SAFETY: options carry a SearchResult or a test double of one; every field is optional.
  const shownValue = shownOption?.value as Partial<SearchResult> | undefined;
  const stageArtwork = useStageArtwork(
    !viewport.zen && shownOption
      ? {
          titleId: shownValue?.id,
          titleType:
            mode === "youtube" || shownValue?.type === undefined ? undefined : shownValue.type,
          backdropUrl: shownValue?.artwork?.backdropUrl,
          posterUrl: shownOption.previewImageUrl,
          externalIds: shownValue?.externalIds,
          isAnime: shownValue?.isAnime ?? mode === "anime",
        }
      : openArtwork,
    { online: !offlineMode.active },
  );
  // Beside the words only where it cannot go behind them.
  const art = backdrop ? undefined : stageArtwork;
  const queuedHere =
    focusCard?.run.kind === "queued" || Boolean(focusOption && isQueued?.(focusOption.value));
  const titlePage = useTitlePageView<T>(page, {
    can: {
      play: true,
      watchlist: Boolean(onWatchlistSelected),
      queue: Boolean(onQueueSelected),
      queued: queuedHere,
      download: true,
      trailer: Boolean(onPlayTrailer),
      page: Boolean(onOpenLink),
    },
    onAction: runDetailsAction,
    onEpisode: (at, { option }) => onSubmit(option.value, at),
    onType: (letter) => startTyping(letter),
    active: !rootContentSuspended && !filterPanelOpen,
    width: stageWidth,
    rows: stageRows - 3,
    art,
  });
  // Neighbor prefetch: warm the rows around the live highlight so settling on
  // an adjacent row lands on cached source bytes (memory or disk lane) instead
  // of paying fetch + re-encode per scroll step. Keyed on the live highlight,
  // not the settled one, so the cache is warm *before* the settle window ends.
  useEffect(() => {
    if (displayOptions.length === 0) return;
    prefetchPosterSources(
      // The picture the surface will ask for: the wide one, or the poster without one.
      displayOptions.map(
        ({ value, previewImageUrl }) =>
          // SAFETY: options carry a SearchResult or a test double of one; every field is optional.
          (value as Partial<SearchResult>).artwork?.backdropUrl ?? previewImageUrl,
      ),
      boundedSelectedIndex,
      { cols: viewport.columns, variant: "detail" },
    );
  }, [displayOptions, boundedSelectedIndex, viewport.columns]);
  const resultStatus = browseResultStatusLine({
    resultSubtitle,
    resultFilter,
    displayCount: displayOptions.length,
    totalCount: options.length,
  });
  const suggestionMaxRows = Math.max(5, Math.min(10, viewport.rows - 14));
  const suggestionRows = band.visible
    ? getSuggestionBandRowCount(band.model, suggestionMaxRows) + 1
    : 0;
  const chipsShown = structuredFilterChips.length > 0;
  // Search line, lanes, the gaps around the body, and the key row.
  const stageBodyRows =
    stageRows -
    5 -
    (stageRows >= 20 ? 1 : 0) -
    (showResultFilterBar ? 1 : 0) -
    (chipsShown ? 1 : 0) -
    searchWarnings.length -
    suggestionRows;
  const maxVisible = Math.max(1, Math.floor((stageBodyRows - 1) / resultRowHeight(stageBodyRows)));
  const windowStart = getWindowStart(boundedSelectedIndex, displayOptions.length, maxVisible);
  const windowEnd = Math.min(windowStart + maxVisible, displayOptions.length);
  const visibleOptions = displayOptions.slice(windowStart, windowEnd);

  useLayoutEffect(() => {
    focusZoneContextRef.current = {
      hasResults: displayOptions.length > 0,
      hasFilterBar: showResultFilterBar,
    };
  });

  const homePosters = !viewport.zen && homeUsesPosters(shelves, stageRows - 5);
  /** Arrow keys on home. False hands the key on: ↑ from the top is search history. */
  const moveHome = (key: {
    readonly upArrow: boolean;
    readonly downArrow: boolean;
    readonly leftArrow: boolean;
    readonly rightArrow: boolean;
  }): boolean => {
    const count = shelves[homeAt.shelf]?.cards.length ?? 0;
    if (count === 0) return false;
    const toShelf = (shelf: number, card = 0) => {
      setHomePosition(clampHomePosition(shelves, { shelf, card }));
      return true;
    };
    const toCard = (card: number) => toShelf(homeAt.shelf, card);
    if (homePosters) {
      if (key.leftArrow) return toCard(homeAt.card - 1);
      if (key.rightArrow) return toCard(homeAt.card + 1);
      if (key.downArrow)
        return toShelf(homeAt.shelf + 1, homeAt.shelf + 1 < shelves.length ? 0 : homeAt.card);
      if (key.upArrow && homeAt.shelf > 0) return toShelf(homeAt.shelf - 1);
      return false;
    }
    // Cards stacked as rows: up and down walk them, and cross to the next shelf.
    if (key.leftArrow) return homeAt.shelf > 0 ? toShelf(homeAt.shelf - 1) : true;
    if (key.rightArrow) return homeAt.shelf + 1 < shelves.length ? toShelf(homeAt.shelf + 1) : true;
    if (key.downArrow) {
      if (homeAt.card + 1 < count) return toCard(homeAt.card + 1);
      return homeAt.shelf + 1 < shelves.length ? toShelf(homeAt.shelf + 1) : true;
    }
    if (key.upArrow && homeAt.card > 0) return toCard(homeAt.card - 1);
    if (key.upArrow && homeAt.shelf > 0) return toShelf(homeAt.shelf - 1, Number.MAX_SAFE_INTEGER);
    return false;
  };

  function activateBrowsePalette(index: number) {
    const submittedInput = commandEditor.getValue();
    const submittedTitles =
      submittedInput === commandInput
        ? titleMatches
        : matchLocalTitles(titleEntries, submittedInput);
    const row = resolveHighlightedPaletteRow(
      submittedInput,
      commands,
      submittedTitles,
      index,
      catalogSearchOptions,
    );
    if (row?.kind === "command" && row.command.enabled) {
      setCommandMode(false);
      onPaletteCommand?.(row.command.id);
      setCommandInput("");
      if (
        isRowCommand(row.command.id) &&
        focusOption &&
        runRowCommand(row.command.id, focusOption)
      ) {
        return;
      }
      if (details) closeDetails();
      const action = toShellAction(row.command.id);
      if (!handleLocalAction(action)) {
        onResolve(action);
      }
    }
    if (row?.kind === "title") {
      closePalette();
      onTitlePick?.(row.match.entry);
    }
    if (row?.kind === "search" && !row.disabledReason) {
      closePalette();
      if (details) closeDetails();
      setSplitQuery(row.query);
      void runSearch(row.query);
    }
  }

  /** Past either end the list comes round again. */
  const moveSelection = (by: 1 | -1) => {
    const rows = displayOptions.length;
    setSelectedIndex((now) => (Math.min(Math.max(0, now), rows - 1) + by + rows) % rows);
  };

  useHomeRequest(() => {
    searchRequests.invalidate();
    setFilterPanelOpen(false);
    page.close();
    closePalette();
    clearResults();
    setSplitQuery("");
    setHomePosition({ shelf: 0, card: 0 });
  });

  // The burst typed since the list last painted. A fast typist, or a paste,
  // lands several keys before focus has moved to the search box.
  const typedBeforePaint = useRef("");
  useEffect(() => {
    typedBeforePaint.current = "";
  });
  const startTyping = (text: string) => {
    typedBeforePaint.current += text;
    clearResults();
    setFocusZone("query");
    updateQuery(typedBeforePaint.current);
  };
  /** Tab takes the words along: a miss in one lane is often a hit in the next. */
  const laneCarry = (): BrowseLaneCarry | undefined => {
    const words = fullQuery.trim();
    return words ? { query: words, run: !queryDirty && searchState !== "idle" } : undefined;
  };
  const noMatch =
    searchState === "ready" && displayOptions.length === 0 && lastSearchedQuery.length > 0;
  const nextSteps = queryDirty
    ? NO_STEPS
    : noMatch && options.length === 0
      ? structuredFilterChips.length > 0 && !OUTAGE.test(emptyMessage)
        ? filteredEmptySteps(structuredFilterChips.at(-1)?.label)
        : noResultsSteps(mode, OUTAGE.test(emptyMessage))
      : searchState === "error"
        ? failedSteps(!offlineMode.active)
        : NO_STEPS;
  const safeNextStep = Math.min(nextStep, Math.max(0, nextSteps.length - 1));
  const runNextStep = (step: BrowseNextStep | undefined) => {
    if (step?.id === "retry") {
      const last = lastListRef.current;
      if (typeof last === "object") void runSearch(last.query);
      else if (last === "trending") void loadDiscovery();
      else void loadRecommendations(last === "startup-picks");
    }
    if (step?.id === "popular") void loadDiscovery();
    if (step?.id === "lane")
      onResolve(`${step.lane}-mode`, undefined, { query: lastSearchedQuery, run: true });
    if (step?.id === "remove-filter") {
      const lastChip = structuredFilterChips.at(-1);
      if (lastChip) removeFilterChip(lastChip);
    }
    if (step?.id === "change-filters") openFilterPanel();
    if (step?.id === "clear-filters") clearAllActiveFilters();
  };

  useInput((input, key) => {
    pointer.forget();
    if (rootContentSuspended || filterPanelOpen) return;
    recordKeystroke("browse", input.length);
    if ((input === "c" && key.ctrl) || input === "\x03") {
      requestAppShutdown({ reason: "SIGINT", exitCode: 130 });
    }

    if (commandMode || commandModeRef.current) {
      const liveCommandInput = commandEditor.getValue();
      const liveTitleMatches =
        liveCommandInput === commandInput
          ? titleMatches
          : matchLocalTitles(titleEntries, liveCommandInput);
      const matches = getCommandMatches(liveCommandInput, commands);

      if (key.escape) {
        // Close only — the draft survives so a `/` reopen resumes the query,
        // matching the shared palette contract.
        setCommandMode(false);
        setHighlightedCommandIndex(0);
        return;
      }
      if (key.return) {
        activateBrowsePalette(liveCommandInput === commandInput ? highlightedCommandIndex : 0);
        return;
      }
      if (key.tab) {
        const target = getCommandAutocompleteTarget(
          liveCommandInput,
          commands,
          highlightedCommandIndex,
        );
        if (target) {
          commandEditor.setValue(target.aliases[0] ?? target.id);
          const nextIndex = matches.findIndex((candidate) => candidate.id === target.id);
          setHighlightedCommandIndex(nextIndex >= 0 ? nextIndex : 0);
        }
        return;
      }
      const selectable = paletteSelectableCount(
        liveCommandInput,
        commands,
        liveTitleMatches,
        catalogSearchOptions,
      );
      if (key.upArrow) {
        setHighlightedCommandIndex((current) => movePaletteSelection(selectable, current, -1));
        return;
      }
      if (key.downArrow) {
        setHighlightedCommandIndex((current) => movePaletteSelection(selectable, current, 1));
        return;
      }
      if (commandEditor.handleInput(input, key)) return;
      return;
    }

    if (input.startsWith("/") && !key.ctrl && !key.meta) {
      const tail = input.slice(1).replaceAll("/", "");
      openPalette(tail.length > 0 ? tail : undefined);
      return;
    }

    if (input === "z" && key.ctrl) {
      onUndo?.();
      return;
    }
    const chordCommand = rowCommandForChord(input, key);
    if (chordCommand) {
      if (focusOption) runRowCommand(chordCommand, focusOption);
      return;
    }

    if (titlePage) {
      titlePage.key(input, key);
      return;
    }

    // Letters search from anywhere. The search box takes them itself while it
    // has focus; from a list they start a new search.
    if (listFocused && isTypedCharacter(input, key)) {
      if (input === " " && typedBeforePaint.current === "") {
        openDetails(focusOption);
        return;
      }
      startTyping(input);
      return;
    }
    if (listFocused && (key.backspace || key.delete)) {
      if (textDraftRef.current.length > 0) {
        setFocusZone("query");
        updateQuery(textDraftRef.current.slice(0, -1));
        return;
      }
      if (structuredFilterChips.length > 0) {
        const lastChip = structuredFilterChips.at(-1);
        if (lastChip) removeFilterChip(lastChip);
        return;
      }
    }

    // ── Suggestion band ──────────────────────────────────────────────────────
    // Sits between the query field and the results zone: ↓ enters it, ↑ at the
    // top row exits back to plain typing, ↓ at the bottom row falls through to
    // the normal results/idle/history path below. Esc dismisses the band for
    // the current draft before the usual ladder resumes. Because this only runs
    // in the query zone, the field's own Enter→submit below still owns a plain
    // Enter — the band only swallows it when a row is highlighted.
    if (band.visible && isBrowseQueryFocused(focusZone)) {
      const highlightedSuggestion = band.index >= 0 ? band.model.items[band.index] : undefined;

      if (key.escape) {
        band.dismiss();
        return;
      }
      // Tab accepts the ghost completion at end-of-line (→ is handled through
      // the field's ignoreInput). Otherwise Tab keeps toggling modes.
      if (key.tab && !key.shift && band.ghost && queryCursorRef.current >= textDraft.length) {
        setTextDraft(band.ghost.full);
        return;
      }
      // Details on the highlighted suggestion ride the same chords the results
      // zone uses (Ctrl+O, Shift+Enter) — the row carries a real SearchResult
      // option so the sheet renders identically to a list-row open.
      if (
        ((input === "o" && key.ctrl) || input === "\x0f" || (key.return && key.shift)) &&
        highlightedSuggestion?.suggestion.value !== undefined
      ) {
        openDetails({
          value: highlightedSuggestion.suggestion.value,
          label: highlightedSuggestion.suggestion.title,
          detail: highlightedSuggestion.suggestion.meta,
        });
        return;
      }
      if (key.return && !key.shift && highlightedSuggestion) {
        commitSuggestion(highlightedSuggestion);
        return;
      }
      if (key.downArrow && band.model.items.length > 0) {
        if (band.index < band.model.items.length - 1) {
          band.setIndex(band.index + 1);
          return;
        }
        // Bottom edge: leave the band and let the normal ↓ path continue
        // (results → arrow-down, empty → idle rows / query history).
        band.setIndex(-1);
      }
      if (key.upArrow && band.index >= 0) {
        if (band.recent && band.index === 0) band.dismiss();
        else band.setIndex(band.index - 1);
        return;
      }
    }

    if (nextSteps.length > 0) {
      if (key.return && !key.shift) return runNextStep(nextSteps[safeNextStep]);
      if (key.leftArrow || key.rightArrow) {
        const step = key.leftArrow ? -1 : 1;
        setNextStep((safeNextStep + step + nextSteps.length) % nextSteps.length);
        return;
      }
    }

    if ((input === "f" && key.ctrl) || input === "\x06") {
      openFilterPanel();
      return;
    }

    // ── Results-zone bindings (list focused = non-text state) ──
    // Plain Enter plays the highlighted row; these never fire while the query
    // field is focused, so typing in search is never hijacked.
    if (listFocused && key.return && !key.shift && selectedOption && searchState === "ready") {
      onSubmit(selectedOption.value);
      return;
    }

    // Ctrl+O reaches details from the search box too, where → moves the caret.
    if (
      (input === "o" && key.ctrl) ||
      input === "\x0f" ||
      (key.return && key.shift) ||
      (listFocused && key.rightArrow)
    ) {
      openDetails(focusOption, onHome ? homeCard : undefined);
      return;
    }

    if ((input === "t" && key.ctrl) || input === "\x14") {
      void loadDiscovery();
      return;
    }

    if ((input === "d" && key.ctrl) || input === "\x04") {
      if (focusOption && (onHome || !queryDirty)) onResolve("download", focusOption.value);
      return;
    }

    if (key.tab) {
      // Tab forward, Shift+Tab back, so a three-mode cycle never has to be
      // walked the long way round.
      onResolve(key.shift ? "toggle-mode-reverse" : "toggle-mode", undefined, laneCarry());
      return;
    }

    if (key.escape) {
      const escLayer = nextBrowseEscFilterLayer({
        searchLoading: searchState === "loading",
        narrowOpenOrFocused: resultFilterFocused || filterModeOpen,
        resultFilterNonEmpty: resultFilter.length > 0,
        structuredChipCount: structuredFilterChips.length,
        queryNonEmpty: textDraft.trim().length > 0,
      });

      if (escLayer === "loading") {
        // Invalidate the request gate so the late resolve lands stale and is
        // dropped, then return to the idle surface rather than closing out.
        searchRequests.invalidate();
        clearResults();
        return;
      }

      if (escLayer === "narrow") {
        if (resultFilter.length > 0) {
          setResultFilter("");
        }
        setFilterModeOpen(false);
        dispatchFocusZone({ type: "focus-query" });
        return;
      }

      if (escLayer === "chips") {
        clearAllActiveFilters();
        dispatchFocusZone({ type: "focus-query" });
        return;
      }

      const searched = options.length > 0 || searchState !== "idle";
      if (searched) clearResults();
      if (searched || escLayer === "query") {
        updateQuery("");
        return;
      }

      onCancel();
      return;
    }

    if (onHome && textDraftRef.current.length === 0) {
      if (key.return && homeCard) {
        runHomeCard(homeCard);
        return;
      }
      if (input === " ") {
        openDetails(homeOption, homeCard);
        return;
      }
      if (opening && key.downArrow) return void loadDiscovery();
      if (moveHome(key)) return;
    }

    if (key.downArrow && displayOptions.length > 0) {
      if (!listFocused) {
        dispatchFocusZone({ type: "arrow-down" });
        return;
      }
      // Closed loop: the last row wraps to the first instead of dropping back
      // into the search box. Bouncing to the query zone here made row 0
      // unreachable going down whenever the remembered row was the last one.
      moveSelection(1);
      return;
    }

    if (key.upArrow && displayOptions.length > 0) {
      // Both arrows out of the search box mean the same thing: resume the list
      // where it was left. (↑ used to jump to the last row; with the list
      // wrapping that is simply one ↑ from row 0.)
      if (!listFocused) {
        dispatchFocusZone({ type: "arrow-up" });
        return;
      }
      moveSelection(-1);
      return;
    }

    if (key.upArrow && fullQuery.length === 0) band.openRecent();
  });

  const suggesting = suggestionRows > 1;
  const stage: BrowseStage = titlePage
    ? titlePage.stage
    : resultFilterFocused
      ? { kind: "narrow" }
      : onHome
        ? opening
          ? { kind: "open" }
          : { kind: "home", verb: homeCard?.verb, details: homeOption !== undefined }
        : searchState === "loading"
          ? { kind: "loading" }
          : listFocused
            ? { kind: "results", suggested: lastSearchedQuery === "" }
            : suggesting || queryDirty || searchState === "idle"
              ? { kind: "typing", suggesting, results: displayOptions.length > 0 }
              : searchState === "error"
                ? { kind: "failed" }
                : noMatch
                  ? { kind: "no-results" }
                  : { kind: "typing", suggesting, results: displayOptions.length > 0 };

  if (viewport.breakpoint === "blocked") {
    return (
      <ResizeBlocker
        columns={viewport.columns}
        rows={viewport.rows}
        minColumns={minColumns}
        minRows={minRows}
      />
    );
  }

  if (filterPanelOpen) {
    return (
      <FilterPanel
        initial={effectiveFilterState}
        context={{
          lane: filterLaneForMode(mode),
          year: new Date().getFullYear(),
          downloads: Boolean(settings?.downloadsEnabled),
          hasResults: searchState === "ready" && options.length > 0,
        }}
        canSave
        onClose={handleFilterPanelClose}
      />
    );
  }

  const palettePanel = commandMode ? (
    <CommandPalette
      pointer={{
        select: setHighlightedCommandIndex,
        activate: activateBrowsePalette,
        close: () => {
          setCommandMode(false);
          setHighlightedCommandIndex(0);
        },
      }}
      input={commandInput}
      cursor={commandEditor.cursor}
      commands={commands}
      highlightedIndex={highlightedCommandIndex}
      catalogSearch
      catalogSearchOffline={offlineMode.active}
      titleMatches={titleMatches}
      maxVisible={Math.max(3, stageRows - 12)}
      width={stageWidth}
    />
  ) : null;
  const feedback = actionFeedback ? (
    <Text color={palette.ok}>{plain ? actionFeedback : `✓ ${actionFeedback}`}</Text>
  ) : null;
  const keyRow = commandMode ? null : (
    <StageKeyRow
      keys={browseStageKeys(stage, mode, queuedHere)}
      width={stageWidth}
      active={!rootContentSuspended}
    />
  );
  const laneTabs = (
    <StageTabs
      tabs={LANES}
      selected={mode}
      active={pointerActive}
      width={onHome ? Math.max(16, stageWidth - 36) : undefined}
      onSelect={(lane) => {
        if (lane !== mode) onResolve(`${lane}-mode`, undefined, laneCarry());
      }}
    />
  );
  const lanes = (
    <Box marginTop={stageRows >= 20 ? 1 : 0} justifyContent="space-between" flexShrink={0}>
      {laneTabs}
      {resultStatus.primary && stageWidth >= 72 ? (
        <Text color={palette.muted} wrap="truncate">
          {truncateLine(
            [resultStatus.primary, resultStatus.secondary].filter(Boolean).join(", "),
            stageWidth - 44,
          )}
        </Text>
      ) : null}
    </Box>
  );

  const stageBody = commandMode ? (
    palettePanel
  ) : titlePage ? (
    titlePage.body
  ) : onHome ? (
    <>
      <StageHome
        shelves={shelves}
        position={homeAt}
        width={stageWidth}
        rows={stageRows - 5}
        posters={homePosters}
        art={art}
        online={!offlineMode.active}
        active={pointerActive}
        onSelect={(at) => setHomePosition(clampHomePosition(shelves, at))}
        onRun={runHomeCard}
        onOpen={(card) => openDetails(cardOption<T>(card), card)}
        onCategories={offlineMode.active ? undefined : () => onResolve("categories")}
      />
      {opening ? <CompanionHost moment={emptyMoment("empty")} rows={4} /> : null}
      {showIdleLoadingHint ? <Text color={palette.muted}>Loading your titles…</Text> : null}
      {idleContextStatus === "error" ? (
        <Text color={palette.warn}>Could not read your history. Search still works.</Text>
      ) : null}
    </>
  ) : searchState === "loading" ? (
    <firstRun.BrowseLoadingBlock message={emptyMessage} />
  ) : displayOptions.length > 0 ? (
    <Box ref={resultsMouseRef} flexDirection="column" flexGrow={1}>
      <StageResults
        options={visibleOptions}
        first={windowStart}
        selectedIndex={boundedSelectedIndex}
        total={displayOptions.length}
        listFocused={listFocused}
        width={stageWidth}
        rows={stageBodyRows}
        split={splitResults}
        art={art}
        synopsis={settledOption?.previewBody}
        active={pointerActive}
        isFavorite={isFavorite}
        isSaved={isSaved}
        onWheel={scrollResults}
        onRowHover={pointer.hover}
        onRowClick={pointer.click}
        onRowOpen={(index) => {
          pointer.point(index);
          openDetails(displayOptions[index]);
        }}
      />
    </Box>
  ) : searchState === "error" ? (
    <StageEmpty
      title={sanitizeTerminalText(errorMessage ?? "Something went wrong.")}
      steps={nextSteps}
      selected={safeNextStep}
      active={pointerActive}
      onRun={runNextStep}
    >
      <CompanionHost moment={emptyMoment("error")} rows={3} marginTop={1} />
    </StageEmpty>
  ) : searchState === "ready" ? (
    <StageEmpty
      title={
        noMatch
          ? (() => {
              const plainSearched = splitBrowseQuery(lastSearchedQuery).text;
              return plainSearched
                ? firstRun.noResultsTitle(sanitizeTerminalText(plainSearched), mode)
                : "No titles match these filters";
            })()
          : emptyMessage
      }
      // The message names the cause when we know one: an outage is not a typo.
      detail={noMatch ? emptyMessage : firstRun.browseEmptyDetail(emptyMessage)}
      steps={nextSteps}
      selected={safeNextStep}
      active={pointerActive}
      onRun={runNextStep}
    >
      <CompanionHost moment={emptyMoment("no-results")} rows={4} marginTop={1} />
    </StageEmpty>
  ) : null;

  return (
    <Box flexDirection="column" flexGrow={1} paddingX={margin} overflow="hidden">
      <StageBackdrop
        url={stageArtwork}
        look={
          commandMode || suggesting
            ? "heavy"
            : details
              ? "title"
              : onHome
                ? "home"
                : displayOptions.length > 0
                  ? "results"
                  : "heavy"
        }
        columns={viewport.columns}
        rows={viewport.rows}
        active={!rootContentSuspended && !viewport.zen}
      />
      {opening && !commandMode ? (
        <StageOpen prompt={placeholder} width={stageWidth} rows={stageRows} />
      ) : null}
      {details || commandMode ? null : (
        <Box justifyContent="space-between" flexShrink={0}>
          <MouseTarget
            id="browse:search"
            lift
            active={pointerActive}
            flexShrink={0}
            flexDirection="column"
            onClick={() => dispatchFocusZone({ type: "focus-query" })}
          >
            <InputField
              line
              label="Search"
              value={textDraft}
              onChange={updateQuery}
              onSubmit={handleQuerySubmit}
              placeholder={plainPlaceholder(
                offlineMode.active
                  ? "Search downloads"
                  : `${opening ? OPEN_EXAMPLES[mode] : placeholder}${band.hasRecent && !band.visible && structuredFilterChips.length === 0 ? "   ↑ recent" : ""}`,
              )}
              focus={!commandMode && !details && !resultFilterFocused && !listFocused}
              ghostSuffix={band.ghost?.suffix}
              cursorRef={queryCursorRef}
              maxWidth={stageWidth - 16}
              ignoreInput={(input, key) => {
                if (commandModeRef.current || (input.startsWith("/") && !key.ctrl && !key.meta)) {
                  return true;
                }
                // Space opens details on home; a search never starts with one.
                if (input === " " && textDraftRef.current.length === 0) return true;
                if (
                  key.backspace &&
                  textDraftRef.current.length === 0 &&
                  structuredFilterChips.length > 0
                ) {
                  const lastChip = structuredFilterChips.at(-1);
                  if (lastChip) removeFilterChip(lastChip);
                  return true;
                }
                // Ink fires every useInput — nothing stops propagation between
                // this field and the shell handler. While a band row is
                // highlighted the parent owns Enter; the field must not also
                // submit the raw draft as a second, competing search.
                if (key.return && band.visible && band.index >= 0) {
                  return true;
                }
                // The buttons under an empty list take Enter and ← →.
                if (nextSteps.length > 0 && (key.return || key.leftArrow || key.rightArrow)) {
                  return true;
                }
                // Band open: → at end-of-line accepts the ghost completion
                // instead of the editor's no-op cursor move. (Tab is reserved
                // by the parent handler, which owns the mode toggle.)
                if (key.rightArrow && band.ghost && queryCursorRef.current >= textDraft.length) {
                  setTextDraft(band.ghost.full);
                  return true;
                }
                return false;
              }}
            />
          </MouseTarget>
          {offlineMode.active ? (
            <Text color={palette.warn}>Offline</Text>
          ) : onHome && !opening ? (
            laneTabs
          ) : null}
        </Box>
      )}
      {commandMode || details ? null : (
        <>
          {suggesting ? (
            <Box marginTop={1} flexShrink={0}>
              <SearchSuggestionBand
                model={band.model}
                maxRows={suggestionMaxRows}
                selectedIndex={band.index}
                width={stageWidth}
                active={pointerActive}
                onHover={band.setIndex}
                onPick={commitSuggestion}
              />
            </Box>
          ) : null}
          {onHome && !opening ? null : lanes}
          {showResultFilterBar ? (
            <InputField
              line
              label="Narrow results"
              value={resultFilter}
              onChange={(next) => {
                setResultFilter(next);
                setFilterModeOpen(true);
                setSelectedIndex(0);
                dispatchFocusZone({ type: "focus-filter" });
              }}
              onSubmit={() => dispatchFocusZone({ type: "focus-list" })}
              placeholder={browseFilterPlaceholder(mode)}
              focus={resultFilterFocused}
              maxWidth={stageWidth}
            />
          ) : null}
          {chipsShown ? (
            plain ? (
              <Text wrap="truncate">
                {`Filters: ${structuredFilterChips.map((chip) => sanitizeTerminalText(chip.label)).join(", ")}`}
              </Text>
            ) : (
              <Box flexDirection="row" overflow="hidden" flexShrink={0}>
                {structuredFilterChips.map((chip, index) => {
                  const excluded = chip.label.startsWith("not ");
                  return (
                    <MouseTarget
                      key={`${chip.key}:${chip.label}`}
                      id={`browse:filter:${chip.key}:${chip.label}`}
                      active={pointerActive}
                      flexShrink={0}
                      onClick={() => removeFilterChip(chip)}
                      render={(hover) => (
                        <Text>
                          {index > 0 ? "   " : ""}
                          <Text
                            underline={hover !== "idle"}
                            color={
                              hover !== "idle"
                                ? palette.accent
                                : excluded
                                  ? palette.dangerText
                                  : palette.accentSoft
                            }
                          >
                            {sanitizeTerminalText(chip.label)}
                          </Text>
                        </Text>
                      )}
                    />
                  );
                })}
                <Text color={palette.muted} wrap="truncate">
                  {"   Esc clears"}
                </Text>
              </Box>
            )
          ) : null}
          {searchWarnings.map((warning) => (
            <Text key={warning} color={palette.warn} wrap="truncate">
              {warning}
            </Text>
          ))}
        </>
      )}
      <Box
        marginTop={details || commandMode ? 0 : 1}
        flexDirection="column"
        flexGrow={1}
        flexShrink={1}
        overflow="hidden"
      >
        {stageBody}
      </Box>
      {feedback}
      {stageRows >= 20 ? <Box height={1} flexShrink={0} /> : null}
      {keyRow}
    </Box>
  );
}
