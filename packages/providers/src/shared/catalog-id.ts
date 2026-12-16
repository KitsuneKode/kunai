import type { TitleIdentity } from "@kunai/types";

const TMDB_ID_PREFIX = "tmdb:";

/**
 * A catalog id is a complete positive decimal or it is not a catalog id.
 *
 * `Number.parseInt` is the wrong tool here: it happily reads `123` out of
 * `123abc`, accepts surrounding whitespace, and returns `0` and negatives that
 * then travel on as if they were real ids. Every rejection below is a request
 * that would otherwise reach a provider API and come back as an unexplained
 * empty result.
 */
export function parseCompletePositiveDecimalId(value: string | undefined): number | null {
  if (!value || !/^[1-9]\d*$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function parseTmdbIdCandidate(value: string | number | undefined): number | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value !== "string" || value.length === 0) return null;
  const normalized = value.startsWith(TMDB_ID_PREFIX) ? value.slice(TMDB_ID_PREFIX.length) : value;
  return parseCompletePositiveDecimalId(normalized);
}

/**
 * The one TMDB identity reader for every TMDB-keyed provider.
 *
 * Accepts an explicit `title.tmdbId`, `title.externalIds?.tmdbId`, an exact
 * `tmdb:` prefix, or a bare complete decimal `title.id`. The bare form is
 * load-bearing: `kunai -i 438631 -t movie` and the live provider smokes both
 * pass a bare numeric id with no `externalIds`, so failing closed on it would
 * take the provider offline.
 */
export function resolveTmdbCatalogId(title: TitleIdentity): number | null {
  return (
    parseTmdbIdCandidate(title.tmdbId) ??
    parseTmdbIdCandidate(title.externalIds?.tmdbId) ??
    parseTmdbIdCandidate(title.id)
  );
}
