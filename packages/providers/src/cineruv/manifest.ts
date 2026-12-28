import { defineProviderManifest } from "@kunai/core";

export const CINERUV_PROVIDER_ID = "cineruv" as const;

export const cineruvManifest = defineProviderManifest({
  id: CINERUV_PROVIDER_ID,
  displayName: "Cineruv",
  aliases: ["cineruv.website", "api.cineruv.website"],
  description: "Films and series from several servers",
  domain: "cineruv.website",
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
      CINERUV_PROVIDER_ID,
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
export const cineruvDocumentation = {
  notes: [
    "Unencrypted TMDB-addressed JSON API: GET api.cineruv.website/api/stream.",
    "Filters out vidrock-* lanes so it stays independent of Kunai's existing VidRock provider.",
    "Ships CineJoy Ultra/Polaris, VidZee, and VidNest HLS streams with soft VTT subtitles.",
    "Local HTTP only: no browser, credentials, or relay.",
  ],
} as const;
