import { defineProviderManifest } from "@kunai/core";

export const KAIZOKU_FILMS_PROVIDER_ID = "kaizoku-films" as const;

export const kaizokuFilmsManifest = defineProviderManifest({
  id: KAIZOKU_FILMS_PROVIDER_ID,
  displayName: "Kaizoku Films",
  aliases: ["movies.kaizoku.site"],
  description: "Films and series up to 4K from several servers",
  domain: "movies.kaizoku.site",
  recommended: true,
  mediaKinds: ["movie", "series"],
  capabilities: ["source-resolve", "subtitle-resolve", "multi-source", "quality-ranked"],
  runtimePorts: [
    {
      runtime: "direct-http",
      operations: ["resolve-stream", "resolve-subtitles", "health-check"],
      browserSafe: true,
      relaySafe: true,
      localOnly: false,
    },
  ],
  cachePolicy: {
    ttlClass: "stream-manifest",
    scope: "local",
    keyParts: [
      "provider",
      KAIZOKU_FILMS_PROVIDER_ID,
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
  browserSafe: true,
  relaySafe: true,
  relayProfile: {
    upstreamHosts: ["api.kaizoku.site"],
  },
});

// Read by the docs generator. The runtime picker uses knownIssue.
export const kaizokuFilmsDocumentation = {
  notes: [
    "One GET per server, keyed by TMDB id. Each server is a different upstream with its own video host.",
    "The best server is asked first and alone; the others fill its gaps two at a time.",
    "A server that is cooling down answers 429 with code COOLDOWN; it is skipped, never retried.",
  ],
} as const;
