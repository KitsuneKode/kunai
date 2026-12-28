import type { SessionStateManager } from "@/domain/session/SessionStateManager";

/** Interactive browse search abort scope — independent of type-ahead cancellation. */
export function createBrowseSearchAbort(phaseSignal: AbortSignal) {
  const controller = new AbortController();
  const forward = () => {
    controller.abort(phaseSignal.reason);
  };
  if (phaseSignal.aborted) {
    controller.abort(phaseSignal.reason);
  } else {
    phaseSignal.addEventListener("abort", forward, { once: true });
  }
  return {
    signal: controller.signal,
    cancel: () => controller.abort(),
    dispose: () => phaseSignal.removeEventListener("abort", forward),
  };
}

/** A mounted browse session owns at most one submitted search, including
 * programmatic submissions that did not come from the Ink request gate. */
export function createBrowseSearchRequests(phase: AbortSignal, state: SessionStateManager) {
  let current: ReturnType<typeof createBrowseSearchAbort> | undefined;
  return {
    cancel: () => current?.cancel(),
    begin(request?: AbortSignal) {
      current?.cancel();
      const search = createBrowseSearchAbort(request ? AbortSignal.any([phase, request]) : phase);
      search.signal.throwIfAborted();
      current = search;
      const clear = () => {
        if (current === search && state.getState().searchState === "loading")
          state.dispatch({ type: "RESET_SEARCH" });
      };
      search.signal.addEventListener("abort", clear, { once: true });
      return {
        signal: search.signal,
        dispose() {
          search.signal.removeEventListener("abort", clear);
          search.dispose();
          if (current === search) current = undefined;
        },
      };
    },
  };
}
