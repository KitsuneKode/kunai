import { useLineEditor } from "@/app-shell/line-editor";
import { forceCloseRootContent, getRootContentSession } from "@/app-shell/root-content-state";
import type { Container } from "@/container";
import { spokenSeasonEpisode } from "@/domain/media/spoken-episode";
import type { LocalTitleMatch } from "@/domain/palette/local-title-index";
import { toggleFavoriteSource } from "@/domain/playback/source-name";
import {
  encodeTrackSelection,
  type TrackCapability,
  type TrackCapabilitySection,
} from "@/domain/playback/track-capabilities";
import {
  providerMetadataMatchesLane,
  providerPickerLanesForTitle,
  providerPriorityForLane,
} from "@/domain/provider-lane";
import { resolveTitleLaneEligibility } from "@/domain/provider-lane-contract";
import { rankFuzzyMatches } from "@/domain/session/fuzzy-match";
import { type SessionState } from "@/domain/session/SessionState";
import { countLabel, truncateLine } from "@/domain/text-display";
import type { SearchResult } from "@/domain/types";
import { buildUiDiagnosticEvent } from "@/services/diagnostics/diagnostic-event-helpers";
import { collectLocalTitleEntries } from "@/services/palette/collect-local-titles";
import { Box, Text, useInput } from "ink";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { cancelAllRootOverlays, cancelRootOverlay } from "./cancel-root-overlay";
import { resolveCommandContext, resolveCommands } from "./commands";
import { diagnosticsVisibleRows } from "./diagnostics-dashboard-model";
import { toggleEpisodeWatched, withMarks } from "./episode-picker-mark";
import { isUndoKey } from "./keybinding-runtime";
import { useOfflineMode } from "./offline-mode-context";
import {
  findDiagnosticsSpanIdNearScroll,
  HELP_SCOPE_LABELS,
} from "./root-overlay-history-projections";
import { sanitizeTerminalText } from "./shell-text";

/** The ContextStrip line drawn above the panel, inside the content area. */
const DIAGNOSTICS_CONTEXT_STRIP_ROWS = 1;

/**
 * The actions this surface actually routes — palette Enter resolves nav
 * commands inline and runs workflow actions through `runRootWorkflowSafely`.
 * The guide derives its "runs here" tag from this exact set, so a row can
 * never advertise Enter on a command the surface would drop.
 */
const GUIDE_RUNNABLE_HERE: ReadonlySet<string> = new Set<string>([
  ...ROOT_OVERLAY_NAV_COMMANDS,
  ...PALETTE_WORKFLOW_ACTIONS,
]);

/** Commands the search/browse surface lists — the guide's "→ search" tag. */
const GUIDE_SEARCH_SURFACE: ReadonlySet<string> = new Set<string>(SEARCH_BROWSE_COMMAND_IDS);

import { buildDiagnosticsPanelInput, buildDiagnosticsSpanModel } from "./diagnostics-panel-source";
import {
  resolveDiagnosticsExpandedSpanIds,
  toggleDiagnosticsSpanExpanded,
} from "./diagnostics-panel.model";
import { PALETTE_WORKFLOW_ACTIONS } from "./dispatch-palette-command";
import { resolveEscStack, type EscLayer } from "./esc-stack";
import {
  buildGuideRows,
  GUIDE_COMMAND_IDS,
  GUIDE_SURFACE_NOTE,
  type GuideRow,
} from "./guide-model";
import { GuideShell } from "./guide-shell";
import { HelpShell } from "./help-shell";
import { routeOverlayInput } from "./input-router";
import { helpSectionsForScope } from "./keybindings";
import {
  getOverlayContentViewport,
  getOverlayHostChromeRows,
  getOverlayListMaxVisible,
  resolveOverlayPanelKind,
} from "./layout-policy";
import { type PanelOverlayState } from "./lists/list-overlay-state";
import { isOverlayCancelActive, shouldHandleOverlayEscape } from "./overlay-input-safety";
import { OverlayLayoutProvider, type OverlayLayoutValue } from "./overlay-layout-context";
import { type BrowseOverlay, OverlayPanel } from "./overlay-panel";
import { providerPickerFooter, providerPickerSources } from "./overlay-provider-picker";
import { pickPaletteTitle } from "./palette-title-launch";
import {
  buildAboutPanelLines,
  buildDiagnosticsPanelLines,
  buildHelpPanelLines,
  buildProviderPickerOptions,
  sortProvidersByConfigPriority,
} from "./panel-data";
import { plainTimerAllowed } from "./plain-mode";
import { resolveRootOverlayCommand, ROOT_OVERLAY_NAV_COMMANDS } from "./root-overlay-commands";
import {
  buildRootGenericPickerOptions,
  getRootOverlayInitialIndex,
  getRootOverlaySubtitle,
  getRootOverlayTitle,
  isRootChoiceOverlay,
  isRootMediaPickerOverlay,
} from "./root-overlay-model";
import { createRootPickerActions } from "./root-overlay-taps";
import { resolveHelpScope } from "./root-shell-state";
import { SEARCH_BROWSE_COMMAND_IDS } from "./search-browse-command-ids";
import { EPISODE_PICKER_SWITCH_SEASON } from "./session-picker";
import { SettingsShell } from "./settings/SettingsShell";
import { useShellInput } from "./shell-command-input";
import {
  CommandPalette,
  PalettePointerContext,
  PaletteTitleMatchesProvider,
} from "./shell-command-ui";
import { ContextStrip, ShellFooter, ViewportResizeGate } from "./shell-primitives";
import { palette } from "./shell-theme";
import { pickerArtwork, pickerKeys, StagePicker } from "./stage/stage-picker";
import {
  moveInTracks,
  openTracks,
  trackRows,
  tracksMoveFor,
  type TracksNavState,
} from "./tracks-panel-nav";
import { TracksPanelShell } from "./tracks-panel-shell";
import type { BrowseShellResult, FooterAction, ShellAction } from "./types";
import { toShellAction } from "./types";
import { useShellDimensions } from "./use-viewport-policy";

