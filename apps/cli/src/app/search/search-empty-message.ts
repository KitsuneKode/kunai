import type { PastedLink } from "@/domain/search/pasted-link";

/** The parts of a search answer that explain an empty one. */
export type EmptySearchEvidence = {
  readonly providerSearchFailures?: readonly { readonly providerId: string }[];
  readonly diagnosis?: { readonly code?: string };
  readonly link?: PastedLink;
};

function unopenedLink(link: PastedLink): string {
  return link.kind === "unknown"
    ? `Kunai can't open links from ${link.host}. TMDB, IMDb, AniList, MyAnimeList and YouTube links work.`
    : "That link leads nowhere. Search for the title instead.";
}

/**
 * Why a search came back empty, when that is known: a source that failed, a
 * link that names nothing, a filter the catalog cannot apply. Undefined for a
 * plain miss, which needs no explaining; the buttons under it say what next.
 */
export function buildSearchEmptyMessage(search: EmptySearchEvidence): string | undefined {
  if (search.link) return unopenedLink(search.link);
  const failures = search.providerSearchFailures;
  if (failures && failures.length > 0) {
    const names = [...new Set(failures.map((failure) => failure.providerId))].join(" and ");
    return `${names} did not answer.`;
  }
  if (search.diagnosis?.code === "catalog-fallback") {
    return "TMDB is not answering, and the backup catalog has no match.";
  }
  if (search.diagnosis?.code === "compatible-catalog-unavailable") {
    return "This source can't use those filters. Remove one, or switch source with /provider.";
  }
  return undefined;
}
