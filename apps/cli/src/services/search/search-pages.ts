import type { SearchResult } from "@/domain/types";

export type CountMatches = (rows: SearchResult[]) => Promise<number>;

export type SearchPage = {
  results: SearchResult[];
  lastPage: number;
};
export type ReadPage = (page: number) => Promise<SearchPage>;

/** One refill shared by all endpoints. A failed extra page cannot erase good rows. */
export async function collectSearchPages(
  sources: readonly ReadPage[],
  signal?: AbortSignal,
  countMatches?: CountMatches,
  verify?: (rows: SearchResult[]) => Promise<SearchResult[]>,
): Promise<SearchResult[]> {
  signal?.throwIfAborted();
  const first = await Promise.allSettled(sources.map((read) => read(1)));
  signal?.throwIfAborted();
  const firstFailure = first.find((page) => page.status === "rejected");
  if (firstFailure && first.every((page) => page.status === "rejected")) throw firstFailure.reason;
  const rowsFrom = async (pages: PromiseSettledResult<SearchPage>[]) => {
    const rows = distinctTitles(
      pages.flatMap((page) => (page.status === "fulfilled" ? page.value.results : [])),
    );
    return verify ? verify(rows) : rows;
  };
  const results = await rowsFrom(first);
  if (!countMatches && !verify) return results;
  const more: (() => Promise<SearchPage>)[] = [];
  for (let next = 2; next <= 4; next++) {
    for (const [index, page] of first.entries()) {
      const read = sources[index];
      if (read && page.status === "fulfilled" && page.value.lastPage >= next && more.length < 3) {
        more.push(() => read(next));
      }
    }
  }
  if (!more.length) return results;
  const matches = countMatches ? await countMatches(results) : results.length;
  signal?.throwIfAborted();
  if (matches >= 12) return results;
  const refill = await Promise.allSettled(more.map((read) => read()));
  signal?.throwIfAborted();
  return distinctTitles([...results, ...(await rowsFrom(refill))]);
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
