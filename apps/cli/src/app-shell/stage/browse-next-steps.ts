// What to do next when a list comes back empty
//
// An empty answer is never the end: the first step is the likeliest fix, and
// Enter takes it.

import type { StructuredFilterChip } from "@/app-shell/browse-filter-chips";
import type { TypeGenreConflict } from "@/domain/search/filter-catalog";
import type { ShellMode } from "@/domain/types";

export type BrowseNextStep =
  | { readonly id: "retry"; readonly label: string }
  | { readonly id: "lane"; readonly lane: ShellMode; readonly label: string }
  | { readonly id: "popular"; readonly label: string }
  | { readonly id: "remove-filter"; readonly label: string; readonly chip?: StructuredFilterChip }
  | { readonly id: "change-filters"; readonly label: string }
  | { readonly id: "clear-filters"; readonly label: string };

const LANE_LABEL = {
  series: "Search series & films",
  anime: "Search anime",
  youtube: "Search YouTube",
} satisfies Record<ShellMode, string>;

/** The other lanes, likeliest first: most misses are anime searched as series, or the reverse. */
const OTHER_LANES = {
  series: ["anime", "youtube"],
  anime: ["series", "youtube"],
  youtube: ["series", "anime"],
} satisfies Record<ShellMode, readonly ShellMode[]>;

const POPULAR: BrowseNextStep = { id: "popular", label: "Popular now" };

const RETRY: BrowseNextStep = { id: "retry", label: "Try again" };

/** `outage`: something failed to answer, so the same search may work now. */
export function noResultsSteps(mode: ShellMode, outage: boolean): readonly BrowseNextStep[] {
  return [
    ...(outage ? [RETRY] : []),
    ...OTHER_LANES[mode].map((lane): BrowseNextStep => ({
      id: "lane",
      lane,
      label: LANE_LABEL[lane],
    })),
    POPULAR,
  ];
}

export function failedSteps(online: boolean): readonly BrowseNextStep[] {
  return online ? [RETRY, POPULAR] : [RETRY];
}

export function filteredEmptySteps(lastFilterLabel?: string): readonly BrowseNextStep[] {
  return [
    {
      id: "remove-filter",
      label: lastFilterLabel ? `Remove ${lastFilterLabel}` : "Remove last filter",
    },
    { id: "change-filters", label: "Change filters" },
    { id: "clear-filters", label: "Clear all" },
  ];
}

export function typeGenreConflictSteps(conflict: TypeGenreConflict): readonly BrowseNextStep[] {
  return [
    {
      id: "remove-filter",
      label: `Remove ${conflict.typeLabel}`,
      chip: { key: "type", label: conflict.typeLabel },
    },
    {
      id: "remove-filter",
      label: `Remove ${conflict.genreLabel}`,
      chip: { key: "genres", label: conflict.genreLabel },
    },
    { id: "change-filters", label: "Change filters" },
  ];
}
