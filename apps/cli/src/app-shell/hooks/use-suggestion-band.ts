import {
  buildRecentSearchBand,
  buildSuggestionBand,
  ghostCompletionSuffix,
  shouldShowSuggestionBand,
  type SearchSuggestion,
  type SuggestionBandModel,
} from "@/domain/search/suggestion-engine";
import type { ShellMode } from "@/domain/types";
import {
  getSearchHistory,
  refreshSearchHistory,
  subscribeSearchHistory,
} from "@/services/persistence/search-history";
import { useCallback, useEffect, useMemo, useState } from "react";

import { useSearchSuggestions } from "./use-search-suggestions";

export type SuggestionBand<T> = {
  readonly visible: boolean;
  /** The rows are past searches, listed because nothing is typed. */
  readonly recent: boolean;
  readonly model: SuggestionBandModel<T>;
  /** The highlighted row, or -1 while the search box has Enter. */
  readonly index: number;
  readonly setIndex: (index: number) => void;
  readonly ghost?: { readonly suffix: string; readonly full: string };
  /** There are past searches to list. */
  readonly hasRecent: boolean;
  readonly openRecent: () => void;
  /** Closes the band until the words change. */
  readonly dismiss: () => void;
  /** The words changed: no row is highlighted and past searches give way. */
  readonly reset: () => void;
};

/**
 * The rows under the search box. Titles you know score at once, the catalog
 * answers after a pause, and a late answer never replaces a newer one.
 */
export function useSuggestionBand<T>({
  query,
  submittedQuery,
  mode,
  provider,
  blocked,
  searching,
  onSuggest,
  loadLocalSuggestions,
  debounceMs,
}: {
  readonly query: string;
  readonly submittedQuery: string;
  readonly mode: ShellMode;
  readonly provider: string;
  /** Another surface has the screen, or there is no room. */
  readonly blocked: boolean;
  readonly searching: boolean;
  readonly onSuggest?: (
    query: string,
    signal: AbortSignal,
  ) => Promise<readonly SearchSuggestion<T>[]>;
  readonly loadLocalSuggestions?: () => readonly SearchSuggestion<T>[];
  readonly debounceMs: number;
}): SuggestionBand<T> {
  const [historyRevision, setHistoryRevision] = useState(0);
  useEffect(() => {
    const unsubscribe = subscribeSearchHistory(() => setHistoryRevision((value) => value + 1));
    void refreshSearchHistory(mode);
    return unsubscribe;
  }, [mode]);

  const [recentOpen, setRecentOpen] = useState(false);
  const [rawIndex, setIndex] = useState(-1);
  const [dismissedQuery, setDismissedQuery] = useState<string | null>(null);
  const recent = recentOpen && query.length === 0 && !blocked;
  const typing =
    !blocked &&
    shouldShowSuggestionBand({
      query,
      submittedQuery,
      searching,
      dismissedForQuery: dismissedQuery,
    });
  const visible = recent || typing;
  useEffect(() => {
    if (visible) void refreshSearchHistory(mode);
  }, [visible, mode]);

  const { suggestions: remote, pending: remotePending } = useSearchSuggestions<T>({
    query,
    enabled: typing,
    scopeKey: `${mode}:${provider}`,
    onSuggest,
    debounceMs,
  });

  const local = useMemo<readonly SearchSuggestion<T>[]>(() => {
    if (!typing) return [];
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
  }, [typing, loadLocalSuggestions, historyRevision, mode]);

  const model = useMemo(
    () =>
      recent
        ? buildRecentSearchBand<T>(getSearchHistory(mode))
        : buildSuggestionBand<T>({ query, local, remote, remotePending }),
    // oxlint-disable-next-line react/memo-dependencies, react-hooks/exhaustive-deps -- historyRevision stands for what getSearchHistory reads
    [recent, mode, historyRevision, query, local, remote, remotePending],
  );

  const ghost = useMemo(() => {
    const top = typing ? model.items[0]?.suggestion : undefined;
    const suffix = top ? ghostCompletionSuffix(query, top.title) : null;
    return top && suffix ? { suffix, full: top.commitQuery ?? top.title } : undefined;
  }, [typing, model, query]);

  const hasRecent = getSearchHistory(mode).length > 0;
  return {
    visible,
    recent,
    model,
    index: rawIndex < 0 ? -1 : Math.min(rawIndex, Math.max(0, model.items.length - 1)),
    setIndex,
    ghost,
    hasRecent,
    openRecent: () => {
      if (!hasRecent) return;
      setRecentOpen(true);
      setIndex(0);
    },
    dismiss: () => {
      if (recent) setRecentOpen(false);
      else setDismissedQuery(query);
      setIndex(-1);
    },
    reset: useCallback(() => {
      setRecentOpen(false);
      setIndex(-1);
    }, []),
  };
}
