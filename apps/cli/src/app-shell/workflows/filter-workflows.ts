import { saveBrowseFilter, saveFilterSubtitle } from "@/app/search/save-browse-filter";
import { rememberFirstLane, setSessionLane } from "@/app/session/mode-switch";
import type { Container } from "@/container";
import {
  canSaveFilterQuery,
  modeForLane,
  savedFilterDefaultName,
} from "@/domain/search/categories";
import type { ShellMode } from "@/domain/types";
import { buildSearchDiagnosticEvent } from "@/services/diagnostics/diagnostic-event-helpers";
import { savedFilters } from "@/services/persistence/saved-filters";

import type { BrowseQueryDraft } from "../browse-shell-props";
import { resolveCommands } from "../commands";
import { adaptFiltersForLane } from "../filter-panel";
import type { BrowseLaneSwitchResult } from "../hooks/use-browse-lane-switch";
import { openCategoriesShell } from "../ink-shell";
import { chooseTextInputShell } from "../pickers";
import { SEARCH_BROWSE_COMMAND_IDS } from "../search-browse-command-ids";
import type { BrowseLaneCarry, BrowseNotice } from "../types";

export async function runCategoriesPhaseAction(
  container: Container,
  browseQueryDraft: BrowseQueryDraft,
): Promise<{ readonly opened: boolean }> {
  const { stateManager, providerRegistry } = container;
  const picked = await openCategoriesShell({
    initialMode: stateManager.getState().mode,
    store: savedFilters,
    sessionUndo: container.sessionUndo,
  });
  if (picked.kind !== "open") return { opened: false };
  const targetMode = modeForLane(picked.category.lane);
  if (stateManager.getState().mode !== targetMode) {
    setSessionLane(stateManager, targetMode, providerRegistry);
  }
  stateManager.dispatch({ type: "RESET_SEARCH" });
  stateManager.dispatch({ type: "SET_SEARCH_QUERY", query: picked.category.query });
  browseQueryDraft.value = picked.category.query;
  browseQueryDraft.mode = targetMode;
  return { opened: true };
}

export async function runSaveFilterPhaseAction(
  container: Container,
  browseQueryDraft: BrowseQueryDraft,
): Promise<BrowseNotice | null> {
  const { stateManager } = container;
  const activeQuery = (browseQueryDraft.value || stateManager.getState().searchQuery).trim();
  if (!canSaveFilterQuery(activeQuery)) {
    return { text: "Add a filter first.", tone: "warn" };
  }
  const defaultName = savedFilterDefaultName(activeQuery);
  const name = await chooseTextInputShell({
    title: "Save filter",
    subtitle: saveFilterSubtitle(activeQuery),
    initialValue: "",
    defaultValue: defaultName,
    placeholder: "Optional name",
    label: "Name",
  });
  if (!name) return null;
  const { saved, note } = await saveBrowseFilter(
    savedFilters,
    name.trim(),
    activeQuery,
    stateManager.getState().mode,
  );
  return { text: note, tone: saved ? "ok" : "warn" };
}

export type LaneSwitchCarryResult = {
  readonly searchOnOpen: boolean;
  readonly notice: BrowseNotice | null;
};

export function applyLaneSwitchCarry(input: {
  readonly container: Container;
  readonly carry: BrowseLaneCarry;
  readonly targetMode: ShellMode;
  readonly browseQueryDraft: BrowseQueryDraft;
}): LaneSwitchCarryResult {
  const { container, carry, targetMode, browseQueryDraft } = input;
  const adapted = adaptFiltersForLane(carry.query, targetMode, {
    downloads: container.config.downloadsEnabled,
  });
  browseQueryDraft.value = adapted.query;
  browseQueryDraft.mode = targetMode;
  const searchOnOpen = carry.run && adapted.query.trim().length > 0;
  if (!searchOnOpen) {
    container.stateManager.dispatch({ type: "RESET_SEARCH" });
  }
  container.stateManager.dispatch({ type: "SET_SEARCH_QUERY", query: adapted.query });
  return {
    searchOnOpen,
    notice: adapted.notice ? { text: adapted.notice, tone: "warn" } : null,
  };
}

export function switchBrowseLaneInPlace(input: {
  readonly container: Container;
  readonly targetMode: ShellMode;
  readonly carry?: BrowseLaneCarry;
  readonly browseQueryDraft: BrowseQueryDraft;
  readonly cancelRequests: () => void;
}): BrowseLaneSwitchResult {
  const { container, targetMode, carry, browseQueryDraft, cancelRequests } = input;
  const { stateManager, providerRegistry } = container;
  cancelRequests();
  setSessionLane(stateManager, targetMode, providerRegistry);
  void rememberFirstLane(container).catch(() => {});
  let searchOnOpen = false;
  let notice: BrowseNotice | undefined;
  if (carry) {
    const applied = applyLaneSwitchCarry({ container, carry, targetMode, browseQueryDraft });
    searchOnOpen = applied.searchOnOpen;
    notice = applied.notice ?? undefined;
  } else {
    browseQueryDraft.value = "";
    browseQueryDraft.mode = targetMode;
    stateManager.dispatch({ type: "RESET_SEARCH" });
  }
  const nextState = stateManager.getState();
  return {
    mode: nextState.mode,
    provider: nextState.provider,
    placeholder: nextState.mode === "youtube" ? "Type a video or channel" : "Type a title",
    commands: resolveCommands(nextState, SEARCH_BROWSE_COMMAND_IDS, { shortList: true }),
    query: browseQueryDraft.value,
    searchOnOpen,
    notice,
  };
}

export function recordFilterPanelEvent(
  container: Container,
  event: { readonly applied: boolean; readonly query: string },
): void {
  if (event.applied && event.query !== container.stateManager.getState().searchQuery) {
    container.stateManager.dispatch({ type: "SET_SEARCH_QUERY", query: event.query });
  }
  container.diagnosticsService.record(
    buildSearchDiagnosticEvent({
      operation: event.applied ? "search.filter.applied" : "search.filter.help",
      status: event.applied ? "succeeded" : "skipped",
      severity: "healthy",
      recommendedAction: "none",
      message: event.applied ? "Search filters applied" : "Search filter panel closed",
      context: {
        query: event.query,
        supported: "type, genre, year, rating, origin, length, status, watched, downloaded, sort",
      },
    }),
  );
}
