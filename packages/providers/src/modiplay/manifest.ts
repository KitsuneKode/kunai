import { defineProviderManifest } from "@kunai/core";

export const MODIPLAY_PROVIDER_ID = "modiplay" as const;

export const modiplayManifest = defineProviderManifest({
  id: MODIPLAY_PROVIDER_ID,
  displayName: "ModiPlay",
  aliases: ["rozgarlelo.modiplay.xyz", "vsembed.com"],
  description: "Films and series, some with a second language",
  domain: "rozgarlelo.modiplay.xyz",
  recommended: false,
  mediaKinds: ["movie", "series"],
  catalogIdentity: "tmdb",
  capabilities: ["source-resolve", "quality-ranked"],
  runtimePorts: [
    {
      runtime: "direct-http",
      operations: ["resolve-stream", "health-check"],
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
      MODIPLAY_PROVIDER_ID,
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
export const modiplayDocumentation = {
  notes: [
    "TMDB-addressed embed lookup on rozgarlelo.modiplay.xyz resolving the vsembed slot.",
    "Serves multi-quality fMP4 HLS playlists (often Hindi and English dual audio) with .txt/.woff2 names.",
    "Local HTTP only: no browser, credentials, or relay.",
  ],
} as const;
