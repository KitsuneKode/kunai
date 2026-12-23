export function fuzzyMatch(query: string, target: string): boolean {
  return fuzzyMatchScore(query, target) !== null;
}

export type FuzzyMatchTarget = {
  readonly value?: string | null;
  readonly weight?: number;
};

export function fuzzyMatchScore(query: string, target: string): number | null {
  const normalizedQuery = query.trim().toLowerCase();
  const normalizedTarget = target.toLowerCase();

  if (!normalizedQuery) return 0;
  if (!normalizedTarget) return null;
  if (normalizedTarget === normalizedQuery) return 0;
  if (normalizedTarget.startsWith(normalizedQuery)) {
    return 10 + normalizedTarget.length - normalizedQuery.length;
  }

  const wordIndex = normalizedTarget
    .split(/[\s/:._-]+/)
    .findIndex((word) => word.startsWith(normalizedQuery));
  if (wordIndex >= 0) return 25 + wordIndex;

  const includesIndex = normalizedTarget.indexOf(normalizedQuery);
  if (includesIndex >= 0) return 40 + includesIndex;

  return scatteredMatchScore(normalizedQuery, normalizedTarget);
}

/**
 * Letters in order with others between them: "svrnce" finds "Severance". They
 * have to sit close together, or any three letters would match any sentence.
 */
function scatteredMatchScore(query: string, target: string): number | null {
  const widest = query.length * 3;
  let best: number | null = null;
  for (let start = target.indexOf(query[0] ?? ""); start >= 0;) {
    let at = start;
    let run = 1;
    let longestRun = 1;
    let matched = 1;
    while (matched < query.length) {
      const next = target.indexOf(query[matched] ?? "", at + 1);
      if (next < 0 || next - start >= widest) break;
      run = next === at + 1 ? run + 1 : 1;
      longestRun = Math.max(longestRun, run);
      at = next;
      matched += 1;
    }
    if (matched === query.length) {
      const gaps = at - start + 1 - query.length;
      const score =
        100 + start + gaps * 3 + (query.length - longestRun) * 4 + target.length - query.length;
      if (best === null || score < best) best = score;
    }
    start = target.indexOf(query[0] ?? "", start + 1);
  }
  return best;
}

export function bestFuzzyMatchScore(
  query: string,
  targets: readonly (string | FuzzyMatchTarget | null | undefined)[],
): number | null {
  let best: number | null = null;
  for (const target of targets) {
    if (!target) continue;
    const value = typeof target === "string" ? target : target.value;
    if (!value) continue;
    const weight = typeof target === "string" ? 0 : (target.weight ?? 0);
    const score = fuzzyMatchScore(query, value);
    if (score === null) continue;
    const weighted = score + weight;
    if (best === null || weighted < best) best = weighted;
  }
  return best;
}

export function rankFuzzyMatches<T>(
  items: readonly T[],
  query: string,
  getTargets: (item: T) => readonly (string | FuzzyMatchTarget | null | undefined)[],
): readonly T[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return items;

  return items
    .map((item, index) => ({
      item,
      index,
      score: bestFuzzyMatchScore(normalized, getTargets(item)),
    }))
    .filter(
      (entry): entry is { readonly item: T; readonly index: number; readonly score: number } =>
        entry.score !== null,
    )
    .sort((left, right) => left.score - right.score || left.index - right.index)
    .map((entry) => entry.item);
}
