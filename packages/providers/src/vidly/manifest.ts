import { defineProviderManifest } from "@kunai/core";

export const VIDLY_PROVIDER_ID = "vidly" as const;

export const vidlyManifest = defineProviderManifest({
  id: VIDLY_PROVIDER_ID,
  displayName: "Vidly",
  aliases: ["vidly.pro"],
  description: "Movies and series through Vidly's independent multi-server API",
  domain: "vidly.pro",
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
      VIDLY_PROVIDER_ID,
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
  notes: [
    "Fetches the public SSR token from vidly.pro/{movie|tv}/... and queries /api/sources.",
    "Decodes the v1. stream-cipher response locally with no browser, credentials, or WebCrypto.",
    "Queries only independent lanes (flux, citadel, ember, zephyr, nimbus), skipping orbit/prism duplicates.",
    "Local HTTP only: no browser, credentials, or relay.",
  ],
});
