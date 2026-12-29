import type { SearchResult } from "@/domain/types";

import { rankSearchCandidates } from "./phone-cards";
import { MAX_SEARCH_PAGE } from "./phone-filters";
import type { PhoneCard, PhoneLane, PhoneSearch } from "./phone-types";

type LaneAnswer = {
  readonly results: readonly SearchResult[];
  readonly nextPage?: number;
  readonly providerSearchFailures?: readonly unknown[];
};

/** Asks both catalogs at once and ranks what they found into one list. */
export async function searchEveryLane(
  query: string,
  options: {
    readonly page: number;
    readonly signal: AbortSignal;
    readonly now: number;
    readonly find: (lane: PhoneLane, page: number) => Promise<LaneAnswer>;
    readonly toCard: (result: SearchResult, lane: PhoneLane) => PhoneCard;
  },
): Promise<PhoneSearch> {
  const { page, signal, now, find, toCard } = options;
  const run = async (lane: PhoneLane) => {
    try {
      const { results, nextPage, providerSearchFailures } = await find(lane, page);
      const failed = results.length === 0 && (providerSearchFailures?.length ?? 0) > 0;
      return { lane, results, nextPage, failed };
    } catch (error) {
      if (signal.aborted) throw error;
      const results: readonly SearchResult[] = [];
      return { lane, results, nextPage: undefined, failed: true };
    }
  };
  const [screen, anime] = await Promise.all([run("screen"), run("anime")]);
  const candidates = [anime, screen].flatMap(({ lane, results }) =>
    results.map((result) => ({ result, lane })),
  );
  const cards = rankSearchCandidates(query, candidates, now).map(({ result, lane }) =>
    toCard(result, lane),
  );
  const nextPages = [screen.nextPage, anime.nextPage].filter(
    (next): next is number => next !== undefined && next <= MAX_SEARCH_PAGE,
  );
  const missing = screen.failed ? "Movies and series" : anime.failed ? "Anime" : null;
  // One catalog finding nothing says little while the other is not answering.
  return {
    cards,
    failed: cards.length === 0 && missing !== null,
    note:
      cards.length > 0 && missing ? `${missing} didn’t load. Search again to retry.` : undefined,
    nextPage: nextPages.length > 0 ? Math.min(...nextPages) : undefined,
  };
}
