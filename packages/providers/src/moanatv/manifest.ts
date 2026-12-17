import { defineProviderManifest } from "@kunai/core";

export const MOANATV_PROVIDER_ID = "moanatv" as const;

export const moanatvManifest = defineProviderManifest({
  id: MOANATV_PROVIDER_ID,
  displayName: "MoanaTV",
  aliases: ["moanatv.live"],
  description: "4K HDR10 and multi-audio movies and series through MoanaTV direct multi-server HLS",
  domain: "moanatv.live",
  recommended: true,
  mediaKinds: ["movie", "series"],
  catalogIdentity: "tmdb",
  capabilities: ["source-resolve", "subtitle-resolve", "quality-ranked"],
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
      MOANATV_PROVIDER_ID,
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
    "FMHY-starred multi-server 4K/HDR10 and multi-audio movie/TV backend.",
    "Fetches signed server tokens via /api/v/l with /api/rivestream Citadel fallback.",
    "Local HTTP only: no browser, credentials, or relay.",
  ],
});
