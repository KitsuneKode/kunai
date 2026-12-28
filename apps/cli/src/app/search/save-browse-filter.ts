import { laneForMode } from "@/domain/search/categories";
import { filterWordsFor } from "@/domain/search/filter-catalog";
import { searchIntentWarnings } from "@/domain/search/SearchIntentEngine";
import { parseSearchIntentText } from "@/domain/search/SearchIntentParser";
import type { ShellMode } from "@/domain/types";
import type { savedFilters } from "@/services/persistence/saved-filters";

export async function saveBrowseFilter(
  store: Pick<typeof savedFilters, "add" | "flush">,
  name: string,
  query: string,
  mode: ShellMode,
) {
  try {
    store.add({ name, query, lane: laneForMode(mode) });
    await store.flush();
    return { saved: true, note: `Saved filter "${name}"` };
  } catch {
    return { saved: false, note: "Could not save the filter. Check the config folder." };
  }
}

export function saveFilterSubtitle(query: string): string {
  const parsed = parseSearchIntentText(query);
  return [
    ...filterWordsFor(parsed.filterState).map((word) => word.label),
    ...searchIntentWarnings(parsed),
  ].join(", ");
}
