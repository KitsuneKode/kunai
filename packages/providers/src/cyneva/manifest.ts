import { defineProviderManifest } from "@kunai/core";

export const CYNEVA_PROVIDER_ID = "cyneva" as const;

export const cynevaManifest = defineProviderManifest({
  id: CYNEVA_PROVIDER_ID,
  displayName: "Cyneva",
  aliases: ["cyneva.space"],
  description: "Films and series from Cyneva with optional external captions",
  domain: "cyneva.space",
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
      CYNEVA_PROVIDER_ID,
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
