import type { SearchResult } from "@/domain/types";

export type NarrowMatches = (rows: SearchResult[]) => Promise<SearchResult[]>;
export type SearchPagePolicy = {
  narrow?: NarrowMatches;
  warn?: (message: string) => void;
};

const PAGE_TARGET = 12;
const MAX_PAGES = 4;

export type SearchPage = {
  results: SearchResult[];
  lastPage: number;
};
export type ReadPage = (page: number) => Promise<SearchPage>;

/** One refill shared by all endpoints. A failed extra page cannot erase good rows. */
export async function collectSearchPages(
  sources: readonly ReadPage[],
  signal?: AbortSignal,
  narrow?: NarrowMatches,
): Promise<SearchResult[]> {
  signal?.throwIfAborted();
  const first = await Promise.allSettled(sources.map((read) => read(1)));
  signal?.throwIfAborted();
  const firstFailure = first.find((page) => page.status === "rejected");
  if (firstFailure && first.every((page) => page.status === "rejected")) throw firstFailure.reason;
  const rowsFrom = (pages: PromiseSettledResult<SearchPage>[]) =>
    distinctTitles(
      pages.flatMap((page) => (page.status === "fulfilled" ? page.value.results : [])),
    );
  const results = rowsFrom(first);
  if (!narrow) return results;
  const more: (() => Promise<SearchPage>)[] = [];
  for (let next = 2; next <= MAX_PAGES; next++) {
    for (const [index, page] of first.entries()) {
      const read = sources[index];
      if (
        read &&
        page.status === "fulfilled" &&
        page.value.lastPage >= next &&
        more.length < MAX_PAGES - 1
      ) {
        more.push(() => read(next));
      }
    }
  }
  if (!more.length) return results;
  const matches = await narrow(results);
  signal?.throwIfAborted();
  if (matches.length >= PAGE_TARGET) return results;
  const refill = await Promise.allSettled(more.map((read) => read()));
  signal?.throwIfAborted();
  return distinctTitles([...results, ...rowsFrom(refill)]);
}

function distinctTitles(rows: SearchResult[]): SearchResult[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = row.type + ":" + row.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Discovery can match a shorter cut. Check the film's own runtime only after
 * library filtering, one page at a time so a full page stops all further IO. */
export async function collectShortFilms(
  read: ReadPage,
  signal: AbortSignal | undefined,
  policy: SearchPagePolicy | undefined,
  withinLimit: (row: SearchResult) => Promise<boolean>,
): Promise<SearchResult[]> {
  const verified: SearchResult[] = [];
  const seen = new Set<string>();
  let incomplete = false;
  for (let page = 1; page <= MAX_PAGES; page++) {
    signal?.throwIfAborted();
    let answer: SearchPage;
    try {
      answer = await read(page);
    } catch (error) {
      signal?.throwIfAborted();
      if (!verified.length) throw error;
      incomplete = true;
      break;
    }
    signal?.throwIfAborted();
    const fresh = answer.results.filter((row) => {
      if (seen.has(row.id)) return false;
      seen.add(row.id);
      return true;
    });
    const rows = policy?.narrow ? await policy.narrow(fresh) : fresh;
    signal?.throwIfAborted();
    let answered = 0;
    let failure: unknown;
    let index = 0;
    const checkWithinLimit = async (row: SearchResult): Promise<SearchResult | null> => {
      try {
        return (await withinLimit(row)) ? row : null;
      } catch {
        signal?.throwIfAborted();
        return (await withinLimit(row)) ? row : null;
      }
    };
    while (index < rows.length && verified.length < PAGE_TARGET) {
      const size = PAGE_TARGET - verified.length;
      const batch = await Promise.allSettled(rows.slice(index, index + size).map(checkWithinLimit));
      index += size;
      signal?.throwIfAborted();
      for (const item of batch) {
        if (item.status === "rejected") {
          incomplete = true;
          failure = item.reason;
        } else {
          answered++;
          if (item.value) verified.push(item.value);
        }
      }
    }
    if (rows.length && !answered) {
      if (!verified.length) throw failure;
      break;
    }
    if (verified.length >= PAGE_TARGET || !answer.results.length || page >= answer.lastPage) break;
  }
  if (incomplete) policy?.warn?.("Some film lengths could not be checked.");
  return verified;
}
