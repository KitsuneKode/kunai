import type { SearchResult } from "@/domain/types";

export type NarrowMatches = (rows: SearchResult[]) => Promise<SearchResult[]>;
export type SearchPagePolicy = {
  narrow?: NarrowMatches;
  warn?: (message: string) => void;
  startPage?: number;
  mixed?: boolean;
  onMixed?: () => void;
  onNextPage?: (nextPage: number | undefined) => void;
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
  policy?: SearchPagePolicy,
): Promise<SearchResult[]> {
  signal?.throwIfAborted();
  const startPage = Math.max(1, policy?.startPage ?? 1);
  const first = await Promise.allSettled(sources.map((read) => read(startPage)));
  signal?.throwIfAborted();
  const firstFailure = first.find((page) => page.status === "rejected");
  if (firstFailure && first.every((page) => page.status === "rejected")) throw firstFailure.reason;
  const hasMoreAfter = (pageNumber: number) =>
    first.some((page) => page.status === "fulfilled" && page.value.lastPage > pageNumber);
  const rowsFrom = (pages: PromiseSettledResult<SearchPage>[]) =>
    distinctTitles(
      pages.flatMap((page) => (page.status === "fulfilled" ? page.value.results : [])),
    );
  const results = rowsFrom(first);
  if (!policy?.narrow) {
    policy?.onNextPage?.(hasMoreAfter(startPage) ? startPage + 1 : undefined);
    return results;
  }
  const more: (() => Promise<SearchPage>)[] = [];
  let lastRead = startPage;
  for (let next = startPage + 1; next < startPage + MAX_PAGES; next++) {
    const round = first.flatMap((page, index) => {
      const read = sources[index];
      return read && page.status === "fulfilled" && page.value.lastPage >= next
        ? [() => read(next)]
        : [];
    });
    if (!round.length) break;
    // Paginated callers advance by whole pages across every active source so scrolling
    // never repeats a title from one source or skips a page from another.
    if (policy.onNextPage && more.length + round.length > MAX_PAGES - 1) break;
    for (const read of round) {
      if (more.length >= MAX_PAGES - 1) break;
      more.push(read);
    }
    lastRead = next;
    if (more.length >= MAX_PAGES - 1) break;
  }
  if (!more.length) {
    policy.onNextPage?.(hasMoreAfter(startPage) ? startPage + 1 : undefined);
    return results;
  }
  const matches = await policy.narrow(results);
  signal?.throwIfAborted();
  if (matches.length >= PAGE_TARGET) {
    policy.onNextPage?.(hasMoreAfter(startPage) ? startPage + 1 : undefined);
    return results;
  }
  const refill = await Promise.allSettled(more.map((read) => read()));
  signal?.throwIfAborted();
  policy.onNextPage?.(hasMoreAfter(lastRead) ? lastRead + 1 : undefined);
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
  const startPage = Math.max(1, policy?.startPage ?? 1);
  let lastRead = startPage;
  let catalogLastPage = startPage;
  let reachedEnd = false;
  for (let page = startPage; page < startPage + MAX_PAGES; page++) {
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
    lastRead = page;
    catalogLastPage = answer.lastPage;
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
    if (!answer.results.length || page >= answer.lastPage) {
      reachedEnd = true;
      break;
    }
    if (verified.length >= PAGE_TARGET) break;
  }
  if (incomplete) policy?.warn?.("Some film lengths could not be checked.");
  policy?.onNextPage?.(!reachedEnd && catalogLastPage > lastRead ? lastRead + 1 : undefined);
  return verified;
}
