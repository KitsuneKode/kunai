import type { KitsuneError } from "@/domain/errors";
import type { SearchStatus } from "@/domain/session/SessionState";
import type { NetworkSnapshot } from "@/services/network/NetworkStatus";

export type BootstrapSearchState = {
  readonly searchQuery: string;
  readonly searchResults: readonly unknown[];
  readonly searchState: SearchStatus;
};

/** A failed bootstrap stays interactive until the user explicitly retries. */
export function shouldRunBootstrapSearch(state: BootstrapSearchState): boolean {
  return (
    state.searchState !== "error" &&
    state.searchState !== "ready" &&
    state.searchQuery.trim().length > 0 &&
    state.searchResults.length === 0
  );
}

/** What went wrong, in words. The buttons under it retry; diagnostics keep the raw error. */
export function buildSearchFailureNote(error: KitsuneError, snapshot: NetworkSnapshot): string {
  if (snapshot.status === "offline") {
    return "You're offline. /offline has what you downloaded.";
  }
  if (error.retryable) {
    return "Search is not answering right now.";
  }
  return "That search did not work. /diagnostics shows why.";
}
