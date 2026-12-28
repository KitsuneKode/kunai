import { serializeFilterStateQuery } from "@/app-shell/browse-filter-chips";
import {
  canonicalGenre,
  filterGroupsFor,
  filterWordsFor,
  setFilterChoice,
  type FilterLane,
} from "@/domain/search/filter-catalog";
import {
  clearFilterStateKey,
  normalizeFilterState,
  type FilterState,
  type FilterStateKey,
} from "@/domain/search/SearchIntent";
import { parseSearchIntentText } from "@/domain/search/SearchIntentParser";
import type { ShellMode } from "@/domain/types";

import { filterLaneForMode, laneAsideLabel } from "./filter-panel-state";

export type AdaptedLaneFilters = {
  readonly query: string;
  readonly state: FilterState;
  readonly dropped: readonly string[];
  readonly notice: string | null;
};

function labelForSingleKey(state: FilterState, key: FilterStateKey): readonly string[] {
  return filterWordsFor(state)
    .filter((word) => word.key === key)
    .map((word) => word.label);
}

/**
 * Keep only filters the target lane actually supports when switching lanes with Tab.
 * Anything dropped is named in a short plain notice so nothing vanishes silently.
 */
export function adaptFiltersForLane(
  fullQuery: string,
  targetMode: ShellMode,
  options: { readonly year?: number; readonly downloads?: boolean } = {},
): AdaptedLaneFilters {
  const parsed = parseSearchIntentText(fullQuery);
  const initial = parsed.filterState;
  const lane: FilterLane = filterLaneForMode(targetMode);
  const year = options.year ?? new Date().getFullYear();
  const downloads = options.downloads ?? true;

  let next = normalizeFilterState(initial);
  const dropped: string[] = [];

  // Mode overrides belong to the lane the user just left.
  if (next.mode && next.mode !== "all") {
    dropped.push(...labelForSingleKey(next, "mode"));
    next = clearFilterStateKey(next, "mode");
  }

  const baseGroups = filterGroupsFor({ lane, type: undefined, year, downloads });
  const typeChoices = new Set(
    baseGroups.find((group) => group.key === "type")?.choices.map((choice) => choice.id) ?? [],
  );
  if (next.type && next.type !== "all" && !typeChoices.has(next.type)) {
    dropped.push(...labelForSingleKey(next, "type"));
    next = clearFilterStateKey(next, "type");
  }

  const groups = filterGroupsFor({ lane, type: next.type, year, downloads });
  const supportedKeys = new Set(groups.map((group) => group.key));
  const allowedGenres = new Set(
    groups.find((group) => group.key === "genres")?.choices.map((choice) => choice.id) ?? [],
  );

  for (const genre of initial.genres) {
    const id = canonicalGenre(genre);
    if (!supportedKeys.has("genres") || !allowedGenres.has(id)) {
      const label = filterWordsFor(normalizeFilterState({ genres: [id] }))[0]?.label ?? genre;
      dropped.push(label);
      next = setFilterChoice(next, "genres", id, "off");
    }
  }
  for (const genre of initial.withoutGenres ?? []) {
    const id = canonicalGenre(genre);
    if (!supportedKeys.has("genres") || !allowedGenres.has(id)) {
      const label =
        filterWordsFor(normalizeFilterState({ withoutGenres: [id] }))[0]?.label ?? `not ${genre}`;
      dropped.push(label);
      next = setFilterChoice(next, "genres", id, "off");
    }
  }

  const singleKeys: readonly FilterStateKey[] = [
    "year",
    "minRating",
    "origin",
    "maxMinutes",
    "status",
    "watched",
    "downloaded",
    "sort",
  ];
  for (const key of singleKeys) {
    if (supportedKeys.has(key)) continue;
    const labels = labelForSingleKey(next, key);
    if (labels.length > 0) {
      dropped.push(...labels);
      next = clearFilterStateKey(next, key);
    }
  }

  if (lane === "youtube") {
    for (const key of ["release", "audio", "subtitles", "provider"] as const) {
      const labels = labelForSingleKey(next, key);
      if (labels.length > 0) {
        dropped.push(...labels);
        next = clearFilterStateKey(next, key);
      }
    }
  }

  const notice = formatDroppedLaneNotice(dropped, laneAsideLabel(lane));
  return {
    query: serializeFilterStateQuery(next),
    state: next,
    dropped,
    notice,
  };
}

function formatDroppedLaneNotice(dropped: readonly string[], laneLabel: string): string | null {
  if (dropped.length === 0) return null;
  if (dropped.length <= 2) {
    return `Dropped ${dropped.join(", ")} (not in ${laneLabel})`;
  }
  return `Dropped ${dropped[0]}, ${dropped[1]} +${dropped.length - 2} more (not in ${laneLabel})`;
}
