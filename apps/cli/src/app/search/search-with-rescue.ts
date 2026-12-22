import type { SearchIntent } from "@/domain/search/SearchIntent";
import {
  closestTitle,
  exactTitleFirst,
  type TitleCandidate,
} from "@/domain/search/title-closeness";
import type { ShellMode } from "@/domain/types";
import { findSimilarWikidataTitles } from "@/services/catalog/wikidata-search";
import type {
  SearchRoutingContext,
  SearchRoutingResult,
  searchTitles,
} from "@/services/search/SearchRoutingService";

export type RescuedSearch = SearchRoutingResult & {
  /** The title searched instead, when the typed one found nothing. */
  readonly correctedTo?: string;
};

type RescueInput = {
  readonly intent: SearchIntent;
  readonly mode: ShellMode;
  readonly context: SearchRoutingContext;
  readonly searchTitles: typeof searchTitles;
  /** Titles this profile already knows. Asked first: they need no network. */
  readonly knownTitles: () => readonly TitleCandidate[];
  readonly findSimilar?: typeof findSimilarWikidataTitles;
};

async function meantTitle(input: RescueInput): Promise<string | null> {
  const known = closestTitle(input.intent.query, input.knownTitles());
  if (known) return known;
  const findSimilar = input.findSimilar ?? findSimilarWikidataTitles;
  try {
    const similar = await findSimilar(
      input.intent.query,
      input.mode === "anime" ? "anime" : "series",
      { signal: input.context.signal },
    );
    return closestTitle(input.intent.query, similar);
  } catch (error) {
    if (input.context.signal?.aborted) throw error;
    // The catalog's own answer, "nothing", is still true without this.
    return null;
  }
}

/**
 * A search that forgives a misspelling. When the catalog has nothing, works out
 * the title that was meant and searches for that instead. A search that found
 * something, failed, or ran on YouTube (which corrects spelling itself) is
 * returned as it came.
 */
export async function searchWithRescue(input: RescueInput): Promise<RescuedSearch> {
  const { intent, context } = input;
  const first = await input.searchTitles(intent, context);
  if (first.results.length > 0) {
    return { ...first, results: [...exactTitleFirst(intent.query, first.results)] };
  }
  const honestlyEmpty =
    !first.diagnosis && !first.providerSearchFailures?.length && first.strategy !== "unsupported";
  if (!honestlyEmpty || input.mode === "youtube" || intent.query.trim().length === 0) return first;
  const correctedTo = await meantTitle(input);
  if (!correctedTo) return first;
  const second = await input.searchTitles({ ...intent, query: correctedTo }, context);
  if (second.results.length === 0) return first;
  return { ...second, results: [...exactTitleFirst(correctedTo, second.results)], correctedTo };
}
