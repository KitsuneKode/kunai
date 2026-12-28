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
): Promise<SearchResult[]> {
  signal?.throwIfAborted();
  const first = await Promise.allSettled(sources.map((read) => read(1)));
  signal?.throwIfAborted();
  const results: SearchResult[] = [];
  const more: (() => Promise<SearchPage>)[] = [];
  for (const page of first) {
    if (page.status === "fulfilled") results.push(...page.value.results);
    else if (first.every((answer) => answer.status === "rejected")) throw page.reason;
  }
  if (!countMatches) return results;
  for (let next = 2; next <= 4; next++) {
    for (const [index, page] of first.entries()) {
      const read = sources[index];
      if (read && page.status === "fulfilled" && page.value.lastPage >= next && more.length < 3) {
        const number = next;
        more.push(() => read(number));
      }
    }
  }
  if (!more.length || (await countMatches(results)) >= 12) return results;
  signal?.throwIfAborted();
  const refill = await Promise.allSettled(more.map((read) => read()));
  signal?.throwIfAborted();
  for (const page of refill) if (page.status === "fulfilled") results.push(...page.value.results);
  return results;
}

export function distinctTitles<T extends Pick<SearchResult, "type" | "id">>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = row.type + ":" + row.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
