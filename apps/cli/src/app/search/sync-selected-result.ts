import type { SessionStateManager } from "@/domain/session/SessionStateManager";

/**
 * Point `selectedResultIndex` at the row the shell says is highlighted.
 *
 * Browse keeps its cursor in local Ink state and only reports it back with the
 * action that carries a value. Every action that reads the selection out of
 * session state must call this first: results loads reset the index to 0, so an
 * unsynced action silently targets the first row rather than the highlighted
 * one.
 */
export function syncSelectedResultIndex(
  stateManager: SessionStateManager,
  selected: { readonly id: string },
): void {
  const selectedIndex = stateManager
    .getState()
    .searchResults.findIndex((result) => result.id === selected.id);
  if (selectedIndex >= 0) {
    stateManager.dispatch({ type: "SELECT_RESULT", index: selectedIndex });
  }
}
