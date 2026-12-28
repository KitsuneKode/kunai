import type { SearchIntent } from "@/domain/search/SearchIntent";
import {
  closestTitle,
  exactTitleFirst,
  respelledFrom,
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
  readonly context: SearchRoutingContext;
  readonly searchTitles: typeof searchTitles;
  /** Titles this profile already knows. Asked first: they need no network. */
  readonly knownTitles: (mode: ShellMode) => readonly TitleCandidate[];
  readonly findSimilar?: typeof findSimilarWikidataTitles;
};

async function meantTitle(input: RescueInput, lane: "anime" | "series"): Promise<string | null> {
  const known = closestTitle(input.intent.query, input.knownTitles(lane));
  if (known) return known;
  const findSimilar = input.findSimilar ?? findSimilarWikidataTitles;
  try {
    const similar = await findSimilar(input.intent.query, lane, { signal: input.context.signal });
    return closestTitle(input.intent.query, similar) ?? (await meantWord(input));
  } catch (error) {
    if (input.context.signal?.aborted) throw error;
    // The catalog's own answer, "nothing", is still true without this.
    return null;
  }
}

/** Words tried, longest first: "of" and "the" are rarely the one spelled wrong. */
const DOUBTED_WORDS = 3;

/**
 * One bad word hides a title the others would find. Searches without each
 * doubtful word, then reads its spelling off the titles that come back.
 */
async function meantWord(input: RescueInput): Promise<string | null> {
  const typed = input.intent.query.trim();
  const words = typed.split(/\s+/u);
  if (words.length < 2) return null;
  const doubted = words
    .map((word, index) => ({ index, length: word.length }))
    .filter(({ length }) => length > 2)
    .toSorted((a, b) => b.length - a.length)
    .slice(0, DOUBTED_WORDS);
  const found = await Promise.all(
    doubted.map(async ({ index }) => {
      const query = words.toSpliced(index, 1).join(" ");
      const answer = await input.searchTitles({ ...input.intent, query }, input.context);
      return answer.results.map(({ title }) => ({ title }));
    }),
  );
  const title = closestTitle(typed, found.flat());
  return title ? respelledFrom(typed, title) : null;
}

/**
 * A search that forgives a misspelling. When the catalog has nothing, works out
 * the title that was meant and searches for that instead. A search that found
 * something, failed, or ran on YouTube (which corrects spelling itself) is
 * returned as it came.
 */
export async function searchWithRescue(input: RescueInput): Promise<RescuedSearch> {
  const { intent, context } = input;
  const ordered = (query: string, answer: SearchRoutingResult) =>
    intent.sort === "relevance" ? [...exactTitleFirst(query, answer.results)] : answer.results;
  const first = await input.searchTitles(intent, context);
  context.signal?.throwIfAborted();
  if (first.results.length > 0) {
    return { ...first, results: ordered(intent.query, first) };
  }
  const honestlyEmpty =
    !first.diagnosis && !first.providerSearchFailures?.length && first.strategy !== "unsupported";
  if (!honestlyEmpty || first.resolvedLane === "youtube" || intent.query.trim().length === 0)
    return first;
  const correctedTo = await meantTitle(input, first.resolvedLane);
  context.signal?.throwIfAborted();
  if (!correctedTo) return first;
  const second = await input.searchTitles({ ...intent, query: correctedTo }, context);
  if (second.results.length === 0) return first;
  return { ...second, results: ordered(correctedTo, second), correctedTo };
}
