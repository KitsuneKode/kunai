// How near a typed title is to a real one. Used when a search finds nothing,
// to work out what was meant, and to put the exact title first when it does.

const ARTICLE = /^(?:the|a|an) (?=\S)/u;

/** Lower case, no accents or punctuation, single spaces. */
export function foldTitle(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’]/gu, "")
    .replace(/&/gu, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function withoutArticle(folded: string): string {
  return folded.replace(ARTICLE, "");
}

/** Edits between two words; swapping two neighbours counts as one. */
export function editDistance(left: string, right: string): number {
  const a = Array.from(left);
  const b = Array.from(right);
  let beforeLast: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1];
      let best = Math.min(
        (last[j] ?? 0) + 1,
        (row[j - 1] ?? 0) + 1,
        (last[j - 1] ?? 0) + (same ? 0 : 1),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, (beforeLast[j - 2] ?? 0) + 1);
      }
      row.push(best);
    }
    beforeLast = last;
    last = row;
  }
  return last[b.length] ?? 0;
}

function similarity(left: string, right: string): number {
  const longest = Math.max(left.length, right.length);
  return longest === 0 ? 0 : 1 - editDistance(left, right) / longest;
}

/**
 * 1 for the same title, 0 for nothing alike. A typed part of a longer title
 * ("bre bad", "frieran") is measured against as many words as were typed, and
 * costs a little for every word left over so the plain title wins.
 */
export function titleCloseness(typed: string, title: string): number {
  const query = withoutArticle(foldTitle(typed));
  const name = withoutArticle(foldTitle(title));
  if (!query || !name) return 0;
  if (query === name) return 1;
  const whole = similarity(query, name);
  const queryWords = query.split(" ");
  const nameWords = name.split(" ");
  if (nameWords.length <= queryWords.length) return whole;
  // The same number of words, slid along the title.
  let part = 0;
  for (let start = 0; start + queryWords.length <= nameWords.length; start += 1) {
    const slice = nameWords.slice(start, start + queryWords.length).join(" ");
    part = Math.max(part, similarity(query, slice) - (start > 0 ? 0.05 : 0));
  }
  const leftOver = nameWords.length - queryWords.length;
  return Math.max(whole, part - Math.min(0.15, leftOver * 0.03));
}

/** Below this, a suggestion is a guess at something else. */
const CLOSE_ENOUGH = 0.68;

export type TitleCandidate = {
  readonly title: string;
  /** How well known it is. Settles near ties. */
  readonly weight?: number;
};

/**
 * The title that was probably meant, or null when nothing is near enough.
 * Never returns the typed words themselves: they were already searched.
 */
export function closestTitle(typed: string, candidates: readonly TitleCandidate[]): string | null {
  const query = foldTitle(typed);
  // Three letters are one edit away from far too much.
  if (query.length < 4) return null;
  let best: { readonly title: string; readonly score: number } | null = null;
  for (const candidate of candidates) {
    if (foldTitle(candidate.title) === query) continue;
    const closeness = titleCloseness(typed, candidate.title);
    if (closeness < CLOSE_ENOUGH) continue;
    const score = closeness + Math.min(0.12, Math.log10(1 + (candidate.weight ?? 0)) * 0.06);
    if (!best || score > best.score) best = { title: candidate.title, score };
  }
  return best?.title ?? null;
}

/**
 * The typed words with their spelling taken from a title that contains them:
 * "lord of the rngs" against "The Lord of the Rings: The Two Towers" is
 * "Lord of the Rings", which finds all of them.
 */
export function respelledFrom(typed: string, title: string): string {
  const query = withoutArticle(foldTitle(typed));
  const words = title.split(/\s+/u).filter((word) => foldTitle(word) !== "");
  const wanted = query.split(" ").length;
  if (words.length <= wanted) return title;
  let best = { text: title, score: 0 };
  for (let start = 0; start + wanted <= words.length; start += 1) {
    const text = words.slice(start, start + wanted).join(" ");
    const score = similarity(query, foldTitle(text));
    if (score > best.score) best = { text, score };
  }
  return best.text.replace(/[\s:;,.–-]+$/u, "");
}

/**
 * Catalogs rank by popularity, which can bury the exact title that was typed.
 * Two words or more is a name, so its exact match goes first. One word may be
 * half a title ("breaking"), so the catalog's order stands.
 */
export function exactTitleFirst<T extends { readonly title: string }>(
  typed: string,
  results: readonly T[],
): readonly T[] {
  const query = foldTitle(typed);
  if (!query.includes(" ")) return results;
  const name = withoutArticle(query);
  const at = results.findIndex((result) => withoutArticle(foldTitle(result.title)) === name);
  const exact = results[at];
  if (at <= 0 || !exact) return results;
  return [exact, ...results.slice(0, at), ...results.slice(at + 1)];
}
