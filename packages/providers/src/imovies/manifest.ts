import { defineProviderManifest } from "@kunai/core";

export const IMOVIES_PROVIDER_ID = "imovies" as const;

export const imoviesManifest = defineProviderManifest({
  id: IMOVIES_PROVIDER_ID,
  displayName: "iMovies",
  aliases: ["imovies.st"],
  description: "Films and series up to 4K via Prime (thugtv.st) with direct HLS fallbacks",
  domain: "imovies.st",
  recommended: false,
  mediaKinds: ["movie", "series"],
  catalogIdentity: "tmdb",
  capabilities: ["source-resolve", "subtitle-resolve", "multi-source", "quality-ranked"],
  runtimePorts: [
    {
      runtime: "direct-http",
      operations: ["resolve-stream", "resolve-subtitles", "health-check"],
      browserSafe: false,
      relaySafe: false,
      localOnly: true,
    },
  ],
  cachePolicy: {
    ttlClass: "stream-manifest",
    scope: "local",
    keyParts: [
      "provider",
      IMOVIES_PROVIDER_ID,
      "media-kind",
      "title",
      "season",
      "episode",
      "audio",
      "subtitle",
      "quality",
      "startup",
      "source",
      "stream",
    ],
    allowStale: true,
  },
  browserSafe: false,
  relaySafe: false,
});

// Read by the docs generator. The runtime picker uses knownIssue.
export const imoviesDocumentation = {
  notes: [
    "Unencrypted TMDB-addressed JSON API: GET imovies.st/api/stream/{movie|tv}/{tmdbId}[/{s}/{e}].",
    "Prioritizes Prime (media2.thugtv.st, up to 4K, distinct from existing roster CDNs) resolved via /api{resolvePath}.",
    "Falls back to other direct HLS lanes (MovieBox when available, Citadel on img1.hscow.com which overlaps Cineruv VidZee v6).",
    "Skips iframe embed entries; local HTTP only.",
  ],
} as const;
