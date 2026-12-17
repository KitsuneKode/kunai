/**
 * TMDB-format catalog mirrors in live-first order. These are catalog hosts,
 * not the retired Videasy stream scraper: they serve the `/3` metadata contract
 * used when direct TMDB is unreachable or no credential is configured.
 * `api.videasy.to` went NXDOMAIN; keeping the dead canonical host last lets a
 * revival win without a code change, and ENOTFOUND fails quickly.
 * `db.speedracelight.com` answers but 429s catalog paths, so it stays omitted.
 */
export const TMDB_CATALOG_MIRROR_BASES = [
  "https://db.wingsdatabase.com/3",
  "https://api.videasy.to/3",
] as const;

/** Primary catalog mirror — first live host. */
export const TMDB_CATALOG_MIRROR_BASE = TMDB_CATALOG_MIRROR_BASES[0];
