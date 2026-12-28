import type { SearchResult } from "@/domain/types";

export type CountMatches = (rows: SearchResult[]) => Promise<number>;

export type SearchPage = {
  results: SearchResult[];
  lastPage: number;
};
export type ReadPage = (page: number) => Promise<SearchPage>;

export type SearchPageOptions = {
  readonly startPage?: number;
  readonly onNextPage?: (nextPage: number | undefined) => void;
};

/** One refill shared by all endpoints. A failed extra page cannot erase good rows. */
export async function collectSearchPages(
  sources: readonly ReadPage[],
  signal?: AbortSignal,
  countMatches?: CountMatches,
  verify?: (rows: SearchResult[]) => Promise<SearchResult[]>,
  options?: SearchPageOptions,
): Promise<SearchResult[]> {
  signal?.throwIfAborted();
  const startPage = Math.max(1, options?.startPage ?? 1);
  const first = await Promise.allSettled(sources.map((read) => read(startPage)));
  signal?.throwIfAborted();
  const firstFailure = first.find((page) => page.status === "rejected");
  if (firstFailure && first.every((page) => page.status === "rejected")) throw firstFailure.reason;
  const hasMoreAfter = (pageNumber: number) =>
    first.some((page) => page.status === "fulfilled" && page.value.lastPage > pageNumber);
  const rowsFrom = async (pages: PromiseSettledResult<SearchPage>[]) => {
    const rows = distinctTitles(
      pages.flatMap((page) => (page.status === "fulfilled" ? page.value.results : [])),
    );
    return verify ? verify(rows) : rows;
  };
  const results = await rowsFrom(first);
  if (!countMatches && !verify) {
    options?.onNextPage?.(hasMoreAfter(startPage) ? startPage + 1 : undefined);
    return results;
  }
  const more: (() => Promise<SearchPage>)[] = [];
  let lastRead = startPage;
  for (let next = startPage + 1; next <= startPage + 3; next++) {
    for (const [index, page] of first.entries()) {
      const read = sources[index];
      if (read && page.status === "fulfilled" && page.value.lastPage >= next && more.length < 3) {
        more.push(() => read(next));
        lastRead = Math.max(lastRead, next);
      }
    }
  }
  if (!more.length) {
    options?.onNextPage?.(undefined);
    return results;
  }
  const matches = countMatches ? await countMatches(results) : results.length;
  signal?.throwIfAborted();
  if (matches >= 12) {
    options?.onNextPage?.(hasMoreAfter(startPage) ? startPage + 1 : undefined);
    return results;
  }
  const refill = await Promise.allSettled(more.map((read) => read()));
  signal?.throwIfAborted();
  options?.onNextPage?.(hasMoreAfter(lastRead) ? lastRead + 1 : undefined);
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
