import { defineProviderManifest } from "@kunai/core";

export const BIKINIFLIX_PROVIDER_ID = "bikiniflix" as const;

export const bikiniflixManifest = defineProviderManifest({
  id: BIKINIFLIX_PROVIDER_ID,
  displayName: "BikiniFlix",
  aliases: ["bikiniflix.xyz", "media.bikiniflix.xyz"],
  description:
    "Movies and series via BikiniFlix's 4K HDR fMP4 HLS backend with multi-language VTT subtitles",
  domain: "bikiniflix.xyz",
  recommended: false,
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
      BIKINIFLIX_PROVIDER_ID,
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
    "Unencrypted TMDB-addressed JSON API: GET media.bikiniflix.xyz/source1/{movie|tv}/{id}.",
    "Accepts only unencoded HLS responses (encoded: none) and skips XOR-wrapped source4.",
    "Serves 360p-2160p HDR (PQ) fMP4 HLS with separate audio tracks and VTT soft subtitles.",
    "Local HTTP only: no browser, credentials, or relay.",
  ],
});