export { buildHelpTabRows, HELP_TABS, helpTabRows, HelpShell } from "./help-shell";

/** Stable empty favorites reference for non-tracks overlays (keeps effect deps referentially stable). */
const EMPTY_TRACKS_FAVORITES: readonly string[] = [];

function wrapOverlayLayout(
  layout: OverlayLayoutValue,
  node: ReactNode,
  titleMatches: readonly LocalTitleMatch[],
) {
  return (
    <OverlayLayoutProvider value={layout}>
      <PaletteTitleMatchesProvider matches={titleMatches}>
        <ViewportResizeGate kind="picker" message="Resize terminal to use this panel">
          {node}
        </ViewportResizeGate>
      </PaletteTitleMatchesProvider>
    </OverlayLayoutProvider>
  );
}

export function RootOverlayShell({
  overlay,
  state,
  container,
  onRedraw,
}: {
  overlay: PanelOverlayState;
  state: SessionState;
  container: Container;
  onRedraw: () => void;
}) {
  const { cols, rows } = useShellDimensions();
  const overlayInitialIndex = getRootOverlayInitialIndex(overlay);
  const rawConfig = container.config.getRaw();
  const providerOptions = useMemo(() => {
    if (overlay.type !== "provider_picker") return [];
    // Dual-lane: a linked title (e.g. anime with a TMDB id) can also use the
    // other lane's providers; the resolve adapter maps kind/episode.
    const pickerLanes = providerPickerLanesForTitle(
      overlay.lane,
      state.currentTitle ? resolveTitleLaneEligibility(state.currentTitle) : null,
    );
    return buildProviderPickerOptions({
      providers: sortProvidersByConfigPriority({
        providers: container.providerRegistry
          .getAll()
          .map((p) => p.metadata)
          .filter((metadata) =>
            pickerLanes.some((lane) => providerMetadataMatchesLane(metadata, lane)),
          ),
        priority: providerPriorityForLane(rawConfig, overlay.lane),
      }),
      currentProvider: overlay.currentProvider,
      previewImageUrl: state.currentTitle?.posterUrl,
      ...providerPickerSources(container, state.currentTitle?.id, cols),
      isCrossLane: (metadata) => !providerMetadataMatchesLane(metadata, overlay.lane),
    });
  }, [overlay, container, rawConfig, state.currentTitle, cols]);
  const providerInitialIndex =
    overlay.type === "provider_picker"
      ? Math.max(
          0,
          providerOptions.findIndex((option) => option.value === overlay.currentProvider),
        )
      : 0;
  const [scrollIndex, setScrollIndex] = useState(0);
  /** null = use newest-span-expanded defaults from the view model */
  const [diagnosticsExpandedSpanIds, setDiagnosticsExpandedSpanIds] =
    useState<ReadonlySet<string> | null>(null);
  const [filterQuery, setFilterQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(() =>
    overlay.type === "provider_picker" ? providerInitialIndex : overlayInitialIndex,
  );
  const [tracksNav, setTracksNav] = useState<TracksNavState>(() =>
    overlay.type === "tracks_panel"
      ? openTracks(overlay.groups, overlay.favorites, overlay.initialSection)
      : { sectionIndex: 0, optionIndex: 0 },
  );
  const [tracksFavorites, setTracksFavorites] = useState<readonly string[]>(
    overlay.type === "tracks_panel" ? overlay.favorites : EMPTY_TRACKS_FAVORITES,
  );
  const [tracksFrozenUntil, setTracksFrozenUntil] = useState(0);
  const tracksPanelGroups = overlay.type === "tracks_panel" ? overlay.groups : null;
  useEffect(() => {
    if (!tracksPanelGroups) return;
    setTracksFrozenUntil(Date.now() + 300);
    setTracksNav((prev) => {
      const group = tracksPanelGroups[prev.sectionIndex];
      const maxIndex = (group?.rows.length ?? 1) - 1;
      if (prev.optionIndex > maxIndex && maxIndex >= 0) return { ...prev, optionIndex: maxIndex };
      return prev;
    });
  }, [tracksPanelGroups]);
  const pickerFilterQuery = isRootMediaPickerOverlay(overlay)
    ? (overlay.filterQuery ?? "")
    : filterQuery;
  const pickerSelectedIndex = isRootMediaPickerOverlay(overlay)
    ? (overlay.selectedIndex ??
      (overlay.type === "episode_picker" || overlay.type === "season_picker"
        ? overlay.initialIndex
        : 0) ??
      0)
    : selectedIndex;
  const filterEditor = useLineEditor({
    value: pickerFilterQuery,
    onChange: (nextValue) => {
      if (isRootMediaPickerOverlay(overlay)) {
        if (!overlay.id) return;
        container.stateManager.dispatch({
          type: "UPDATE_PICKER_FILTER",
          id: overlay.id,
          filterQuery: nextValue,
        });
        return;
      }
      setFilterQuery(nextValue);
      setSelectedIndex(0);
    },
    onRedraw,
  });
  const [overlayStatus, setOverlayStatusState] = useState<string | null>(null);
  // Status lines can embed provider/history titles — sanitize at entry so every
  // producer stays escape-safe without each call site remembering to.
  const setOverlayStatus = useCallback((message: string | null) => {
    setOverlayStatusState(message === null ? null : sanitizeTerminalText(message));
  }, []);
  const [overlayClosePending, setOverlayClosePending] = useState(false);
  const subscribeDiagnostics = useCallback(
    (listener: () => void) => container.diagnosticsService.subscribe(listener),
    [container.diagnosticsService],
  );
  const getDiagnosticsRevision = useCallback(
    () => container.diagnosticsService.getRevision(),
    [container.diagnosticsService],
  );
  const diagnosticsRevision = useSyncExternalStore(
    subscribeDiagnostics,
    getDiagnosticsRevision,
    getDiagnosticsRevision,
  );
  useEffect(() => {
    if (overlay.type === "diagnostics") {
      setDiagnosticsExpandedSpanIds(null);
      setScrollIndex(0);
    }
  }, [overlay.type]);
  const trackGroups = overlay.type === "tracks_panel" ? overlay.groups : [];
  const offlineMode = useOfflineMode();
  const commands = resolveCommandContext(state, "rootOverlay", { offline: offlineMode.active });
  // Diagnostics lines are memoized on service revision so arrow-key scrolling
  // never rebuilds the span model / insight on every keystroke.
  const diagnosticsLines = useMemo(() => {
    void diagnosticsRevision;
    if (overlay.type !== "diagnostics") return [];
    return buildDiagnosticsPanelLines(
      buildDiagnosticsPanelInput(container, {
        expandedSpanIds: diagnosticsExpandedSpanIds,
      }),
    );
    // oxlint-disable-next-line react/memo-dependencies -- diagnosticsRevision rebuilds the lines when the diagnostics service changes
  }, [container, diagnosticsExpandedSpanIds, diagnosticsRevision, overlay.type]);
  const lines =
    overlay.type === "help"
      ? buildHelpPanelLines()
      : overlay.type === "about"
        ? buildAboutPanelLines({
            config: container.config.getRaw(),
            state,
            capabilitySnapshot: container.capabilitySnapshot,
          })
        : overlay.type === "diagnostics"
          ? diagnosticsLines
          : [];
  const [episodeMarks, setEpisodeMarks] = useState<ReadonlyMap<string, boolean>>(new Map());
  const genericPickerOptions = useMemo(
    () =>
      overlay.type === "season_picker" ||
      overlay.type === "episode_picker" ||
      overlay.type === "subtitle_picker" ||
      overlay.type === "recommendation_picker"
        ? buildRootGenericPickerOptions(overlay)
        : [],
    [overlay],
  );
  const filteredProviderOptions = useMemo(
    () =>
      rankFuzzyMatches(providerOptions, filterQuery, (option) => [
        { value: option.label, weight: 0 },
        { value: option.detail, weight: 8 },
      ]),
    [providerOptions, filterQuery],
  );
  const filteredGenericPickerOptions = useMemo(
    () =>
      rankFuzzyMatches(
        withMarks(genericPickerOptions, episodeMarks),
        pickerFilterQuery,
        (option) => [
          { value: option.label, weight: 0 },
          { value: option.detail, weight: 8 },
          { value: option.badge, weight: 12 },
        ],
      ),
    [genericPickerOptions, episodeMarks, pickerFilterQuery],
  );
  const title = getRootOverlayTitle(overlay, state);
  const subtitle = getRootOverlaySubtitle({
    overlay,
    state,
    settingsDraft: null,
    config: container.config.getRaw(),
    settingsError: null,
  });
  const effectiveSubtitle =
    (overlay.type === "tracks_panel" || overlay.type === "diagnostics") && overlayStatus
      ? overlayStatus
      : subtitle;
  // The provider picker owns its whole footer: its keys as chips, its state as the text line.
  const providerFooter =
    overlay.type === "provider_picker"
      ? providerPickerFooter(filteredProviderOptions, selectedIndex, filterQuery, cols)
      : null;
  const footerActions: readonly FooterAction[] = providerFooter?.actions ?? [
    ...(overlay.type === "diagnostics"
      ? ([{ key: "e", label: "export bundle", primary: true }] satisfies readonly FooterAction[])
      : []),
    { key: "/", label: "commands", action: "command-mode" },
    { key: "esc", label: "close", action: "quit" },
  ];
  const resolveOverlayPaletteAction = (action: ShellAction) =>
    resolveRootOverlayCommand({ action, overlay, state, container });
  const {
    commandMode,
    commandInput,
    commandCursor,
    highlightedIndex,
    titleMatches,
    palettePointer,
  } = useShellInput({
    footerActions,
    commands,
    // Settings owns `/` as search. Leaving it enabled opened the palette and
    // the settings filter on the same keystroke. Closing the palette then
    // left a phantom search.
    disabled: overlay.type === "settings",
    escapeAction: null,
    localTitles: () => collectLocalTitleEntries(container),
    onTitlePick: (entry) => pickPaletteTitle(container, entry),
    onResolve: resolveOverlayPaletteAction,
  });
  const wrapWithLayout = (node: ReactNode) =>
    wrapOverlayLayout(
      overlayLayout,
      <PalettePointerContext.Provider value={palettePointer}>
        {node}
      </PalettePointerContext.Provider>,
      titleMatches,
    );

  const overlayPanelKind = resolveOverlayPanelKind(overlay.type);
  const overlayHostChromeRows = getOverlayHostChromeRows({
    commandMode,
    dedicatedShell: false,
  });
  const overlayLayout = useMemo((): OverlayLayoutValue => {
    const viewport = getOverlayContentViewport({
      terminalRows: rows,
      terminalCols: cols,
      overlayChromeRows: overlayHostChromeRows,
      commandMode,
    });
    const listMaxVisible = getOverlayListMaxVisible({
      terminalRows: rows,
      terminalCols: cols,
      overlayChromeRows: overlayHostChromeRows,
      panelKind: overlayPanelKind,
      commandMode,
    });
    return {
      contentRows: viewport.contentRows,
      contentColumns: viewport.contentColumns,
      chromeRows: viewport.chromeRows,
      listMaxVisible,
    };
  }, [cols, rows, commandMode, overlayHostChromeRows, overlayPanelKind]);
  // Diagnostics is a dashboard, not a picker. `listMaxVisible` is a list-picker
  // budget, and inheriting it made the panel scroll inside a small box while
  // most of the terminal sat empty.
  const maxLines =
    overlay.type === "diagnostics"
      ? diagnosticsVisibleRows({
          // `contentRows` already excludes root chrome and the footer. The one
          // row still to account for is the ContextStrip drawn above the panel.
          contentRows: overlayLayout.contentRows,
          chromeRows: DIAGNOSTICS_CONTEXT_STRIP_ROWS,
          // Section headings are ordinary lines in the panel array, so they are
          // already inside this budget and must not be reserved twice.
          sectionCount: 0,
        })
      : overlayLayout.listMaxVisible;
  useEffect(() => {
    if (!overlayStatus || !plainTimerAllowed("decorative")) return undefined;
    const timer = setTimeout(() => setOverlayStatus(null), 2500);
    return () => clearTimeout(timer);
  }, [overlayStatus, setOverlayStatus]);

  const activateTrack = (row: TrackCapability, pointer = false) => {
    if (overlay.type !== "tracks_panel" || (!pointer && Date.now() < tracksFrozenUntil)) return;
    if (!row.enabled) {
      setOverlayStatus(
        row.reason ?? (row.selected ? "Already on this stream" : "This option cannot be switched"),
      );
      return;
    }
    container.stateManager.dispatch({
      type: "RESOLVE_PICKER",
      id: overlay.id,
      value: encodeTrackSelection(row.section, row.value),
    });
  };
  const selectTrackOption = (section: TrackCapabilitySection, value: string) => {
    const sectionIndex = trackGroups.findIndex((group) => group.section === section);
    const listed = trackRows(trackGroups[sectionIndex], tracksFavorites);
    const optionIndex = listed.findIndex((candidate) => candidate.value === value);
    const row = listed[optionIndex];
    if (!row) return;
    if (sectionIndex === tracksNav.sectionIndex && optionIndex === tracksNav.optionIndex) {
      activateTrack(row, true);
    } else setTracksNav({ sectionIndex, optionIndex });
  };

  const pickerActions = createRootPickerActions({
    container,
    overlay,
    commandMode,
    pickerSelectedIndex,
    providerOptions: filteredProviderOptions,
    mediaPickerOptions: filteredGenericPickerOptions,
    setSelectedIndex,
  });
  useInput((input, key) => {
    if (commandMode || overlay.type === "settings") return;

    const cancelActive = isOverlayCancelActive({
      overlay,
      pickerFilterQuery,
    });

    if ((input === "c" && key.ctrl) || input === "\x03") {
      setOverlayClosePending(false);
    } else if (overlayClosePending) {
      setOverlayClosePending(false);
    }

    const overlayRoute = routeOverlayInput(input, key, {
      commandPaletteOpen: false,
      modalOpen: true,
      overlayOpen: true,
      textInputFocused: !cancelActive,
    });
    if (overlayRoute.command === "help" && input === "?" && !key.ctrl && !key.meta) {
      // `?` is the global help toggle. The keybinding registry declares it
      // global but only ShellFrame wired it before — every root overlay
      // (history, settings, notifications, pickers) was missing it. Help has
      // its own `?` close handler; for non-help overlays we open it here.
      if (overlay.type === "help") {
        container.stateManager.dispatch({ type: "CLOSE_TOP_OVERLAY" });
        return;
      }
      container.stateManager.dispatch({
        type: "OPEN_OVERLAY",
        overlay: { type: "help" },
      });
      return;
    }
    if (overlay.type === "tracks_panel") {
      if (key.escape) {
        container.stateManager.dispatch({ type: "CLOSE_TOP_OVERLAY" });
        container.stateManager.dispatch({ type: "CANCEL_PICKER", id: overlay.id });
        return;
      }
      const move = tracksMoveFor(input, key);
      if (move) {
        setTracksNav((nav) => moveInTracks(nav, move, trackGroups, tracksFavorites));
        return;
      }
      const group = trackGroups[tracksNav.sectionIndex];
      const row = trackRows(group, tracksFavorites)[tracksNav.optionIndex];
      if (!row) return;
      if (input === "f" && row.section === "source") {
        const next = toggleFavoriteSource(tracksFavorites, row.label);
        setTracksFavorites(next);
        // update() is memory-only; without the save() the favourite is gone at
        // next launch and the panel only appears to remember it.
        void container.config
          .update({ favoriteSources: next })
          .then(() => container.config.save())
          .catch(() => undefined);
        // The row moves to its new place, and the cursor goes with it.
        const optionIndex = trackRows(group, next).findIndex(({ value }) => value === row.value);
        setTracksNav((nav) => ({ ...nav, optionIndex: Math.max(0, optionIndex) }));
        return;
      }
      if (key.return) activateTrack(row);
      return;
    }
    if (key.escape) {
      const escLayers: EscLayer[] = [];
      const escapeFilterQuery = isRootMediaPickerOverlay(overlay)
        ? (overlay.filterQuery ?? "")
        : filterQuery;
      escLayers.push({
        kind: "filter",
        query: escapeFilterQuery,
        focused: false,
      });
      if (isRootMediaPickerOverlay(overlay)) {
        escLayers.push({ kind: "picker" });
      }
      escLayers.push({ kind: "overlay" });
      const backAction = resolveEscStack(escLayers, {
        cancelActive: shouldHandleOverlayEscape({
          overlay,
          pickerFilterQuery,
        }),
      });

      if (backAction === "clear-filter") {
        if (isRootMediaPickerOverlay(overlay) && overlay.id) {
          container.stateManager.dispatch({
            type: "UPDATE_PICKER_FILTER",
            id: overlay.id,
            filterQuery: "",
          });
        } else {
          setFilterQuery("");
          setSelectedIndex(0);
        }
        return;
      }

      if (backAction === "cancel-picker") {
        if (isRootMediaPickerOverlay(overlay) && overlay.id) {
          container.stateManager.dispatch({ type: "CANCEL_PICKER", id: overlay.id });
          return;
        }
      }

      if (backAction === "defer-to-surface" || backAction === "no-op") return;

      cancelRootOverlay(overlay, container.stateManager);
      return;
    }
    if (key.return) {
      if (overlay.type === "provider_picker") {
        pickerActions.activateProviderOption(selectedIndex);
        return;
      } else if (
        overlay.type === "season_picker" ||
        overlay.type === "episode_picker" ||
        overlay.type === "subtitle_picker" ||
        overlay.type === "recommendation_picker"
      ) {
        pickerActions.activateMediaPickerOption(pickerSelectedIndex);
        return;
      }
      if (overlay.type === "guide") return;
      container.stateManager.dispatch({ type: "CLOSE_TOP_OVERLAY" });
      return;
    }
    if (overlay.type === "diagnostics" && input === " ") {
      const targetSpanId = findDiagnosticsSpanIdNearScroll(lines, scrollIndex);
      if (!targetSpanId) return;
      const model = buildDiagnosticsSpanModel(
        buildDiagnosticsPanelInput(container, {
          expandedSpanIds: diagnosticsExpandedSpanIds,
        }).recentEvents,
      );
      const current = resolveDiagnosticsExpandedSpanIds(model, diagnosticsExpandedSpanIds);
      setDiagnosticsExpandedSpanIds(toggleDiagnosticsSpanExpanded(current, targetSpanId));
      return;
    }
    if (
      overlay.type === "diagnostics" &&
      (input === "e" || input === "E") &&
      !key.ctrl &&
      !key.meta
    ) {
      void (async () => {
        try {
          const { exportLocalSupportBundle, buildSupportBundleExportDiagnosticContext } =
            await import("@/app-shell/export-local-support-bundle");
          const written = await exportLocalSupportBundle(container);
          setOverlayStatus(`Support bundle written: ${written.path}`);
          container.diagnosticsService.record(
            buildUiDiagnosticEvent({
              operation: "export-diagnostics",
              status: "succeeded",
              severity: "healthy",
              recommendedAction: "none",
              message: `Diagnostics exported to ${written.fileName}`,
              context: buildSupportBundleExportDiagnosticContext(written.fileName),
            }),
          );
        } catch (error) {
          setOverlayStatus(
            `Support bundle export failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      })();
      return;
    }
    if (key.upArrow || key.downArrow) {
      if (isRootChoiceOverlay(overlay)) {
        if (isRootMediaPickerOverlay(overlay) && overlay.id) {
          container.stateManager.dispatch({
            type: "MOVE_PICKER_SELECTION",
            id: overlay.id,
            delta: key.upArrow ? -1 : 1,
          });
          return;
        }
        const optionCount =
          overlay.type === "provider_picker"
            ? filteredProviderOptions.length
            : filteredGenericPickerOptions.length;
        if (optionCount > 0) {
          setSelectedIndex((current) =>
            key.upArrow ? (current - 1 + optionCount) % optionCount : (current + 1) % optionCount,
          );
        }
      } else {
        if (key.upArrow) {
          setScrollIndex((current) => Math.max(0, current - 1));
        } else {
          setScrollIndex((current) => Math.min(Math.max(lines.length - maxLines, 0), current + 1));
        }
      }
      return;
    }
    if (isRootChoiceOverlay(overlay)) {
      if (overlay.type === "episode_picker" && overlay.id) {
        // A space before any letter finds nothing, so it is free to mark.
        const value = filteredGenericPickerOptions[pickerSelectedIndex]?.value;
        if (input === " " && pickerFilterQuery === "" && value) {
          const watched = toggleEpisodeWatched(container, value, overlay.season);
          if (watched !== null) setEpisodeMarks((marks) => new Map(marks).set(value, watched));
          return;
        }
        if (key.tab && overlay.canSwitchSeason) {
          container.stateManager.dispatch({
            type: "RESOLVE_PICKER",
            id: overlay.id,
            value: EPISODE_PICKER_SWITCH_SEASON,
          });
          return;
        }
      }
      // With nothing to undo, the key still reaches the filter as text.
      if (isUndoKey(input, key) && container.sessionUndo?.hasLiveUndo()) {
        container.sessionUndo?.undoLatest();
        return;
      }
      if (filterEditor.handleInput(input, key)) return;
    }
  });

  const overlayPanel: BrowseOverlay =
    overlay.type === "provider_picker"
      ? {
          type: "provider",
          title,
          subtitle: effectiveSubtitle,
          options: filteredProviderOptions,
          filterQuery,
          selectedIndex: Math.min(selectedIndex, Math.max(filteredProviderOptions.length - 1, 0)),
          busy: false,
        }
      : overlay.type === "help" || overlay.type === "about" || overlay.type === "diagnostics"
        ? {
            type: overlay.type,
            title,
            subtitle: effectiveSubtitle,
            lines,
            scrollIndex,
          }
        : {
            type: "help",
            title: "Help",
            subtitle: "Global commands, editing, filtering, and shell behavior",
            lines: buildHelpPanelLines(),
            scrollIndex: 0,
          };

  if (isRootMediaPickerOverlay(overlay)) {
    const picked = filteredGenericPickerOptions[pickerSelectedIndex];
    return wrapWithLayout(
      <Box flexDirection="column" flexGrow={1}>
        <StagePicker
          kind={overlay.type}
          title={state.currentTitle?.name ?? title}
          season={
            overlay.type === "episode_picker" && state.mode !== "anime" ? overlay.season : undefined
          }
          artwork={pickerArtwork(state)}
          online={!offlineMode.active}
          options={filteredGenericPickerOptions}
          total={genericPickerOptions.length}
          emptyMessage={overlay.emptyMessage}
          selectedIndex={Math.min(
            pickerSelectedIndex,
            Math.max(filteredGenericPickerOptions.length - 1, 0),
          )}
          filter={pickerFilterQuery}
          keys={pickerKeys({
            kind: overlay.type,
            filtering: pickerFilterQuery !== "",
            hasRows: filteredGenericPickerOptions.length > 0,
            canSwitchSeason: overlay.type === "episode_picker" && overlay.canSwitchSeason === true,
            canMark: overlay.type === "episode_picker" && state.currentTitle !== null,
            watched: picked?.tone === "success",
          })}
          columns={cols}
          rows={rows}
          covered={commandMode}
          taps={pickerActions.taps}
        />
        {commandMode ? (
          <CommandPalette
            input={commandInput}
            cursor={commandCursor}
            commands={commands}
            highlightedIndex={highlightedIndex}
          />
        ) : null}
      </Box>,
    );
  }

  if (overlay.type === "settings") {
    return wrapWithLayout(
      <Box flexDirection="column" flexGrow={1}>
        {overlayStatus ? (
          <Text color={palette.textDim}>
            {truncateLine(overlayStatus, overlayLayout.contentColumns)}
          </Text>
        ) : null}
        <SettingsShell
          container={container}
          width={overlayLayout.contentColumns}
          maxRows={Math.max(1, maxLines - (overlayStatus ? 1 : 0))}
          commandMode={commandMode}
          initialSectionId={overlay.initialSectionId}
          onClose={() => container.stateManager.dispatch({ type: "CLOSE_TOP_OVERLAY" })}
          onStatus={setOverlayStatus}
          onRedraw={onRedraw}
          hideChromeTitle
        />
        {commandMode ? (
          <CommandPalette
            input={commandInput}
            cursor={commandCursor}
            commands={commands}
            highlightedIndex={highlightedIndex}
          />
        ) : null}
      </Box>,
    );
  }

  if (overlay.type === "help") {
    const helpScope = resolveHelpScope(state);
    const scopeSections = helpSectionsForScope(helpScope);
    // Merge the slash commands that are actually live on this surface so the
    // overlay documents both chords and `/commands` in one reference.
    const commandItems = commands
      .filter((command) => command.enabled)
      .map((command) => ({
        keys: `/${command.aliases[0] ?? command.label.toLowerCase()}`,
        label: command.description || command.label,
      }));
    const helpScopeSections =
      commandItems.length > 0
        ? [...scopeSections, { group: "Commands", items: commandItems }]
        : scopeSections;
    return wrapWithLayout(
      <HelpShell
        sections={helpScopeSections}
        scopeLabel={HELP_SCOPE_LABELS[helpScope]}
        commandMode={commandMode}
        commandInput={commandInput}
        commandCursor={commandCursor}
        commands={commands}
        highlightedIndex={highlightedIndex}
        footerActions={footerActions}
        onClose={() => container.stateManager.dispatch({ type: "CLOSE_TOP_OVERLAY" })}
      />,
    );
  }

  if (overlay.type === "guide") {
    const guideSections = buildGuideRows({
      commands: resolveCommands(state, GUIDE_COMMAND_IDS),
      runnableHere: GUIDE_RUNNABLE_HERE,
      searchSurface: GUIDE_SEARCH_SURFACE,
    });
    const activateGuideRow = (row: GuideRow) => {
      // Disabled rows carry the palette's own refusal reason — say why instead
      // of running a command the palette would have blocked.
      if (!row.enabled) {
        setOverlayStatus(row.reason ?? `${row.invocation} is unavailable right now`);
        return;
      }
      const action = toShellAction(row.command);
      if (row.surface === "run") {
        resolveOverlayPaletteAction(action);
        return;
      }
      // A search-surface command rides the same {type:"action"} result a
      // browse-palette Enter produces — deliver it only while a browse
      // session is actually mounted underneath the overlay stack.
      if (row.surface === "search" && getRootContentSession()?.kind === "browse") {
        cancelAllRootOverlays(state.activeModals, container.stateManager);
        forceCloseRootContent<BrowseShellResult<SearchResult>>({ type: "action", action });
        return;
      }
      // The note rides the guide's own subtitle line — playbackNote only
      // renders on playback surfaces, so it would be invisible here.
      setOverlayStatus(`${row.invocation} ${GUIDE_SURFACE_NOTE[row.surface]}`);
    };
    return wrapOverlayLayout(
      overlayLayout,
      <GuideShell
        sections={guideSections}
        // Row budget for the scrollable list: the panel chrome (title, hint,
        // footer) plus an optional status note line all draw above it.
        maxRows={Math.max(4, overlayLayout.contentRows - (overlayStatus ? 8 : 7))}
        commandMode={commandMode}
        commandInput={commandInput}
        commandCursor={commandCursor}
        commands={commands}
        highlightedIndex={highlightedIndex}
        footerActions={footerActions}
        statusNote={overlayStatus}
        onActivate={activateGuideRow}
      />,
      titleMatches,
    );
  }

  if (overlay.type === "tracks_panel") {
    return wrapWithLayout(
      <Box flexDirection="column" flexGrow={1}>
        <TracksPanelShell
          title={state.currentTitle?.name ?? "Now playing"}
          line={
            state.currentTitle?.type === "series" && state.currentEpisode
              ? spokenSeasonEpisode(state.currentEpisode.season, state.currentEpisode.episode)
              : undefined
          }
          status={overlayStatus ?? undefined}
          groups={trackGroups}
          nav={tracksNav}
          favorites={tracksFavorites}
          artwork={pickerArtwork(state)}
          online={!offlineMode.active}
          columns={cols}
          rows={rows}
          covered={commandMode}
          pointer={
            commandMode
              ? undefined
              : {
                  section: (section) =>
                    setTracksNav(openTracks(trackGroups, tracksFavorites, section)),
                  option: selectTrackOption,
                  move: (move) =>
                    setTracksNav((nav) => moveInTracks(nav, move, trackGroups, tracksFavorites)),
                }
          }
        />
        {commandMode ? (
          <CommandPalette
            input={commandInput}
            cursor={commandCursor}
            commands={commands}
            highlightedIndex={highlightedIndex}
          />
        ) : null}
      </Box>,
    );
  }

  return wrapWithLayout(
    <Box flexDirection="column" flexGrow={1}>
      <ContextStrip
        items={
          // Header pill already owns the overlay name (Settings/Diagnostics/…).
          // Strip only the secondary progress / count so we don't re-title.
          overlay.type === "diagnostics"
            ? [
                {
                  label: `${Math.min(scrollIndex + maxLines, lines.length)}/${lines.length} lines`,
                  tone: "info" as const,
                },
              ]
            : [
                {
                  label:
                    overlay.type === "provider_picker"
                      ? countLabel(filteredProviderOptions.length, "option")
                      : `${Math.min(scrollIndex + maxLines, lines.length)}/${lines.length} lines`,
                  tone: "info" as const,
                },
              ]
        }
      />
      <OverlayPanel
        overlay={overlayPanel}
        width={overlayLayout.contentColumns}
        maxLinesOverride={maxLines}
        onOptionSelect={pickerActions.taps?.select}
        onOptionActivate={pickerActions.taps?.activate}
      />

      {commandMode ? (
        <CommandPalette
          input={commandInput}
          cursor={commandCursor}
          commands={commands}
          highlightedIndex={highlightedIndex}
        />
      ) : null}
      <ShellFooter
        taskLabel={
          providerFooter
            ? providerFooter.taskLabel
            : overlay.type === "diagnostics"
              ? // The footer actions row already carries export/close/commands.
                // Repeating them here was the second of two competing footers.
                "↑/↓ scroll · Space toggle span"
              : "Esc closes"
        }
        actions={footerActions}
        mode="detailed"
        commandMode={commandMode}
        companionHint
      />
    </Box>,
  );
}
