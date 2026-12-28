import { defineProviderManifest } from "@kunai/core";

export const PIRATEXPLAY_PROVIDER_ID = "piratexplay" as const;

export const piratexplayManifest = defineProviderManifest({
  id: PIRATEXPLAY_PROVIDER_ID,
  displayName: "PirateXPlay",
  aliases: ["piratexplay.cc", "ravok.buzz"],
  description: "Anime with Japanese, English, Hindi, Tamil and Telugu audio",
  domain: "piratexplay.cc",
  recommended: false,
  mediaKinds: ["anime"],
  catalogIdentity: "provider-native",
  capabilities: ["search", "source-resolve", "subtitle-resolve", "quality-ranked"],
  runtimePorts: [
    {
      runtime: "direct-http",
      operations: ["search", "resolve-stream", "resolve-subtitles", "health-check"],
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
      PIRATEXPLAY_PROVIDER_ID,
      "anime",
      "title",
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
    upstreamHosts: ["piratexplay.cc", "ravok.buzz", "as-cdn27.top", "as-cdn30.top"],
  },
});

// Read by the docs generator. The runtime picker uses knownIssue.
export const piratexplayDocumentation = {
  notes: [
    "Search is plain JSON; the episode page names a Ravok video, and one POST to Ravok returns the HLS master.",
    "The master is kept whole, so every quality and audio language stays selectable in the player.",
    "Search lists one row per series and its slug can name the latest season, so the asked season is tried first.",
    "Many plays in a row are answered with HTTP 403 for a short while.",
  ],
} as const;
