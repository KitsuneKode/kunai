import type { Container } from "@/container";
import { countLabel } from "@/domain/text-display";

import type { BrowseSearch } from "./browse-search";
import { buildSearchEmptyMessage } from "./search-empty-message";
import { loadBrowseDisplayContext, mapBrowseResultOption } from "./search-phase-browse-context";

export async function browseSearchResponse(
  container: Container,
  search: BrowseSearch,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const { results, evidence, offline } = search;
  const badges = {
    upstreamFilterBadges: evidence.upstream,
    localFilterBadges: evidence.local,
    unsupportedFilterBadges: evidence.unsupported,
    warnings: search.warnings,
  };
  if (offline) return { ...offline, ...badges };
  const display = await loadBrowseDisplayContext(container, results, { signal });
  signal.throwIfAborted();
  return {
    ...badges,
    options: results.map((r) => mapBrowseResultOption(container, display, r)),
    subtitle: results.length > 0 ? countLabel(results.length, "result") : "",
    emptyMessage: buildSearchEmptyMessage(search),
    correctedTo: search.correctedTo,
  };
}
