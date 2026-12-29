import { hiddenTitles } from "./hidden-titles";
import { savedFilters } from "./saved-filters";
import { flushSearchHistory } from "./search-history";

/** The small files written behind the screen, finished before the app exits. */
export async function flushPersistedLists(): Promise<void> {
  await Promise.all([flushSearchHistory(), hiddenTitles.flush(), savedFilters.flush()]);
}
