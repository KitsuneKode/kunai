import type { ShellMode } from "@/domain/types";

/** The parts of a search answer that explain an empty one. */
export type EmptySearchEvidence = {
  readonly providerSearchFailures?: readonly { readonly providerId: string }[];
  readonly diagnosis?: { readonly code?: string };
};

/** What Tab reaches from `mode`: Series & films, then Anime, then YouTube. */
const TAB_REACHES = {
  series: "to search anime",
  anime: "twice to search series and films",
  youtube: "to search series and films",
} satisfies Record<ShellMode, string>;

/**
 * An empty answer must say *why* when we know: providers that threw get named
 * (the lane failed over and still found nothing), an unsupported advanced
 * search says the catalog can't answer, and only a real "nothing matches"
 * keeps the generic copy (#464).
 *
 * The generic copy names where Tab leads, because the commonest first miss is
 * an anime title searched in series & films, and Tab is the whole fix.
 */
export function buildSearchEmptyMessage(search: EmptySearchEvidence, mode: ShellMode): string {
  const failures = search.providerSearchFailures;
  if (failures && failures.length > 0) {
    const names = [...new Set(failures.map((failure) => failure.providerId))].join(", ");
    return `Search failed (${names}). Switch source with /provider, or see /diagnostics.`;
  }
  if (search.diagnosis?.code === "catalog-fallback") {
    return "TMDB is not answering, and the backup catalog found no match. Try the original title, or search again later.";
  }
  if (search.diagnosis?.code === "compatible-catalog-unavailable") {
    return "This source can't use those filters. Remove one, or switch source with /provider.";
  }
  return `Try fewer words, or press Tab ${TAB_REACHES[mode]}.`;
}
