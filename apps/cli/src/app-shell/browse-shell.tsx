import { createLatestRequestGate, runBrowseMutation } from "@/app-shell/browse-async";
import { browseOptionFromMediaItem } from "@/app-shell/browse-option-from-media-item";
import { companionMode } from "@/app-shell/companion-policy";
import { recordKeystroke, recordRender } from "@/app-shell/diagnostics/render-trace";
import { useCalendarNow } from "@/app-shell/hooks/use-calendar-now";
import { useDwellPrefetch } from "@/app-shell/hooks/use-dwell-prefetch";
import { useSettledValue } from "@/app-shell/hooks/use-settled-value";
import { kannaDoneText, type KannaDoneKind } from "@/app-shell/kanna-voice";
import { useLineEditor } from "@/app-shell/line-editor";
import { defaultPaletteSelectionIndex } from "@/app-shell/palette-ranking";
import { useRootContentSuspended } from "@/app-shell/RootContentSuspension";
import { requestAppShutdown } from "@/app/session/shutdown-request";
import { matchLocalTitles, type LocalTitleEntry } from "@/domain/palette/local-title-index";
import type { FilterStateKey } from "@/domain/search/SearchIntent";
import {
  buildSuggestionBand,
  ghostCompletionSuffix,
  shouldShowSuggestionBand,
  type ScoredSuggestion,
  type SearchSuggestion,
} from "@/domain/search/suggestion-engine";
import type { SearchResult } from "@/domain/types";
import { fetchTitleDetail, peekTitleDetail } from "@/services/catalog/TitleDetailService";
import {
  addSearchQuery,
  getSearchHistory,
  refreshSearchHistory,
  subscribeSearchHistory,
} from "@/services/persistence/search-history";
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
import { decideBrowseFilterAction } from "./browse-filter-actions";
import {
  getLastFilterStateKey,
  getStructuredFilterChips,
  nextBrowseEscFilterLayer,
  removeFilterTokenFromQuery,
  shouldResearchAfterFilterChange,
  stripStructuredFiltersFromQuery,
} from "./browse-filter-chips";
import {
  hasBrowseResultFilters,
  parseBrowseFilterQuery,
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
import {
  browseResultStatusLine,
  filterBrowseOptionsByResultFilter,
  mapPosterPreviewState,
} from "./browse-preview-rail";
import { isQueryDirty, normalizeBrowseCommandInput } from "./browse-search-state";
import type { BrowseShellProps, DetailsSheetLocalContext } from "./browse-shell-props";
import {
  buildBrowseDetailsSheetSeed,
  formatBrowseShellError,
  MIN_RESULTS_FOR_LOCAL_FILTER,
  PREVIEW_POSTER_ROWS,
} from "./browse-shell-view";
import {
  CalendarDayStrip,
  CalendarScheduleRow,
  CalendarScheduleStatus,
  CalendarTypeTabs,
} from "./calendar-ui";
import {
  buildCalendarEmptyState,
  calendarNotice,
  buildCalendarErrorState,
  buildCalendarLoadingState,
  buildCalendarPreviewRailModel,
  buildCalendarRenderRows,
  shouldOpenCalendarDetailsInsteadOfPlay,
  filterCalendarOptionsByDay,
  filterCalendarOptionsByType,
  windowCalendarRowsByLines,
} from "./calendar-ui.model";
import { sortCalendarOptions } from "./calendar-view";
import { momentForBrowseEmpty } from "./companion-moment";
import { CompanionHost } from "./CompanionHost";
import { DetailsSheetUI } from "./details-pane-ui";
import {
  buildDetailsPanelDataFromBrowseOption,
  buildDetailsSheetLines,
  resolveBrowseDetailsSecondary,
  type DetailsPanelData,
} from "./details-panel";
import {
  buildDetailsFetchErrorSheet,
  buildDetailsSheet,
  type DetailsSheetModel,
} from "./details-sheet.model";
import { useCalendarCursor, type CalendarKeyboardCursor } from "./hooks/use-calendar-cursor";
import {
  useCalendarRoute,
  useCalendarSessionStatus,
  type CalendarRouteRequest,
} from "./hooks/use-calendar-route";
import { useCalendarState } from "./hooks/use-calendar-state";
import { resolveSuggestionDebounceMs, useSearchSuggestions } from "./hooks/use-search-suggestions";
import {
  getBrowseChromeRows,
  getBrowseCommandPaletteMaxVisible,
  getBrowseListMaxVisible,
  ROOT_CHROME_ROWS,
  TRANSIENT_ROW_SLOTS,
} from "./layout-policy";
import { MouseTarget, useMouseRegion } from "./mouse/MouseRegions";
import { useOfflineBrowseCommands } from "./offline-mode-context";
import { plainModeEnabled } from "./plain-mode";
import { armDecorativeTimer, plainPlaceholder, plainTimerAllowed } from "./plain-mode";
import { prefetchPosterSources } from "./poster-source-cache";
import { suppressPosterWhileNavigating } from "./poster-types";
import { PreviewRail } from "./primitives/PreviewRail";
import { shouldRenderPreviewRail } from "./primitives/PreviewRail.model";
import {
  getNotificationDetailsPending,
  subscribeNotificationDetails,
  takeNotificationDetailsItem,
} from "./root-overlay-bridge";
import { SakuraLoader } from "./SakuraLoader";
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
import {
  clearRootContentTransitionFrame,
  clearShellScreenArtifacts as clearShellScreen,
} from "./shell-screen-clear";
import { getWindowStart, sanitizeTerminalText, truncateLine } from "./shell-text";
import { palette } from "./shell-theme";
import { isRowCommand, withRowCommands, type RowCommand } from "./stage/browse-row-command";
import {
  buildHomeShelves,
  clampHomePosition,
  type HomeCard,
  type HomePosition,
} from "./stage/home-shelves";
import { StageBackdrop, supportsStageBackdrop } from "./stage/stage-backdrop";
import { browseStageKeys, LANES, type BrowseStage } from "./stage/stage-browse-keys";
import { detailsActions, StageDetails, type DetailsAction } from "./stage/stage-details";
import { homeCardOption, homeUsesPosters, StageHome } from "./stage/stage-home";
import { OPEN_EXAMPLES, StageOpen, useOpenArtwork } from "./stage/stage-open";
import { StageKeyRow, stageMargin, StageTabs } from "./stage/stage-parts";
import { resultRowHeight, StageResults } from "./stage/stage-results";
import { useStageMounted } from "./stage/stage-store";
import { useStageArtwork } from "./stage/use-stage-artwork";
import { getSuggestionBandRowCount, SearchSuggestionBand } from "./suggestion-band-ui";
import {
  toShellAction,
  type BrowseShellOption,
  type BrowseShellSearchResponse,
  type ShellAction,
} from "./types";
import { usePosterPreview } from "./use-poster-preview";
import { useDebouncedViewportPolicy } from "./use-viewport-policy";

export type { BrowseQueryDraft, DetailsSheetLocalContext } from "./browse-shell-props";

const EMPTY_TITLE_ENTRIES: readonly LocalTitleEntry[] = [];
const NO_LOCAL_DETAILS: DetailsSheetLocalContext = { history: null, availability: null };
const UNKNOWN_CAUSE = "No results found.";

/** The title a details view is about, and what Enter does with it. */
type DetailsTarget<T> = {
  readonly option: BrowseShellOption<T>;
  readonly sheet: DetailsSheetModel;
  /** A home card knows where to resume; everything else plays by its value. */
  readonly card?: HomeCard;
  readonly action: number;
};

export function BrowseShell<T>({
  mode,
  provider,
  initialQuery,
  queryDraft,
  initialResults,
  initialResultSubtitle,
  initialErrorMessage,
  initialEmptyMessage,
  initialWarnings,
  initialSelectedIndex,
  initialCalendarTypeTab,
  initialCalendarRoute,
  startupPicks,
  placeholder,
  commands: baseCommands,
  onSearch,
  onLoadCalendar,
  onCalendarAccepted,
  onCalendarStatus,
  onLoadDiscovery,
  onLoadRecommendations,
  settings,
  onQueueSelected,
  onWatchlistSelected,
  onFavoriteSelected,
  isFavorite,
  onFollowSelected,
  onPlayTrailer,
  onOpenLink,
  onResolve,
  onTitlePick,
  onSubmit,
  onCancel,
  onPrefetchOption,
  onUndo,
  onPaletteCommand,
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
  const [query, setQueryState] = useState(() => queryDraft?.value ?? initialQuery ?? "");
  // Enter has to see keys that arrived before React painted them.
  const queryRef = useRef(query);
  const setQuery = useCallback(
    (nextQuery: string) => {
      queryRef.current = nextQuery;
      if (queryDraft) queryDraft.value = nextQuery;
      setQueryState(nextQuery);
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
  // Row actions flash a confirmation; plain mode leaves it up instead of clearing it.
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const actionFeedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashActionFeedback = useCallback((message: string) => {
    setActionFeedback(sanitizeTerminalText(message));
    if (actionFeedbackTimer.current) clearTimeout(actionFeedbackTimer.current);
    armDecorativeTimer(actionFeedbackTimer, () => setActionFeedback(null), 2500);
  }, []);
  useEffect(
    () => () => {
      if (actionFeedbackTimer.current) clearTimeout(actionFeedbackTimer.current);
    },
    [],
  );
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
    onRedraw: clearShellScreen,
  });
  const [details, setDetails] = useState<DetailsTarget<T> | null>(null);
  const [options, setOptions] = useState<readonly BrowseShellOption<T>[]>(initialResults ?? []);
  const [selectedIndex, setSelectedIndex] = useState(initialSelectedIndex ?? 0);
  const [resultSubtitle, setResultSubtitle] = useState(initialResultSubtitle ?? "");
  const [searchState, setSearchState] = useState<"idle" | "loading" | "ready" | "error">(
    initialErrorMessage ? "error" : initialResults && initialResults.length > 0 ? "ready" : "idle",
  );
  const [lastSearchedQuery, setLastSearchedQuery] = useState(
    initialResults && initialResults.length > 0 ? (initialQuery ?? "") : "",
  );
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [historyRevision, setHistoryRevision] = useState(0);
  useEffect(() => {
    const unsubscribe = subscribeSearchHistory(() => setHistoryRevision((value) => value + 1));
    void refreshSearchHistory(mode);
    return unsubscribe;
  }, [mode]);
  const [draftQuery, setDraftQuery] = useState("");
  // Suggestion band (type-ahead dropdown under the query field): the highlight
  // is band-local state, never a focus zone — typing keeps editing the draft.
  // Esc sets `suggestionDismissedQuery` to the draft it closed on; the next
  // keystroke changes the draft and the band returns.
  const [suggestionIndex, setSuggestionIndex] = useState(-1);
  const [suggestionDismissedQuery, setSuggestionDismissedQuery] = useState<string | null>(null);
  const queryCursorRef = useRef(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(initialErrorMessage ?? null);
  const [emptyMessage, setEmptyMessage] = useState(
    () => initialEmptyMessage ?? browseIdleHint(mode),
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
    // The calendar surface has no search box, so the `query` zone is a dead zone:
    // arrows would only switch the (invisible) zone and the FIRST ↑/↓ would do
    // nothing visible. Boot straight into `list` so the schedule owns the keyboard
    // immediately. Mirrored by the focus effect below for route-loaded calendars.
    const bootsIntoCalendar =
      initialCalendarRoute !== undefined ||
      (initialResults ?? []).some(
        (opt) => opt.calendar !== undefined || opt.previewGroup !== undefined,
      ) ||
      (initialResultSubtitle ?? "").includes("schedule") ||
      (initialResultSubtitle ?? "").includes("airing today");
    if (bootsIntoCalendar) return "list";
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
  const [searchRequestGateRef] = useState(() => ({ current: createLatestRequestGate() }));
  const [detailRequestGateRef] = useState(() => ({ current: createLatestRequestGate() }));
  const [idleContextRequestGate] = useState(() => createLatestRequestGate());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // The calendar route is MOUNTED work: the surface exists first and the hook
  // owns loading / retrying / success / empty / error underneath it. Esc clears
  // the request, which aborts whatever is in flight.
  const [calendarRoute, setCalendarRoute] = useState<CalendarRouteRequest | undefined>(
    onLoadCalendar ? initialCalendarRoute : undefined,
  );
  const handleCalendarAccepted = useCallback(
    (request: CalendarRouteRequest, accepted: BrowseShellSearchResponse<T>) => {
      setOptions(accepted.options);
      setSelectedIndex(0);
      setResultSubtitle(accepted.subtitle);
      if (accepted.emptyMessage) setEmptyMessage(accepted.emptyMessage);
      setSearchState("ready");
      setErrorMessage(null);
      setLastSearchedQuery("");
      onCalendarAccepted?.(request, accepted);
    },
    [onCalendarAccepted],
  );
  const noCalendarLoader = useCallback(async () => ({ options: [], subtitle: "" }), []);
  const calendarRouteState = useCalendarRoute<T>({
    request: calendarRoute,
    load: onLoadCalendar ?? noCalendarLoader,
    onAccepted: handleCalendarAccepted,
  });
  const calendarRouteKind = calendarRouteState.state.kind;
  const calendarRoutePending = calendarRouteKind === "loading" || calendarRouteKind === "retrying";
  useCalendarSessionStatus(calendarRouteKind, onCalendarStatus);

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

  const [companionDetails, setCompanionDetails] = useState<DetailsPanelData>(() =>
    buildDetailsPanelDataFromBrowseOption(initialResults?.[initialSelectedIndex ?? 0]),
  );

  // Calendar view detection and day-strip derived state.
  // Route identity is authoritative; a structured `calendar` item is only
  // attached by the calendar surface, so it remains the fallback signal for
  // opens that were not routed (previewGroup/subtitle are legacy fallbacks).
  const isCalendarView =
    calendarRouteKind !== "inactive" ||
    options.some((opt) => opt.calendar !== undefined || opt.previewGroup !== undefined) ||
    resultSubtitle.includes("schedule") ||
    resultSubtitle.includes("airing today");
  const rootContentSuspended = useRootContentSuspended();
  const calendarNow = useCalendarNow(isCalendarView, rootContentSuspended);

  // Calendar UI state owns the active type and one concrete date scope.
  const calendar = useCalendarState({
    isCalendarView,
    options: options as readonly BrowseShellOption<import("@/domain/types").SearchResult>[],
    initialTypeTab: initialCalendarTypeTab,
    nowMs: calendarNow,
  });
  const calendarTypeTab = calendar.typeTab;
  const calendarDayFilter = calendar.dayFilter;
  const calendarDays = calendar.days;
  // Stable action refs (each is useCallback-memoized in the hook) so consuming
  // callbacks/effects can depend on them without re-creating every render.
  const {
    reset: resetCalendar,
    cycleType: cycleCalendarType,
    setDayFilter: setCalendarDayFilter,
  } = calendar;

  /**
   * Leaving the schedule for other content (search, trending, recommendations,
   * Esc). Releases BOTH the calendar UI state and the route request, so an
   * in-flight schedule fetch is aborted and a settled route can no longer claim
   * the surface for rows that are not calendar rows.
   */
  const leaveCalendarSurface = useCallback(() => {
    setCalendarRoute(undefined);
    resetCalendar();
  }, [resetCalendar]);

  const narrowedOptions = useMemo(
    () => filterBrowseOptionsByResultFilter(options, resultFilter),
    [options, resultFilter],
  );
  const structuredFilterChips = useMemo(() => getStructuredFilterChips(query), [query]);
  const calendarOptionsForDay = useCallback(
    (dayKey: string | null): readonly BrowseShellOption<T>[] => {
      const scheduleOptions = narrowedOptions as readonly BrowseShellOption<
        import("@/domain/types").SearchResult
      >[];
      const typed = filterCalendarOptionsByType(scheduleOptions, calendarTypeTab);
      return sortCalendarOptions(
        filterCalendarOptionsByDay(typed, dayKey),
      ) as readonly BrowseShellOption<T>[];
    },
    [calendarTypeTab, narrowedOptions],
  );
  const displayOptions = useMemo(() => {
    if (!isCalendarView) return narrowedOptions;
    return calendarOptionsForDay(calendarDayFilter);
  }, [calendarDayFilter, calendarOptionsForDay, isCalendarView, narrowedOptions]);

  const clearResults = useCallback(() => {
    setOptions([]);
    setSelectedIndex(0);
    setSearchState("idle");
    setLastSearchedQuery("");
    setErrorMessage(null);
    setEmptyMessage("Search for a title — or try /trending to see what's popular");
    setResultSubtitle("");
    setSearchWarnings([]);
    setResultFilter("");
    setFilterModeOpen(false);
    setFocusZone("query");
    leaveCalendarSurface();
  }, [leaveCalendarSurface]);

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

  const updateQuery = useCallback(
    (nextValue: string) => {
      const normalized = normalizeBrowseCommandInput(nextValue);
      setQuery(normalized.value);
      setHistoryIndex(-1);
      // A new draft invalidates the band highlight — never the dismissal.
      setSuggestionIndex(-1);
      if (normalized.openCommandPalette) {
        openPalette(normalized.commandInput);
      }
      // Emptying the draft is not a gesture — backspacing to retype must not
      // fire a discovery reload or move focus. Restoring trending is deliberate
      // and lives on the Esc ladder (query → clear text, results → clearResults).
    },
    [openPalette, setQuery],
  );

  const runSearch = useCallback(
    async (queryOverride?: string) => {
      const activeQuery = queryOverride ?? query;
      const parsedQuery = parseBrowseFilterQuery(activeQuery);
      const trimmed = parsedQuery.searchQuery.trim();
      const rawQuery = activeQuery.trim();
      const hasFilters = hasBrowseResultFilters(parsedQuery.filters);
      if (rawQuery.length === 0 || (trimmed.length === 0 && !hasFilters)) return;

      const requestId = searchRequestGateRef.current.begin();
      setSearchState("loading");
      setFocusZone("query");
      setErrorMessage(null);
      setEmptyMessage(`Searching for “${rawQuery}”…`);
      // Drop prior rows so the loading surface wins over a stale list.
      setOptions([]);
      setSelectedIndex(0);
      setResultSubtitle("");
      leaveCalendarSurface();

      try {
        const response = await onSearch(rawQuery);
        if (!mountedRef.current || !searchRequestGateRef.current.isCurrent(requestId)) return;
        const processed = processBrowseSearchResults(response, parsedQuery);
        const activeBadges = [
          ...processed.upstreamFilterBadges.map((badge) => `upstream ${badge}`),
          ...processed.localFilterBadges.map((badge) => `local ${badge}`),
          ...processed.unsupportedFilterBadges.map((badge) => `unsupported ${badge}`),
        ];
        const filterSuffix = activeBadges.length > 0 ? `  ·  ${activeBadges.join(", ")}` : "";

        setLastSearchedQuery(rawQuery);
        setResultFilter("");
        setFilterModeOpen(false);
        addSearchQuery(rawQuery, mode);
        setOptions(processed.options);
        setSelectedIndex(0);
        setResultSubtitle(`${response.subtitle}${filterSuffix}`);
        setEmptyMessage(
          activeBadges.length > 0
            ? "No results matched those filters."
            : (response.emptyMessage ?? "No results found."),
        );
        setSearchWarnings(response.warnings ?? []);
        setSearchState("ready");
        setFocusZone(processed.options.length > 0 ? "list" : "query");
      } catch (error) {
        if (!mountedRef.current || !searchRequestGateRef.current.isCurrent(requestId)) return;
        if (error instanceof Error && error.name === "AbortError") return;

        setSearchState("error");
        setOptions([]);
        setSelectedIndex(0);
        setFocusZone("query");
        setErrorMessage(formatBrowseShellError(error));
        setEmptyMessage("Search failed.");
      }
    },
    [mode, query, onSearch, leaveCalendarSurface, searchRequestGateRef],
  );

  const clearStructuredFilterChip = useCallback(
    (key: FilterStateKey) => {
      const nextQuery = removeFilterTokenFromQuery(query, key);
      setQuery(nextQuery);
      if (shouldResearchAfterFilterChange({ searchState, lastSearchedQuery, nextQuery })) {
        void runSearch(nextQuery);
      }
    },
    [lastSearchedQuery, query, runSearch, searchState, setQuery],
  );

  const handleQuerySubmit = useCallback(
    (submittedQuery: string) => {
      // Query zone Enter always searches — never plays the highlighted companion
      // row. List/idle own play/act via their own Enter handlers.
      void runSearch(submittedQuery);
    },
    [runSearch],
  );

  const loadDiscovery = async () => {
    if (!onLoadDiscovery) return;

    const requestId = searchRequestGateRef.current.begin();
    setQuery("");
    setLastSearchedQuery("");
    setSearchState("loading");
    setErrorMessage(null);
    setEmptyMessage("Loading trending…");
    setOptions([]);
    setSelectedIndex(0);
    setResultSubtitle("");
    setSearchWarnings([]);
    setFocusZone("query");
    leaveCalendarSurface();

    try {
      const response = await onLoadDiscovery();
      if (!mountedRef.current || !searchRequestGateRef.current.isCurrent(requestId)) return;

      setOptions(response.options);
      setSelectedIndex(0);
      setResultSubtitle(response.subtitle);
      setEmptyMessage(response.emptyMessage ?? "Trending is unavailable right now.");
      setSearchState("ready");
      setFocusZone(response.options.length > 0 ? "list" : "query");
    } catch (error) {
      if (!mountedRef.current || !searchRequestGateRef.current.isCurrent(requestId)) return;

      setSearchState("error");
      setOptions([]);
      setSelectedIndex(0);
      setFocusZone("query");
      setErrorMessage(formatBrowseShellError(error));
      setEmptyMessage("Trending failed.");
    }
  };
  const loadRecommendations = async (startup = false) => {
    if (!onLoadRecommendations) return;
    const loadingLabel = startup ? firstRun.COLD_START_LABEL : "Loading recommendations…";
    const emptyLabel = startup
      ? firstRun.STARTUP_EMPTY_TITLE
      : "Recommendations are unavailable right now.";
    const requestId = searchRequestGateRef.current.begin();
    const isCurrent = () => mountedRef.current && searchRequestGateRef.current.isCurrent(requestId);
    setQuery("");
    setLastSearchedQuery("");
    setSearchState("loading");
    setErrorMessage(null);
    setEmptyMessage(loadingLabel);
    setOptions([]);
    setSelectedIndex(0);
    setResultSubtitle("");
    setSearchWarnings([]);
    setFocusZone("query");
    leaveCalendarSurface();

    try {
      const response = await onLoadRecommendations(isCurrent);
      if (!isCurrent()) return;

      // Cold cache: stay on the loading surface until the network refresh lands.
      // Warm cache: paint immediately, then soft-refresh in the background.
      if (response.options.length === 0 && response.revalidate) {
        setResultSubtitle(response.subtitle);
        setEmptyMessage(loadingLabel);
        const nextResponse = await response.revalidate;
        if (!isCurrent()) return;
        setOptions(nextResponse.options);
        setSelectedIndex(0);
        setResultSubtitle(nextResponse.subtitle);
        setEmptyMessage(startup ? emptyLabel : (nextResponse.emptyMessage ?? emptyLabel));
        setSearchState("ready");
        setFocusZone(firstRun.picksFocusZone(nextResponse.options.length, startup));
        return;
      }

      setOptions(response.options);
      setSelectedIndex(0);
      setResultSubtitle(response.subtitle);
      setEmptyMessage(startup ? emptyLabel : (response.emptyMessage ?? emptyLabel));
      setSearchState("ready");
      setFocusZone(firstRun.picksFocusZone(response.options.length, startup));

      if (response.revalidate) {
        void response.revalidate
          .then((nextResponse) => {
            if (!isCurrent()) return undefined;
            setOptions(nextResponse.options);
            setSelectedIndex(0);
            setResultSubtitle(nextResponse.subtitle);
            setEmptyMessage(nextResponse.emptyMessage ?? emptyLabel);
            if (!startup) setFocusZone(nextResponse.options.length > 0 ? "list" : "query");
            return undefined;
          })
          .catch(() => {
            // keep current recommendation results; background revalidation is best-effort
            return undefined;
          });
      }
    } catch (error) {
      if (!isCurrent()) return;

      setSearchState("error");
      setOptions([]);
      setSelectedIndex(0);
      setFocusZone("query");
      setErrorMessage(formatBrowseShellError(error));
      setEmptyMessage("Recommendations failed.");
    }
  };
  // Startup picks are mounted, not awaited: the field is live while they load.
  // The ref holds the first render's loader, so the effect runs once, at mount.
  const startupPicksRef = useRef(startupPicks ? loadRecommendations : null);
  useEffect(() => {
    void startupPicksRef.current?.(true);
    startupPicksRef.current = null;
  }, []);

  const closeDetails = useCallback(() => {
    detailRequestGateRef.current.invalidate();
    clearRootContentTransitionFrame();
    setDetails(null);
    const restore = focusZoneBeforeOverlayRef.current;
    focusZoneBeforeOverlayRef.current = null;
    if (restore) setFocusZone(restore);
  }, [detailRequestGateRef]);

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
  // Ink drains every available raw stdin chunk before React paints. Keep the
  // calendar's intended row in a ref so a burst like → ↓ ← ↓ ↵ never resolves
  // the row that was selected before the burst began.
  const calendarKeyboardCursorRef = useRef<CalendarKeyboardCursor<T>>({
    dayKey: null,
    optionIndex: 0,
    option: null,
  });

  useEffect(() => {
    calendarKeyboardCursorRef.current = {
      dayKey: isCalendarView ? calendarDayFilter : null,
      optionIndex: boundedSelectedIndex,
      option: isCalendarView ? (selectedOption ?? null) : null,
    };
  }, [boundedSelectedIndex, calendarDayFilter, isCalendarView, selectedOption]);

  // Preview-side work — network poster fetch + chafa/kitty render and secondary
  // detail resolution — is deferred until the selection settles. During rapid
  // ↑/↓ only the highlight (boundedSelectedIndex) moves, which is cheap; the heavy
  // per-row work must NOT fire on every intermediate row or it floods the main
  // thread and Ink's frame writes, making navigation feel blocked and dropping
  // keypresses. Calendar feels this worst: its lists are large (the "All" tab
  // aggregates everything) and every row carries a poster, so without this gate
  // the highlight appears stuck while the side panel/poster churn catches up.
  // `selectedOption` stays live for input handlers (Enter/details/follow/queue);
  // only the preview surface reads `settledOption`. The settle window (see
  // PREVIEW_SETTLE_MS) means a run of ↑/↓ presses spawns no poster subprocess
  // until navigation rests, keeping the event loop free to service keypresses.
  const settledOption = useSettledValue(selectedOption);
  // True while the highlight is ahead of the settled preview, i.e. actively
  // navigating. Used to suppress the heavy poster block from intermediate frames.
  const navigating = selectedOption !== settledOption;

  // Dwell prefetch: a row rested on ~500ms warms the catalog/provider work
  // Enter would pay, so a rested Enter resolves from warm caches. The hook is
  // timer-only — no state, no render — and aborts the in-flight warm the moment
  // the highlight moves (latest-wins). Ready-state only: idle/loading/error
  // surfaces have no launchable selection.
  useDwellPrefetch(searchState === "ready" ? selectedOption?.value : undefined, onPrefetchOption);

  const openDetails = useCallback(
    (option: BrowseShellOption<T> | undefined, card?: HomeCard) => {
      if (!option) return;
      const requestId = detailRequestGateRef.current.begin();
      setCommandMode(false);
      focusZoneBeforeOverlayRef.current = focusZone;

      const seed = buildBrowseDetailsSheetSeed(option);
      // SAFETY: options carry a SearchResult or a test double of one; every field is optional.
      const value = option.value as Partial<SearchResult> | undefined;
      const titleId = typeof value?.id === "string" ? value.id : undefined;
      const cached = titleId ? (peekTitleDetail(titleId, seed.type) ?? null) : null;
      const local = (titleId && detailsContextFor?.(titleId)) || NO_LOCAL_DETAILS;

      clearRootContentTransitionFrame();
      setDetails({
        option,
        card,
        sheet: buildDetailsSheet({ seed, detail: cached, ...local }),
        action: 0,
      });

      // Only a cold title is fetched, through the shared catalog cache.
      if (!titleId || cached) return;
      const show = (sheet: DetailsSheetModel) => {
        if (!detailRequestGateRef.current.isCurrent(requestId)) return;
        setDetails((current) => (current ? { ...current, sheet } : current));
      };
      void (async () => {
        try {
          const detail = await fetchTitleDetail(titleId, seed.type, undefined, {
            externalIds: value?.externalIds,
            isAnime: mode === "anime" || value?.isAnime === true,
          });
          show(buildDetailsSheet({ seed, detail, ...local }));
        } catch {
          show(buildDetailsFetchErrorSheet({ seed, ...local }));
        }
      })();
    },
    [mode, focusZone, detailsContextFor, detailRequestGateRef, setCommandMode],
  );

  const runMutationWithFeedback = useCallback(
    (
      operation: () => Promise<string | void> | string | void,
      successMessage: string,
      failurePrefix: string,
      doneKind?: KannaDoneKind,
    ) => {
      void runBrowseMutation(operation).then((result) => {
        flashActionFeedback(
          result.ok
            ? (result.note ??
                (doneKind ? kannaDoneText(doneKind, companionMode()) : undefined) ??
                successMessage)
            : `${failurePrefix}: ${result.message}`,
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

  const handleLocalAction = (action: ShellAction): boolean => {
    if (action === "filters") {
      // Never hijack — SearchPhase owns guided facets (idle + with results).
      return false;
    }
    if (action === "narrow-results") {
      const decision = decideBrowseFilterAction({
        action: "narrow-results",
        searchState,
        optionCount: options.length,
        isCalendarView,
      });
      if (decision.kind === "open-narrow") {
        setFilterModeOpen(true);
        setCommandMode(false);
        setCommandInput("");
        setHighlightedCommandIndex(0);
        setFocusZone("filter");
      }
      return true;
    }
    if (action === "trending") {
      setCommandMode(false);
      setCommandInput("");
      setHighlightedCommandIndex(0);
      void loadDiscovery();
      return true;
    }
    if (action === "recommendation") {
      setCommandMode(false);
      setCommandInput("");
      setHighlightedCommandIndex(0);
      void loadRecommendations();
      return true;
    }
    return false;
  };

  const listFocused = isBrowseListFocused(focusZone);
  const resultFilterFocused = isBrowseFilterFocused(focusZone);

  const queryDirty = isQueryDirty({
    queryDraft: query,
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
  const pointerActive = !rootContentSuspended && !details && !commandMode && !viewport.tooSmall;
  const priorPointerSelection = useRef<{ index: number; value: T } | null>(null);
  useEffect(() => {
    const prior = priorPointerSelection.current;
    if (
      !pointerActive ||
      !listFocused ||
      prior?.index !== boundedSelectedIndex ||
      prior.value !== displayOptions[boundedSelectedIndex]?.value
    )
      priorPointerSelection.current = null;
  }, [pointerActive, listFocused, boundedSelectedIndex, displayOptions]);
  const scrollResults = (direction: "up" | "down") => {
    priorPointerSelection.current = null;
    dispatchFocusZone({ type: "focus-list" });
    setSelectedIndex((current) =>
      Math.max(0, Math.min(displayOptions.length - 1, current + (direction === "up" ? -1 : 1))),
    );
  };
  /** A row the pointer is on; the next click there plays it. */
  const pointAtRow = (index: number) => {
    const option = displayOptions[index];
    if (!option) return;
    priorPointerSelection.current = { index, value: option.value };
    dispatchFocusZone({ type: "focus-list" });
    setSelectedIndex(index);
  };
  useMouseRegion(
    resultsMouseRef,
    "browse:results",
    {
      onWheel: scrollResults,
    },
    { active: pointerActive && !isCalendarView && displayOptions.length > 0 },
  );

  // ── Home ─────────────────────────────────────────────────────────────────
  // An empty search box with nothing loaded. Its cards come from local reads,
  // so it is complete before the network has been asked for anything.
  const [homeOpenedAt] = useState(() => Date.now());
  const shelves = useMemo(
    () =>
      buildHomeShelves(activeIdleContext, {
        offline: offlineMode.active,
        nowMs: homeOpenedAt,
      }),
    [activeIdleContext, offlineMode.active, homeOpenedAt],
  );
  const homeAt = clampHomePosition(shelves, homePosition);
  const onHome =
    !isCalendarView && options.length === 0 && searchState === "idle" && query.length === 0;
  /** Nothing watched, saved or queued yet: Home is a place to type. */
  const opening = onHome && shelves.length === 0 && idleContextStatus !== "loading";
  const openArtwork = useOpenArtwork(mode, { wanted: opening && !offlineMode.active });
  const homeCard = onHome ? shelves[homeAt.shelf]?.cards[homeAt.card] : undefined;
  const homeOption = useMemo(
    // SAFETY: a home card is a catalog title; Browse only ever holds SearchResult rows beside it.
    () => (homeCard ? (homeCardOption(homeCard) as BrowseShellOption<T> | undefined) : undefined),
    [homeCard],
  );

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
        if (command === "playlist-add") return Boolean(onQueueSelected);
        return true;
      }),
    [
      offlineCommands,
      focusOption,
      onWatchlistSelected,
      onFavoriteSelected,
      onFollowSelected,
      onQueueSelected,
    ],
  );

  useLayoutEffect(() => {
    commandsRef.current = commands;
  });

  const runHomeCard = (card: HomeCard) => {
    if (card.run.kind === "title") {
      onTitlePick?.(card.run.entry);
      return;
    }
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
        const card = details?.card ?? (onHome ? homeCard : undefined);
        onResolve("menu", card?.id === "continue" ? undefined : value);
        return true;
      }
      case "download":
        onResolve("download", value);
        return true;
      case "playlist-add":
        if (!onQueueSelected) return false;
        runMutationWithFeedback(
          () => onQueueSelected(value),
          `Added ${name} to Up Next`,
          "Could not queue",
          "queued",
        );
        return true;
      case "bookmark":
        if (!onWatchlistSelected) return false;
        runMutationWithFeedback(
          () => onWatchlistSelected(value),
          `Saved ${name}`,
          "Could not save",
        );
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
          `Updated favourites for ${name}`,
          "Could not update favourites",
        );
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

  const detailActions = details
    ? detailsActions(details.sheet, {
        play: true,
        watchlist: Boolean(onWatchlistSelected),
        queue: Boolean(onQueueSelected),
        download: true,
        trailer: Boolean(onPlayTrailer),
        page: Boolean(onOpenLink),
      })
    : [];
  const runDetailsAction = (action: DetailsAction | undefined) => {
    if (!details || !action) return;
    switch (action.id) {
      case "play":
        if (details.card) runHomeCard(details.card);
        else onSubmit(details.option.value);
        return;
      case "watchlist":
        runRowCommand("bookmark", details.option);
        return;
      case "queue":
        runRowCommand("playlist-add", details.option);
        return;
      case "download":
        runRowCommand("download", details.option);
        return;
      case "trailer":
        if (details.sheet.trailerUrl) onPlayTrailer?.(details.sheet.trailerUrl);
        return;
      case "page": {
        const link = details.sheet.links.items[0];
        if (link) onOpenLink?.(link.url);
      }
    }
  };

  // Local narrow mode only earns space on long result sets. Ctrl+F opens it;
  // /filters opens guided facets via SearchPhase.
  const showResultFilterBar =
    searchState === "ready" &&
    options.length >= MIN_RESULTS_FOR_LOCAL_FILTER &&
    !isCalendarView &&
    !viewport.ultraCompact &&
    (filterModeOpen || resultFilter.length > 0);

  // ── Type-ahead suggestion band ───────────────────────────────────────────
  // Anchored under the query field: local rows score instantly, the fast
  // catalog lane answers after a debounce, and stale responses can never
  // overwrite a newer keystroke (request gate + abort in the hook).
  const suggestionBandVisible = shouldShowSuggestionBand({
    query,
    submittedQuery: lastSearchedQuery,
    commandMode,
    calendarView: isCalendarView,
    ultraCompact: viewport.ultraCompact,
    overlayActive: details !== null,
    searching: searchState === "loading",
    dismissedForQuery: suggestionDismissedQuery,
  });

  useEffect(() => {
    if (suggestionBandVisible) void refreshSearchHistory(mode);
  }, [suggestionBandVisible, mode]);

  const { suggestions: catalogSuggestions, pending: suggestionsPending } = useSearchSuggestions<T>({
    query,
    enabled: suggestionBandVisible,
    scopeKey: `${mode}:${provider}`,
    onSuggest,
    debounceMs: resolveSuggestionDebounceMs(suggestionDebounceMs),
  });

  const localSuggestionCorpus = useMemo<readonly SearchSuggestion<T>[]>(() => {
    if (!suggestionBandVisible) return [];
    const history = getSearchHistory(mode).map((entry, index): SearchSuggestion<T> => ({
      id: `history:${index}:${entry}`,
      title: entry,
      source: "query-history",
      commitQuery: entry,
      // History order IS recency — index 0 is the freshest search.
      recencyMs: -index,
    }));
    try {
      return [...history, ...(loadLocalSuggestions?.() ?? [])];
    } catch {
      return history;
    }
    // The corpus is a snapshot per band-open, not per keystroke — re-reading
    // SQLite on every character is wasted work the scorer never sees.
    // oxlint-disable-next-line react/memo-dependencies, react-hooks/exhaustive-deps -- the corpus is a snapshot per band-open; historyRevision refreshes it
  }, [suggestionBandVisible, loadLocalSuggestions, historyRevision, mode]);

  const suggestionBandModel = useMemo(
    () =>
      buildSuggestionBand<T>({
        query,
        local: localSuggestionCorpus,
        remote: catalogSuggestions,
        remotePending: suggestionsPending,
      }),
    [query, localSuggestionCorpus, catalogSuggestions, suggestionsPending],
  );

  const boundedSuggestionIndex =
    suggestionIndex < 0
      ? -1
      : Math.min(suggestionIndex, Math.max(0, suggestionBandModel.items.length - 1));

  const suggestionGhost = useMemo(() => {
    if (!suggestionBandVisible) return undefined;
    const top = suggestionBandModel.items[0]?.suggestion;
    if (!top) return undefined;
    const suffix = ghostCompletionSuffix(query, top.title);
    if (!suffix) return undefined;
    return { suffix, full: top.commitQuery ?? top.title };
  }, [suggestionBandVisible, suggestionBandModel, query]);

  const commitSuggestion = useCallback(
    (entry: ScoredSuggestion<T>) => {
      const suggestion = entry.suggestion;
      setSuggestionIndex(-1);
      if (suggestion.value !== undefined) {
        // Title row — identical to Enter on the matching results-list row.
        onSubmit(suggestion.value);
        return;
      }
      const nextQuery = suggestion.commitQuery ?? suggestion.title;
      setQuery(nextQuery);
      setHistoryIndex(-1);
      void runSearch(nextQuery);
    },
    [onSubmit, runSearch, setQuery],
  );

  // Never strand focus on a list that has emptied — hand focus back to query.
  // Calendar is the exception: it has no search box, and an empty day (←/→ onto
  // a date with no releases) must NOT dump focus into the invisible `query`
  // zone. If it does, the next ↑/↓ after landing on a populated day is burned
  // on focus-only and feels like a dropped keypress during fast navigation.
  useEffect(() => {
    if (displayOptions.length === 0 && isBrowseListFocused(focusZone)) {
      if (isCalendarView) return;
      setFocusZone((current) =>
        browseFocusZoneReducer(
          current,
          { type: "results-became-empty" },
          focusZoneContextRef.current,
        ),
      );
    }
  }, [displayOptions.length, focusZone, isCalendarView]);

  // Calendar owns the keyboard: there is no search box to focus, so `query` is a
  // dead zone where the first arrow key only flips an invisible focus state and
  // appears to do nothing. Whenever the schedule is showing rows, force `list`
  // focus so ↑/↓ navigate on the first press and re-entering from a closed
  // details overlay (which sets `query`) never strands navigation again.
  useEffect(() => {
    if (isCalendarView && displayOptions.length > 0 && !isBrowseListFocused(focusZone)) {
      setFocusZone("list");
    }
  }, [isCalendarView, displayOptions.length, focusZone]);

  // Keep AppHeader destination in sync with the live browse surface (trending /
  // recommendations / surprise / search) — ink-shell reads this store.
  useEffect(() => {
    setBrowseDestinationLabel(
      resolveBrowseDestinationLabel({
        isCalendar: isCalendarView,
        query,
        resultSubtitle,
        emptyMessage,
        hasResults: options.length > 0,
        searchState,
      }),
    );
  }, [emptyMessage, isCalendarView, options.length, query, resultSubtitle, searchState]);

  const calendarCursor = useCalendarCursor({
    cursorRef: calendarKeyboardCursorRef,
    dayFilter: calendarDayFilter,
    days: calendarDays,
    optionsForDay: calendarOptionsForDay,
    setDayFilter: setCalendarDayFilter,
    setTypeTab: calendar.setTypeTab,
    setSelectedIndex,
    focusList: () => setFocusZone("list"),
    submit: (option) => {
      if (searchState === "ready") onSubmit(option.value);
    },
  });
  const { moveDay: moveCalendarDayFromInput, moveRow: moveCalendarRowFromInput } = calendarCursor;

  useEffect(() => {
    const primaryData = buildDetailsPanelDataFromBrowseOption(settledOption);
    setCompanionDetails(primaryData);
    let cancelled = false;
    void (async () => {
      await Bun.sleep(32);
      if (cancelled) return;
      const secondary = resolveBrowseDetailsSecondary(settledOption, { providerName: provider });
      setCompanionDetails((current) => ({
        ...current,
        primary: primaryData.primary,
        secondary,
      }));
    })();
    return () => {
      cancelled = true;
    };
  }, [provider, settledOption]);

  const { compact, minColumns, minRows } = viewport;
  const plain = plainModeEnabled();
  const calendarSurface =
    isCalendarView ||
    resultSubtitle.toLowerCase().includes("schedule") ||
    emptyMessage.toLowerCase().includes("schedule");
  const onStage = !calendarSurface || details !== null;
  useStageMounted(onStage && !rootContentSuspended && viewport.breakpoint !== "blocked");
  // Short terminals: collapse schedule chrome margins so the list keeps its rows.
  const denseChrome = viewport.rows < 28;
  const emptyMoment = (kind: "empty" | "error" | "no-results") =>
    momentForBrowseEmpty({
      kind,
      hasArtwork: kind === "empty" && backdrop,
      cramped: denseChrome,
      mode: companionMode(),
    });
  const denseInput = viewport.breakpoint === "narrow";
  const wideBrowse = viewport.breakpoint === "wide";
  const margin = plain ? 0 : stageMargin(viewport.columns);
  const stageWidth = Math.max(24, viewport.columns - 2 - margin * 2);
  // The root keeps one notice row and one blank row above the surface.
  const stageRows = viewport.rows - 2;
  const innerWidth = calendarSurface ? Math.max(24, viewport.columns - 8) : stageWidth;
  const previewWidth = wideBrowse ? Math.max(28, Math.floor(innerWidth * 0.3)) : innerWidth;
  const showCompanion =
    calendarSurface && wideBrowse && !commandMode && Boolean(selectedOption) && listFocused;
  const listWidth = wideBrowse ? Math.max(48, innerWidth - previewWidth - 4) : innerWidth;
  const rowWidth = Math.max(20, listWidth - 4);
  const companionBesideList = !plain && showCompanion;

  const backdrop = !viewport.zen && supportsStageBackdrop();
  const splitResults = !viewport.zen && stageWidth >= 72;
  const shownOption = details?.option ?? (onHome ? homeOption : settledOption);
  // SAFETY: options carry a SearchResult or a test double of one; every field is optional.
  const shownValue = shownOption?.value as Partial<SearchResult> | undefined;
  const stageArtwork = useStageArtwork(
    backdrop && onStage && shownOption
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
  const sidePosterRows =
    calendarSurface && !details ? PREVIEW_POSTER_ROWS : stageRows >= 30 ? 14 : 10;
  const sidePosterUrl =
    onHome && !details ? undefined : (shownOption?.previewImageUrl ?? undefined);
  const showSidePoster =
    Boolean(sidePosterUrl) &&
    (calendarSurface && !details ? showCompanion : !backdrop && splitResults);
  const {
    poster,
    posterState: posterPreviewState,
    spinner: posterSpinner,
  } = usePosterPreview(sidePosterUrl, {
    rows: sidePosterRows,
    cols: Math.round(sidePosterRows * 1.4),
    enabled: showSidePoster,
    // `settledOption` already absorbs the rapid-navigation burst, so the poster
    // hook only needs a tiny guard rather than re-debouncing on top of it.
    debounceMs: 16,
    variant: "detail",
    placementSlot: "browse-preview",
  });
  const mappedPosterState = mapPosterPreviewState({
    hasPosterPath: Boolean(settledOption?.previewImageUrl),
    poster,
    posterState: posterPreviewState,
    spinner: posterSpinner,
  });
  // Neighbor prefetch: warm the rows around the live highlight so settling on
  // an adjacent row lands on cached source bytes (memory or disk lane) instead
  // of paying fetch + re-encode per scroll step. Keyed on the live highlight,
  // not the settled one, so the cache is warm *before* the settle window ends.
  useEffect(() => {
    if (displayOptions.length === 0) return;
    prefetchPosterSources(
      displayOptions.map((option) => option.previewImageUrl),
      boundedSelectedIndex,
      { cols: Math.max(14, Math.min(20, previewWidth - 6)), variant: "detail" },
    );
  }, [displayOptions, boundedSelectedIndex, previewWidth]);
  const previewRailModel = buildCalendarPreviewRailModel(
    settledOption as BrowseShellOption<SearchResult> | undefined,
    mappedPosterState,
  );
  const showPreviewRail =
    showCompanion &&
    viewport.previewRail &&
    shouldRenderPreviewRail({ columns: viewport.columns, hasModel: previewRailModel !== null });
  const resultStatus = browseResultStatusLine({
    resultSubtitle,
    resultFilter,
    displayCount: displayOptions.length,
    totalCount: options.length,
  });
  const calendarRouteLoadingModel = buildCalendarLoadingState(calendarRouteKind === "retrying");
  const calendarEmptyModeLabel =
    calendarTypeTab === "All" ? "calendar" : calendarTypeTab.toLowerCase();
  const suggestionMaxRows = Math.max(5, Math.min(10, viewport.rows - 14));
  const suggestionRows = suggestionBandVisible
    ? getSuggestionBandRowCount(suggestionBandModel, suggestionMaxRows)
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
  const maxVisible = calendarSurface
    ? getBrowseListMaxVisible(
        viewport.rows,
        getBrowseChromeRows({
          hasResultSubtitle: !denseInput && Boolean(resultStatus.primary),
          hasFilterBar: false,
          hasFilterBadges: false,
          hasCalendarChrome: calendarRouteKind !== "error" && calendarDays.length > 0,
          hasContextStrip: false,
          hasQueryDirtyHint: false,
          commandMode,
          denseInput,
        }),
        ROOT_CHROME_ROWS,
        TRANSIENT_ROW_SLOTS,
        denseInput ? "dense" : "normal",
      )
    : Math.max(1, Math.floor((stageBodyRows - 1) / resultRowHeight(stageBodyRows)));
  // The card follows the selected row at once; enriched details arrive when the
  // selection settles. Rendering only the settled data flashed "No selection"
  // over a row that was plainly selected.
  const companionView =
    settledOption === selectedOption
      ? companionDetails
      : buildDetailsPanelDataFromBrowseOption(selectedOption);
  const windowStart = getWindowStart(boundedSelectedIndex, displayOptions.length, maxVisible);
  const windowEnd = Math.min(windowStart + maxVisible, displayOptions.length);
  const visibleOptions = displayOptions.slice(windowStart, windowEnd);

  // Calendar rows inject section headers (For You / day bands) that cost extra
  // rendered lines, so the schedule windows by rendered LINES, not option count —
  // otherwise headers push rows past the viewport and into the footer.
  //
  // Memoized deliberately: building the rows runs an O(n log n) chronological sort
  // (Date.parse per comparison) plus per-row day-header/week-tag/isNew work across
  // the WHOLE schedule. Without this it reran on every render — including every ↑/↓
  // keystroke (setSelectedIndex) — and Ink renders synchronously on the main thread,
  // so that work blocked keypress handling and made calendar nav feel laggy / drop
  // arrows. Selection is intentionally NOT a dependency: navigation only re-slices the
  // window + flips the `selected` flag below, both cheap.
  const lastCalendarVisitAt = settings?.lastCalendarVisitAt ?? 0;
  const calendarRenderRows = useMemo(
    () =>
      isCalendarView
        ? buildCalendarRenderRows(
            displayOptions as readonly BrowseShellOption<import("@/domain/types").SearchResult>[],
            0,
            displayOptions.length,
            calendarNow,
            calendarDayFilter,
            false,
            lastCalendarVisitAt,
          )
        : [],
    [isCalendarView, displayOptions, calendarNow, calendarDayFilter, lastCalendarVisitAt],
  );
  // Minimal-scroll windowing: remember where the window started last render so
  // arrow presses move the highlight through a stable window instead of
  // re-anchoring (which slid the whole list and re-rendered every row).
  const calendarWindowStartRef = useRef(0);
  const calendarWindow = windowCalendarRowsByLines(
    calendarRenderRows,
    boundedSelectedIndex,
    maxVisible,
    calendarWindowStartRef.current,
  );
  useLayoutEffect(() => {
    focusZoneContextRef.current = {
      hasResults: displayOptions.length > 0,
      hasFilterBar: showResultFilterBar,
    };
    calendarWindowStartRef.current = calendarWindow.start;
  });
  const visibleCalendarRows = calendarRenderRows.slice(calendarWindow.start, calendarWindow.end);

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
      setCommandMode(false);
      setCommandInput("");
      setHighlightedCommandIndex(0);
      onTitlePick?.(row.match.entry);
    }
    if (row?.kind === "search" && !row.disabledReason) {
      setCommandMode(false);
      setCommandInput("");
      setHighlightedCommandIndex(0);
      if (details) closeDetails();
      setQuery(row.query);
      void runSearch(row.query);
    }
  }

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
  /** The calendar moves its cursor ahead of React during a burst of arrows. */
  const calendarTarget = () => calendarKeyboardCursorRef.current.option ?? selectedOption;

  useInput((input, key) => {
    priorPointerSelection.current = null;
    if (rootContentSuspended) return;
    recordKeystroke("browse", key.upArrow ? "up" : key.downArrow ? "down" : input);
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

    // The calendar error state advertises `r`; it must work while the surface
    // has no rows, which is exactly when the list hotkeys below do nothing.
    if (calendarRouteKind === "error" && input.toLowerCase() === "r") {
      calendarRouteState.retry();
      return;
    }

    if (input === "z" && key.ctrl) {
      onUndo?.();
      return;
    }

    if (details) {
      if (key.escape) {
        closeDetails();
        return;
      }
      if (key.return) {
        runDetailsAction(detailActions[details.action]);
        return;
      }
      if (key.leftArrow || key.rightArrow || key.tab) {
        const step = key.leftArrow || (key.tab && key.shift) ? -1 : 1;
        const count = Math.max(1, detailActions.length);
        setDetails({ ...details, action: (details.action + step + count) % count });
        return;
      }
      if (isTypedCharacter(input, key) && input !== " ") {
        closeDetails();
        startTyping(input);
      }
      return;
    }

    // Letters search from anywhere. The search box takes them itself while it
    // has focus; from a list they start a new search.
    if (listFocused && isTypedCharacter(input, key)) {
      if (input === " " && typedBeforePaint.current === "") {
        openDetails(isCalendarView ? calendarTarget() : focusOption);
        return;
      }
      startTyping(input);
      return;
    }
    if (listFocused && (key.backspace || key.delete) && query.length > 0) {
      setFocusZone("query");
      updateQuery(query.slice(0, -1));
      return;
    }

    // ── Suggestion band ──────────────────────────────────────────────────────
    // Sits between the query field and the results zone: ↓ enters it, ↑ at the
    // top row exits back to plain typing, ↓ at the bottom row falls through to
    // the normal results/idle/history path below. Esc dismisses the band for
    // the current draft before the usual ladder resumes. Because this only runs
    // in the query zone, the field's own Enter→submit below still owns a plain
    // Enter — the band only swallows it when a row is highlighted.
    if (suggestionBandVisible && isBrowseQueryFocused(focusZone)) {
      const highlightedSuggestion =
        boundedSuggestionIndex >= 0 ? suggestionBandModel.items[boundedSuggestionIndex] : undefined;

      if (key.escape) {
        setSuggestionDismissedQuery(query);
        setSuggestionIndex(-1);
        return;
      }
      // Tab accepts the ghost completion at end-of-line (→ is handled through
      // the field's ignoreInput). Otherwise Tab keeps toggling modes.
      if (key.tab && !key.shift && suggestionGhost && queryCursorRef.current >= query.length) {
        setQuery(suggestionGhost.full);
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
      if (key.downArrow && suggestionBandModel.items.length > 0) {
        if (boundedSuggestionIndex < suggestionBandModel.items.length - 1) {
          setSuggestionIndex(boundedSuggestionIndex + 1);
          return;
        }
        // Bottom edge: leave the band and let the normal ↓ path continue
        // (results → arrow-down, empty → idle rows / query history).
        setSuggestionIndex(-1);
      }
      if (key.upArrow && boundedSuggestionIndex >= 0) {
        setSuggestionIndex(boundedSuggestionIndex - 1);
        return;
      }
    }

    if ((input === "f" && key.ctrl) || input === "\x06") {
      handleLocalAction("narrow-results");
      return;
    }

    // ── Results-zone bindings (list focused = non-text state) ──
    // Plain Enter plays the highlighted row; these never fire while the query
    // field is focused, so typing in search is never hijacked.
    const inputSelectedOption = isCalendarView ? calendarTarget() : selectedOption;
    if (listFocused && key.return && !key.shift && inputSelectedOption && searchState === "ready") {
      if (isCalendarView) {
        if (shouldOpenCalendarDetailsInsteadOfPlay(inputSelectedOption, calendarNow)) {
          openDetails(inputSelectedOption);
          return;
        }
      }
      onSubmit(inputSelectedOption.value);
      return;
    }

    // Ctrl+O reaches details from the search box too, where → moves the caret.
    if (
      (input === "o" && key.ctrl) ||
      input === "\x0f" ||
      (key.return && key.shift) ||
      (listFocused && !isCalendarView && key.rightArrow)
    ) {
      openDetails(isCalendarView ? calendarTarget() : focusOption, onHome ? homeCard : undefined);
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

    // Calendar: Tab / Shift+Tab cycle the type tabs (All · Anime · TV · Movies ·
    // Tracked). Mode toggle is unavailable while browsing the schedule.
    if (isCalendarView && !commandMode && key.tab) {
      // Cycle type tabs (All · Anime · TV · Movies · Tracked). The hook also clears
      // the day filter, since the new tab has a different day strip.
      cycleCalendarType(key.shift ? -1 : 1);
      setSelectedIndex(0);
      return;
    }

    if (key.tab) {
      // Tab forward, Shift+Tab back — the same pairing the calendar type tabs
      // use, so a three-mode cycle never has to be walked the long way round.
      onResolve(key.shift ? "toggle-mode-reverse" : "toggle-mode");
      return;
    }

    // Calendar remains date-scoped: arrows move only between available dates.
    if (isCalendarView && calendarDays.length > 0 && key.leftArrow) {
      moveCalendarDayFromInput(-1);
      return;
    }
    if (isCalendarView && calendarDays.length > 0 && key.rightArrow) {
      moveCalendarDayFromInput(1);
      return;
    }
    if (key.escape) {
      if (isCalendarView) {
        clearResults();
        return;
      }

      const escLayer = nextBrowseEscFilterLayer({
        searchLoading: searchState === "loading",
        narrowOpenOrFocused: resultFilterFocused || filterModeOpen,
        resultFilterNonEmpty: resultFilter.length > 0,
        structuredChipCount: structuredFilterChips.length,
        queryNonEmpty: query.trim().length > 0,
      });

      if (escLayer === "loading") {
        // Invalidate the request gate so the late resolve lands stale and is
        // dropped, then return to the idle surface rather than closing out.
        searchRequestGateRef.current.invalidate();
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
        const plainQuery = stripStructuredFiltersFromQuery(query);
        setQuery(plainQuery);
        if (
          shouldResearchAfterFilterChange({ searchState, lastSearchedQuery, nextQuery: plainQuery })
        ) {
          void runSearch(plainQuery);
        }
        dispatchFocusZone({ type: "focus-query" });
        return;
      }

      if (options.length > 0 || searchState !== "idle") {
        clearResults();
        updateQuery("");
        return;
      }

      if (escLayer === "query") {
        updateQuery("");
        return;
      }

      onCancel();
      return;
    }

    if (onHome && queryRef.current.length === 0) {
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
      if (isCalendarView) {
        moveCalendarRowFromInput(1);
        return;
      }
      if (!listFocused) {
        dispatchFocusZone({ type: "arrow-down" });
        return;
      }
      // Closed loop: the last row wraps to the first instead of dropping back
      // into the search box. Bouncing to the query zone here made row 0
      // unreachable going down whenever the remembered row was the last one.
      setSelectedIndex((current) => {
        const max = displayOptions.length - 1;
        const bounded = Math.min(Math.max(0, current), max);
        return bounded >= max ? 0 : bounded + 1;
      });
      return;
    }

    if (key.upArrow && displayOptions.length > 0) {
      if (isCalendarView) {
        moveCalendarRowFromInput(-1);
        return;
      }
      // Both arrows out of the search box mean the same thing: resume the list
      // where it was left. (↑ used to jump to the last row; with the list
      // wrapping that is simply one ↑ from row 0.)
      if (!listFocused) {
        dispatchFocusZone({ type: "arrow-up" });
        return;
      }
      setSelectedIndex((current) => {
        const max = displayOptions.length - 1;
        const bounded = Math.min(Math.max(0, current), max);
        return bounded <= 0 ? max : bounded - 1;
      });
      return;
    }

    if (key.upArrow && options.length === 0) {
      const history = getSearchHistory(mode);
      if (history.length === 0) return;
      const nextIndex = historyIndex + 1;
      if (nextIndex >= history.length) return;
      if (historyIndex === -1) setDraftQuery(query);
      setHistoryIndex(nextIndex);
      setQuery(history[nextIndex] ?? "");
      return;
    }

    if (key.downArrow && options.length === 0) {
      if (historyIndex <= 0) {
        setHistoryIndex(-1);
        setQuery(draftQuery);
        return;
      }
      const history = getSearchHistory(mode);
      const nextIndex = historyIndex - 1;
      setHistoryIndex(nextIndex);
      setQuery(history[nextIndex] ?? "");
      return;
    }
  });

  const suggesting = suggestionRows > 0;
  const noMatch =
    searchState === "ready" && displayOptions.length === 0 && lastSearchedQuery.length > 0;
  const stage: BrowseStage = details
    ? {
        kind: "details",
        action: detailActions[details.action]?.label,
        choices: detailActions.length,
      }
    : calendarSurface
      ? {
          kind: "calendar",
          failed: calendarRouteKind === "error" || searchState === "error",
          rows: displayOptions.length > 0,
        }
      : resultFilterFocused
        ? { kind: "narrow" }
        : onHome
          ? opening
            ? { kind: "open" }
            : { kind: "home", verb: homeCard?.verb, details: homeOption !== undefined }
          : searchState === "loading"
            ? { kind: "loading" }
            : listFocused
              ? { kind: "results" }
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
        message="Resize terminal to browse results"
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
      maxVisible={
        onStage
          ? Math.max(3, Math.min(18, stageRows - 12))
          : getBrowseCommandPaletteMaxVisible(viewport.rows, false, false)
      }
      width={innerWidth}
    />
  ) : null;
  const feedback = actionFeedback ? (
    <Text color={palette.ok}>{plain ? actionFeedback : `✓ ${actionFeedback}`}</Text>
  ) : null;
  const keyRow = commandMode ? null : (
    <StageKeyRow
      keys={browseStageKeys(stage, mode)}
      width={innerWidth}
      active={!rootContentSuspended}
    />
  );

  if (!onStage) {
    return (
      <Box flexDirection="column" flexGrow={1}>
        <Box flexDirection="column" flexGrow={1}>
          {calendarRouteKind !== "error" && calendarDays.length > 0 ? (
            <Box flexDirection="column">
              <CalendarTypeTabs
                activeTab={calendarTypeTab}
                compact={compact}
                maxWidth={listWidth}
                dense={denseChrome}
                onSelect={pointerActive ? calendarCursor.selectType : undefined}
              />
              <CalendarDayStrip
                days={calendarDays}
                selectedDayKey={calendarDayFilter}
                narrow={viewport.breakpoint === "narrow"}
                maxWidth={listWidth}
                dense={denseChrome}
                onSelect={pointerActive ? calendarCursor.selectDay : undefined}
              />
              {calendarNotice(resultSubtitle) ? (
                <Text color={palette.muted}>
                  {truncateLine(calendarNotice(resultSubtitle), listWidth)}
                </Text>
              ) : null}
            </Box>
          ) : null}
          {calendarRoutePending ? (
            <Box marginTop={2} flexGrow={1} flexDirection="column">
              <SakuraLoader
                label={calendarRouteLoadingModel.title}
                sublabel={calendarRouteLoadingModel.detail}
                active={!rootContentSuspended}
              />
            </Box>
          ) : calendarRouteState.state.kind === "error" ? (
            <CalendarScheduleStatus
              model={buildCalendarErrorState(calendarRouteState.state.message)}
              width={Math.min(innerWidth, 72)}
            />
          ) : displayOptions.length > 0 ? (
            <Box
              flexDirection={companionBesideList ? "row" : "column"}
              marginTop={1}
              justifyContent="space-between"
              flexGrow={1}
            >
              <Box flexDirection="column" width={companionBesideList ? listWidth : undefined}>
                {plain ? (
                  <Text color={palette.muted}>
                    {`Schedule, ${boundedSelectedIndex + 1} of ${displayOptions.length}`}
                  </Text>
                ) : null}
                {calendarWindow.start > 0 ? (
                  <Text color={palette.muted}>{plain ? "More above" : "  ▲"}</Text>
                ) : null}
                {visibleCalendarRows.map((row) => {
                  const selected = row.optionIndex === boundedSelectedIndex;
                  return (
                    <CalendarScheduleRow
                      key={`${row.option.label}-${row.optionIndex}-${row.timeLabel}`}
                      option={row.option}
                      selected={selected}
                      rowWidth={rowWidth}
                      timeLabel={row.timeLabel}
                      episodeCode={row.episodeCode}
                      statusLabel={row.statusLabel}
                      statusColor={row.statusColor}
                      statusDim={row.statusDim}
                      statusGlyph={row.statusGlyph}
                      showDayHeader={row.showDayHeader}
                      dayHeaderLabel={row.dayHeaderLabel}
                      weekTag={row.weekTag}
                      showForYouHeader={false}
                      showForYouHeaderOnce={row.showForYouHeaderOnce}
                      isNew={row.isNew}
                      tracked={row.tracked}
                      optionIndex={row.optionIndex}
                      pointer={pointerActive ? calendarCursor : undefined}
                    />
                  );
                })}
                {calendarWindow.end < calendarRenderRows.length ? (
                  <Text color={palette.muted}>{plain ? "More below" : "  ▼"}</Text>
                ) : null}
              </Box>
              {/* Companion pane */}
              {showCompanion ? (
                <Box
                  // Stable key: a selection-derived key here force-UNMOUNTED and
                  // remounted the whole preview pane (PreviewRail + poster + details)
                  // on every ↑/↓, synchronously on the keypress path — a primary
                  // cause of calendar nav feeling like it "registers late". The pane
                  // is now reconciled (cheap, memoized) and the poster hook clears
                  // stale images on fetch, so no remount is needed for correctness.
                  key="browse-companion"
                  marginLeft={companionBesideList ? 2 : 0}
                  marginTop={companionBesideList ? 0 : 1}
                  flexDirection="column"
                  width={previewWidth}
                >
                  {showPreviewRail && previewRailModel ? (
                    <PreviewRail
                      model={previewRailModel}
                      width={previewWidth}
                      // While navigating, suppress framebuffer-heavy text and sixel.
                      // Sixel is out-of-band, but unlike Kitty it has no independent
                      // delete command; unmounting hands its stale rectangle back to
                      // the overlay manager immediately. reserveRows keeps the slot
                      // stable while the settled poster replaces it.
                      poster={
                        navigating && suppressPosterWhileNavigating(poster) ? undefined : poster
                      }
                      reserveRows={PREVIEW_POSTER_ROWS}
                    />
                  ) : (
                    <DetailsSheetUI
                      data={companionView}
                      lines={buildDetailsSheetLines(selectedOption, companionView.secondary)}
                      width={previewWidth}
                      scrollIndex={0}
                      maxVisibleLines={viewport.breakpoint === "wide" ? 14 : 10}
                    />
                  )}
                </Box>
              ) : null}
            </Box>
          ) : searchState === "error" && errorMessage ? (
            <CalendarScheduleStatus
              model={buildCalendarErrorState(errorMessage)}
              width={Math.min(innerWidth, 72)}
            />
          ) : (
            <CalendarScheduleStatus
              model={
                searchState === "loading"
                  ? buildCalendarLoadingState()
                  : buildCalendarEmptyState(
                      calendarEmptyModeLabel,
                      options.length === 0 ? emptyMessage : undefined,
                    )
              }
              width={Math.min(innerWidth, 72)}
            />
          )}
        </Box>
        {palettePanel}
        {feedback}
        {keyRow}
      </Box>
    );
  }

  const sidePoster =
    !showSidePoster || (navigating && suppressPosterWhileNavigating(poster)) ? undefined : poster;
  const lanes = (
    <Box marginTop={stageRows >= 20 ? 1 : 0} justifyContent="space-between" flexShrink={0}>
      <StageTabs
        tabs={LANES}
        selected={mode}
        active={pointerActive}
        onSelect={(lane) => {
          const picked = LANES.find((candidate) => candidate.id === lane);
          if (picked && picked.id !== mode) onResolve(`${picked.id}-mode`);
        }}
      />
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
  ) : details ? (
    <StageDetails
      sheet={details.sheet}
      actions={detailActions}
      selected={details.action}
      width={stageWidth}
      rows={stageRows - 3}
      poster={sidePoster}
      active={!rootContentSuspended}
      onRun={(index) => {
        setDetails({ ...details, action: index });
        runDetailsAction(detailActions[index]);
      }}
    />
  ) : onHome ? (
    <>
      <StageHome
        shelves={shelves}
        position={homeAt}
        width={stageWidth}
        rows={stageRows - 5}
        posters={homePosters}
        online={!offlineMode.active}
        active={pointerActive}
        onSelect={setHomePosition}
        onRun={runHomeCard}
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
        poster={sidePoster}
        synopsis={settledOption?.previewBody}
        active={pointerActive}
        isFavorite={isFavorite}
        onWheel={scrollResults}
        onRowHover={(index) => {
          if (index === boundedSelectedIndex && listFocused) return;
          pointAtRow(index);
        }}
        onRowClick={(index) => {
          const option = displayOptions[index];
          const prior = priorPointerSelection.current;
          if (!option) return;
          if (listFocused && prior?.index === index && prior.value === option.value) {
            priorPointerSelection.current = null;
            if (searchState === "ready") onSubmit(option.value);
            return;
          }
          pointAtRow(index);
        }}
      />
    </Box>
  ) : searchState === "error" ? (
    <Box flexDirection="column">
      <Text bold color={palette.text}>
        Search failed
      </Text>
      <Text color={palette.dangerText}>
        {sanitizeTerminalText(errorMessage ?? "Something went wrong while loading results.")}
      </Text>
      <CompanionHost moment={emptyMoment("error")} rows={3} marginTop={1} />
    </Box>
  ) : searchState === "ready" ? (
    <Box flexDirection="column">
      <Text bold color={palette.text}>
        {noMatch
          ? firstRun.noResultsTitle(sanitizeTerminalText(lastSearchedQuery), mode)
          : emptyMessage}
      </Text>
      <Text color={palette.muted}>
        {/* The message names the cause when we know one: an outage is not a typo. */}
        {noMatch
          ? emptyMessage && emptyMessage !== UNKNOWN_CAUSE
            ? emptyMessage
            : "Try fewer words."
          : (firstRun.browseEmptyDetail(emptyMessage) ?? "")}
      </Text>
      <CompanionHost moment={emptyMoment("no-results")} rows={4} marginTop={1} />
    </Box>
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
            active={pointerActive}
            flexShrink={0}
            flexDirection="column"
            onClick={() => dispatchFocusZone({ type: "focus-query" })}
          >
            <InputField
              line
              label="Search"
              value={query}
              onChange={updateQuery}
              onSubmit={handleQuerySubmit}
              placeholder={plainPlaceholder(
                offlineMode.active
                  ? "Search downloads"
                  : opening
                    ? OPEN_EXAMPLES[mode]
                    : placeholder,
              )}
              focus={!commandMode && !details && !resultFilterFocused && !listFocused}
              ghostSuffix={suggestionGhost?.suffix}
              cursorRef={queryCursorRef}
              maxWidth={stageWidth - 16}
              onRedraw={clearShellScreen}
              ignoreInput={(input, key) => {
                if (commandModeRef.current || (input.startsWith("/") && !key.ctrl && !key.meta)) {
                  return true;
                }
                // Space opens details on home; a search never starts with one.
                if (input === " " && queryRef.current.length === 0) return true;
                if (
                  /^[1-9]$/.test(input) &&
                  query.length === 0 &&
                  structuredFilterChips.length > 0
                ) {
                  const chip = structuredFilterChips[Number(input) - 1];
                  if (chip) {
                    clearStructuredFilterChip(chip.key);
                  }
                  return true;
                }
                if (key.backspace && query.length === 0 && structuredFilterChips.length > 0) {
                  const lastKey = getLastFilterStateKey(
                    parseBrowseFilterQuery(query).filters.state,
                  );
                  if (lastKey) {
                    clearStructuredFilterChip(lastKey);
                  }
                  return true;
                }
                // Ink fires every useInput — nothing stops propagation between
                // this field and the shell handler. While a band row is
                // highlighted the parent owns Enter; the field must not also
                // submit the raw draft as a second, competing search.
                if (key.return && suggestionBandVisible && boundedSuggestionIndex >= 0) {
                  return true;
                }
                // Band open: → at end-of-line accepts the ghost completion
                // instead of the editor's no-op cursor move. (Tab is reserved
                // by the parent handler, which owns the mode toggle.)
                if (key.rightArrow && suggestionGhost && queryCursorRef.current >= query.length) {
                  setQuery(suggestionGhost.full);
                  return true;
                }
                return false;
              }}
            />
          </MouseTarget>
          <Text color={offlineMode.active ? palette.warn : palette.muted}>
            {offlineMode.active
              ? "Offline"
              : onHome && !opening
                ? (LANES.find((lane) => lane.id === mode)?.label ?? "")
                : ""}
          </Text>
        </Box>
      )}
      {commandMode || details ? null : (
        <>
          {suggesting ? (
            <SearchSuggestionBand
              model={suggestionBandModel}
              maxRows={suggestionMaxRows}
              selectedIndex={boundedSuggestionIndex}
              width={stageWidth}
            />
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
              onRedraw={clearShellScreen}
            />
          ) : null}
          {chipsShown ? (
            <Text color={palette.muted} wrap="truncate">
              {structuredFilterChips.map((chip, index) => (
                <Text key={`${chip.key}-${chip.label}`} color={palette.accentSoft}>
                  {`${index < 9 ? `${index + 1} ` : ""}${sanitizeTerminalText(chip.label)}   `}
                </Text>
              ))}
              Esc clears filters
            </Text>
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
