type Result = { readonly type: string; readonly content?: unknown };

const MAX_PASSAGES = 4;

/**
 * Puts pages whose title has every word of the search first, and keeps a long
 * page from filling the list with its own passages.
 *
 * The index returns each page followed by the passages found in it, ordered by
 * how often the words occur. A search for "windows" then opened the longest page
 * that mentions Windows instead of the guide with that name.
 */
export function rankSearch<T extends Result>(results: readonly T[], search: string): T[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const groups: T[][] = [];
  for (const result of results) {
    const group = groups.at(-1);
    if (result.type === "page" || !group) groups.push([result]);
    else if (group.length <= MAX_PASSAGES) group.push(result);
  }
  const named = ([page]: T[]) => {
    // Matches arrive marked, for example `Kunai on <mark>Windows</mark>`.
    const title = String(page?.content ?? "")
      .replaceAll("<mark>", "")
      .replaceAll("</mark>", "")
      .toLowerCase();
    return words.length > 0 && words.every((word) => title.includes(word));
  };
  return [...groups.filter(named), ...groups.filter((group) => !named(group))].flat();
}
